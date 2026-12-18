import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { round2 } from '../src/quant/indicators.js';
import type {
  AngelOneStatusSummary,
  Candle,
  MarketDepthLevel,
  MarketDepthSnapshot,
  QuoteSnapshot,
} from '../src/shared/types.js';
import {
  getAdminFirestore,
  hasExplicitFirestoreAdminCredentials,
  resolveFirebaseProjectId,
} from './authMiddleware.js';

const ANGEL_API_BASE = 'https://apiconnect.angelone.in';
const ANGEL_SCRIP_MASTER_URL =
  'https://margincalculator.angelbroking.com/OpenAPI_File/files/OpenAPIScripMaster.json';

const REQUIRED_ANGEL_KEYS = ['ANGEL_API_KEY', 'ANGEL_CLIENT_CODE', 'ANGEL_PIN'] as const;
export const ANGEL_SYNC_DURATION_MS = 24 * 60 * 60 * 1000;
const SESSION_TMP_FILE = path.join(os.tmpdir(), 'erik-angel-session.enc.json');
const FIRESTORE_SESSION_COLLECTION = 'systemState';
const FIRESTORE_SESSION_DOC = 'angelOneSession';
const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32);

export class AngelServiceError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface AngelSessionState {
  jwtToken: string;
  refreshToken: string | null;
  feedToken: string | null;
  clientCode: string;
  connectedAtMs: number;
  expiresAtMs: number;
  lastRenewedAtMs: number;
  renewalCount: number;
}

interface EncryptedSessionEnvelope {
  v: 1;
  iv: string;
  tag: string;
  data: string;
  expiresAtMs: number;
  updatedAtMs: number;
}

interface AngelQuoteCacheEntry {
  data: NormalizedAngelQuote;
  expiresAt: number;
}

export interface NormalizedAngelQuote {
  ltp: number;
  open: number | null;
  high: number | null;
  low: number | null;
  previousClose: number | null;
  change: number | null;
  changePct: number | null;
  volume: number | null;
  marketDepth: MarketDepthSnapshot;
}

let activeSession: AngelSessionState | null = null;
let lastAngelError: string | null = null;
let autoLoginCooldownUntilMs = 0;
let autoLoginPromise: Promise<AngelOneStatusSummary> | null = null;
let rehydratePromise: Promise<AngelSessionState | null> | null = null;
let rehydrateAttempted = false;
let explicitlyDisconnected = false;
let persistenceMode: 'FIRESTORE_AND_TMP' | 'ENCRYPTED_TMP' | 'MEMORY_ONLY' = 'MEMORY_ONLY';

// Key format: "NSE:RELIANCE" or "BSE:500325" -> Angel One numeric token string
const scripMasterMap = new Map<string, string>();
let scripMasterFetchedAt = 0;
const quoteCache = new Map<string, AngelQuoteCacheEntry>();
let lastQuoteCallMs = 0;

/**
 * Once authenticated with TOTP, Angel One sync stays active for 24 hours
 * via encrypted server persistence and silent background token renewal.
 */
export function getNextAngelSessionExpiryMs(nowMs = Date.now()): number {
  return nowMs + ANGEL_SYNC_DURATION_MS;
}

function resolveSessionEncryptionKey(customSecret?: string): Buffer {
  const explicit = cleanSecret(customSecret ?? process.env.ANGEL_SESSION_SECRET);
  if (explicit.length >= 16) {
    return crypto.createHash('sha256').update(`erik-angel-v1:${explicit}`).digest();
  }
  const apiKey = cleanSecret(process.env.ANGEL_API_KEY);
  const pin = cleanSecret(process.env.ANGEL_PIN);
  const clientCode = cleanSecret(process.env.ANGEL_CLIENT_CODE).toUpperCase();
  if (apiKey && clientCode) {
    return crypto
      .createHmac('sha256', `${resolveFirebaseProjectId()}:${apiKey}`)
      .update(`${clientCode}:${pin}:angel-24h-sync`)
      .digest();
  }
  return EPHEMERAL_FALLBACK_KEY;
}

export function encryptAngelSession(
  session: AngelSessionState,
  secretKey: Buffer = resolveSessionEncryptionKey(),
): EncryptedSessionEnvelope {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', secretKey, iv);
  const plaintext = Buffer.from(JSON.stringify(session), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    iv: iv.toString('base64url'),
    tag: tag.toString('base64url'),
    data: encrypted.toString('base64url'),
    expiresAtMs: session.expiresAtMs,
    updatedAtMs: Date.now(),
  };
}

export function decryptAngelSession(
  envelope: unknown,
  secretKey: Buffer = resolveSessionEncryptionKey(),
): AngelSessionState | null {
  if (!envelope || typeof envelope !== 'object') return null;
  const rec = envelope as Partial<EncryptedSessionEnvelope>;
  if (rec.v !== 1 || typeof rec.iv !== 'string' || typeof rec.tag !== 'string' || typeof rec.data !== 'string') {
    return null;
  }
  try {
    const iv = Buffer.from(rec.iv, 'base64url');
    const tag = Buffer.from(rec.tag, 'base64url');
    const ciphertext = Buffer.from(rec.data, 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', secretKey, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted) as Partial<AngelSessionState>;
    if (!parsed.jwtToken || !parsed.clientCode || typeof parsed.expiresAtMs !== 'number') {
      return null;
    }
    return {
      jwtToken: parsed.jwtToken,
      refreshToken: parsed.refreshToken ?? null,
      feedToken: parsed.feedToken ?? null,
      clientCode: parsed.clientCode,
      connectedAtMs: Number(parsed.connectedAtMs ?? Date.now()),
      expiresAtMs: Number(parsed.expiresAtMs),
      lastRenewedAtMs: Number(parsed.lastRenewedAtMs ?? parsed.connectedAtMs ?? Date.now()),
      renewalCount: Number(parsed.renewalCount ?? 0),
    };
  } catch {
    return null;
  }
}

export function isValidAngelUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'angelone.in' ||
      host.endsWith('.angelone.in') ||
      host === 'angelbroking.com' ||
      host.endsWith('.angelbroking.com')
    );
  } catch {
    return false;
  }
}

function cleanSecret(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function maskClientCode(code: string): string {
  const clean = code.trim();
  if (clean.length <= 3) return '***';
  return `${clean.slice(0, 2)}${'*'.repeat(Math.max(2, clean.length - 4))}${clean.slice(-2)}`;
}

/**
 * RFC 4648 Base32 decoder + RFC 6238 HMAC-SHA1 6-digit TOTP generator.
 */
export function generateTotpFromBase32(base32Secret: string, nowMs = Date.now()): string {
  const cleaned = cleanSecret(base32Secret)
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .replace(/=+$/, '');
  if (!cleaned || !/^[A-Z2-7]+$/.test(cleaned)) {
    throw new AngelServiceError(400, 'ANGEL_TOTP_SECRET must be a valid Base32 secret from SmartAPI TOTP setup.');
  }

  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  const key = Buffer.from(bytes);
  const counter = Math.floor(nowMs / 1000 / 30);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    1_000_000;

  return String(code).padStart(6, '0');
}

function getEnvConfig() {
  const apiKey = cleanSecret(process.env.ANGEL_API_KEY);
  const clientCode = cleanSecret(process.env.ANGEL_CLIENT_CODE).toUpperCase();
  const pin = cleanSecret(process.env.ANGEL_PIN).replace(/\s+/g, '');
  const totpSecret = cleanSecret(process.env.ANGEL_TOTP_SECRET);

  const entries: Record<(typeof REQUIRED_ANGEL_KEYS)[number], string> = {
    ANGEL_API_KEY: apiKey,
    ANGEL_CLIENT_CODE: clientCode,
    ANGEL_PIN: pin,
  };

  const configuredKeys = [
    ...REQUIRED_ANGEL_KEYS.filter((k) => entries[k].length > 0),
    ...(totpSecret.length > 0 ? ['ANGEL_TOTP_SECRET'] : []),
  ];
  const missingKeys = REQUIRED_ANGEL_KEYS.filter((k) => entries[k].length === 0);

  return { apiKey, clientCode, pin, totpSecret, configuredKeys, missingKeys };
}

function buildAngelHeaders(apiKey: string, jwtToken?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-UserType': 'USER',
    'X-SourceID': 'WEB',
    'X-ClientLocalIP': '127.0.0.1',
    'X-ClientPublicIP': '127.0.0.1',
    'X-MACAddress': '00:00:00:00:00:00',
    'X-PrivateKey': apiKey,
  };
  if (jwtToken) {
    headers.Authorization = jwtToken.startsWith('Bearer ') ? jwtToken : `Bearer ${jwtToken}`;
  }
  return headers;
}

async function persistEncryptedSession(session: AngelSessionState | null): Promise<void> {
  const env = getEnvConfig();
  if (!session) {
    try {
      if (fs.existsSync(SESSION_TMP_FILE)) {
        fs.unlinkSync(SESSION_TMP_FILE);
      }
    } catch {
      // Ignore cleanup failures
    }
    if (hasExplicitFirestoreAdminCredentials()) {
      const db = getAdminFirestore();
      if (db) {
        await Promise.race([
          db.collection(FIRESTORE_SESSION_COLLECTION).doc(FIRESTORE_SESSION_DOC).delete(),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2500)),
        ]).catch(() => {});
      }
    }
    return;
  }

  const envelope = encryptAngelSession(session);
  let wroteTmp = false;
  let wroteFirestore = false;

  try {
    fs.writeFileSync(SESSION_TMP_FILE, JSON.stringify(envelope), { encoding: 'utf8', mode: 0o600 });
    wroteTmp = true;
  } catch {
    // Ignore read-only tmp edge cases
  }

  if (hasExplicitFirestoreAdminCredentials()) {
    const db = getAdminFirestore();
    if (db) {
      try {
        await Promise.race([
          db
            .collection(FIRESTORE_SESSION_COLLECTION)
            .doc(FIRESTORE_SESSION_DOC)
            .set({ ...envelope, clientCodeHint: maskClientCode(env.clientCode || session.clientCode) }),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2500)),
        ]);
        wroteFirestore = true;
      } catch {
        // Fallback silently to encrypted tmp storage
      }
    }
  }

  persistenceMode = wroteFirestore ? 'FIRESTORE_AND_TMP' : wroteTmp ? 'ENCRYPTED_TMP' : 'MEMORY_ONLY';
}

async function loadPersistedSession(): Promise<AngelSessionState | null> {
  if (explicitlyDisconnected) return null;
  const env = getEnvConfig();

  // Fast path: encrypted tmp cache on same runtime container
  try {
    if (fs.existsSync(SESSION_TMP_FILE)) {
      const raw = JSON.parse(fs.readFileSync(SESSION_TMP_FILE, 'utf8')) as unknown;
      const decoded = decryptAngelSession(raw);
      if (
        decoded &&
        Date.now() < decoded.expiresAtMs &&
        (!env.clientCode || decoded.clientCode === env.clientCode)
      ) {
        persistenceMode = hasExplicitFirestoreAdminCredentials() ? 'FIRESTORE_AND_TMP' : 'ENCRYPTED_TMP';
        return decoded;
      }
    }
  } catch {
    // Continue to Firestore fallback
  }

  if (hasExplicitFirestoreAdminCredentials()) {
    const db = getAdminFirestore();
    if (db) {
      try {
        const snap = await Promise.race([
          db.collection(FIRESTORE_SESSION_COLLECTION).doc(FIRESTORE_SESSION_DOC).get(),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 2500)),
        ]);
        if (snap.exists) {
          const decoded = decryptAngelSession(snap.data());
          if (
            decoded &&
            Date.now() < decoded.expiresAtMs &&
            (!env.clientCode || decoded.clientCode === env.clientCode)
          ) {
            persistenceMode = 'FIRESTORE_AND_TMP';
            try {
              const envWrap = encryptAngelSession(decoded);
              fs.writeFileSync(SESSION_TMP_FILE, JSON.stringify(envWrap), { encoding: 'utf8', mode: 0o600 });
            } catch {
              // Optional tmp warm write
            }
            return decoded;
          }
        }
      } catch {
        // Ignore transient Firestore error
      }
    }
  }

  return null;
}

export async function ensureSessionRehydrated(): Promise<AngelSessionState | null> {
  const valid = getValidSession();
  if (valid) return valid;
  if (explicitlyDisconnected) return null;
  if (rehydrateAttempted && !activeSession) return null;

  if (!rehydratePromise) {
    rehydratePromise = loadPersistedSession()
      .then((restored) => {
        rehydrateAttempted = true;
        if (restored) {
          activeSession = restored;
          lastAngelError = null;
        }
        return restored;
      })
      .finally(() => {
        rehydratePromise = null;
      });
  }
  return rehydratePromise;
}

function getValidSession(): AngelSessionState | null {
  if (!activeSession) return null;
  if (Date.now() >= activeSession.expiresAtMs) {
    activeSession = null;
    lastAngelError = '24-hour Angel One SmartAPI sync window completed. Re-connect to start a new 24h cycle.';
    return null;
  }
  return activeSession;
}

export function getAngelStatus(): AngelOneStatusSummary {
  const env = getEnvConfig();
  const session = getValidSession();
  const configured = env.missingKeys.length === 0;
  const connected = Boolean(configured && session);
  const remainingSyncSeconds = session
    ? Math.max(0, Math.floor((session.expiresAtMs - Date.now()) / 1000))
    : 0;

  return {
    configured,
    configuredKeys: [...env.configuredKeys],
    missingKeys: [...env.missingKeys],
    autoTotpConfigured: env.totpSecret.length > 0,
    connected,
    maskedClientCode: session
      ? maskClientCode(session.clientCode)
      : env.clientCode
        ? maskClientCode(env.clientCode)
        : null,
    connectedAt: session ? new Date(session.connectedAtMs).toISOString() : null,
    sessionExpiresAt: session ? new Date(session.expiresAtMs).toISOString() : null,
    remainingSyncSeconds,
    autoRenewEnabled: Boolean(env.totpSecret || session?.refreshToken),
    lastRenewedAt: session ? new Date(session.lastRenewedAtMs).toISOString() : null,
    renewalCount: session ? session.renewalCount : 0,
    persistenceMode,
    scripMasterCount: scripMasterMap.size,
    feedMode: connected ? 'ANGEL_HYBRID' : 'YAHOO_FALLBACK',
    lastError: lastAngelError,
  };
}

export async function getAngelStatusAsync(): Promise<AngelOneStatusSummary> {
  await ensureSessionRehydrated();
  if (!getValidSession() && !explicitlyDisconnected) {
    const env = getEnvConfig();
    if (env.missingKeys.length === 0 && env.totpSecret && Date.now() >= autoLoginCooldownUntilMs) {
      await ensureAutoSessionIfConfigured();
    }
  }
  return getAngelStatus();
}

export async function disconnectAngelSession(): Promise<AngelOneStatusSummary> {
  const session = activeSession;
  const env = getEnvConfig();
  explicitlyDisconnected = true;
  rehydrateAttempted = true;
  activeSession = null;
  quoteCache.clear();
  lastAngelError = null;
  autoLoginCooldownUntilMs = 0;

  await persistEncryptedSession(null);

  if (session && env.apiKey) {
    await fetch(`${ANGEL_API_BASE}/rest/secure/angelbroking/user/v1/logout`, {
      method: 'POST',
      headers: buildAngelHeaders(env.apiKey, session.jwtToken),
      body: JSON.stringify({ clientcode: session.clientCode }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => {});
  }

  return getAngelStatus();
}

export function extractAngelErrorMessage(json: unknown, fallback: string): string {
  if (!json || typeof json !== 'object') return fallback;
  const rec = json as Record<string, unknown>;
  const msg = rec.message ?? rec.error ?? rec.errMsg ?? rec.errorMessage;
  const code = typeof rec.errorcode === 'string' && rec.errorcode.trim() ? rec.errorcode.trim() : null;
  if (typeof msg === 'string' && msg.trim()) {
    return code ? `${msg.trim()} (${code})` : msg.trim();
  }
  return fallback;
}

export async function loginAngelWithTotp(
  totpRaw?: string,
  options?: { preserveWindowFrom?: AngelSessionState },
): Promise<AngelOneStatusSummary> {
  const env = getEnvConfig();
  if (env.missingKeys.length > 0) {
    throw new AngelServiceError(
      400,
      `Missing Angel One server secrets: ${env.missingKeys.join(', ')}. Add them in Settings > Secrets first.`,
    );
  }

  const manualTotp = (totpRaw ?? '').replace(/\s+/g, '');
  let totp = '';
  if (manualTotp.length > 0) {
    if (!/^\d{6}$/.test(manualTotp)) {
      throw new AngelServiceError(400, 'Enter a valid 6-digit numeric TOTP code from your authenticator app.');
    }
    totp = manualTotp;
  } else if (env.totpSecret) {
    totp = generateTotpFromBase32(env.totpSecret);
  } else {
    throw new AngelServiceError(
      400,
      'Enter a 6-digit TOTP code or add ANGEL_TOTP_SECRET in Settings > Secrets for automatic TOTP login.',
    );
  }

  try {
    const res = await fetch(`${ANGEL_API_BASE}/rest/auth/angelbroking/user/v1/loginByPassword`, {
      method: 'POST',
      headers: buildAngelHeaders(env.apiKey),
      body: JSON.stringify({
        clientcode: env.clientCode,
        password: env.pin,
        totp,
      }),
      signal: AbortSignal.timeout(12000),
    });

    const json = (await res.json().catch(() => null)) as {
      status?: boolean;
      message?: string;
      errorcode?: string;
      data?: { jwtToken?: string; refreshToken?: string; feedToken?: string } | null;
    } | null;

    const jwtToken = json?.data?.jwtToken?.trim();
    if (!res.ok || !json?.status || !jwtToken) {
      const msg = extractAngelErrorMessage(json, `Angel One login failed (HTTP ${res.status}).`);
      lastAngelError = msg;
      throw new AngelServiceError(res.status >= 400 && res.status < 500 ? res.status : 401, msg);
    }

    const now = Date.now();
    const preserved = options?.preserveWindowFrom;
    explicitlyDisconnected = false;
    rehydrateAttempted = true;
    activeSession = {
      jwtToken,
      refreshToken: json.data?.refreshToken?.trim() ?? preserved?.refreshToken ?? null,
      feedToken: json.data?.feedToken?.trim() ?? preserved?.feedToken ?? null,
      clientCode: env.clientCode,
      connectedAtMs: preserved ? preserved.connectedAtMs : now,
      expiresAtMs: preserved ? preserved.expiresAtMs : getNextAngelSessionExpiryMs(now),
      lastRenewedAtMs: now,
      renewalCount: preserved ? preserved.renewalCount + 1 : 0,
    };
    lastAngelError = null;
    autoLoginCooldownUntilMs = 0;
    quoteCache.clear();

    await persistEncryptedSession(activeSession);

    await refreshAngelScripMaster().catch((err) => {
      console.warn('Angel One Scrip Master warmup skipped:', err instanceof Error ? err.message : err);
    });

    return getAngelStatus();
  } catch (err) {
    if (err instanceof AngelServiceError) throw err;
    const message = err instanceof Error ? err.message : 'Unable to connect to Angel One SmartAPI.';
    lastAngelError = message;
    throw new AngelServiceError(502, message);
  }
}

async function tryRefreshJwtWithRefreshToken(session: AngelSessionState): Promise<boolean> {
  const env = getEnvConfig();
  if (!env.apiKey || !session.refreshToken) return false;
  try {
    const res = await fetch(`${ANGEL_API_BASE}/rest/auth/angelbroking/jwt/v1/generateTokens`, {
      method: 'POST',
      headers: buildAngelHeaders(env.apiKey, session.jwtToken),
      body: JSON.stringify({ refreshToken: session.refreshToken }),
      signal: AbortSignal.timeout(10000),
    });
    const json = (await res.json().catch(() => null)) as {
      status?: boolean;
      data?: { jwtToken?: string; refreshToken?: string; feedToken?: string } | null;
    } | null;
    const nextJwt = json?.data?.jwtToken?.trim();
    if (!res.ok || !json?.status || !nextJwt) return false;

    const now = Date.now();
    activeSession = {
      ...session,
      jwtToken: nextJwt,
      refreshToken: json.data?.refreshToken?.trim() ?? session.refreshToken,
      feedToken: json.data?.feedToken?.trim() ?? session.feedToken,
      lastRenewedAtMs: now,
      renewalCount: session.renewalCount + 1,
    };
    lastAngelError = null;
    await persistEncryptedSession(activeSession);
    return true;
  } catch {
    return false;
  }
}

export async function renewAngelSession(): Promise<AngelOneStatusSummary> {
  await ensureSessionRehydrated();
  const current = getValidSession();
  const env = getEnvConfig();

  if (current) {
    const refreshedByToken = await tryRefreshJwtWithRefreshToken(current);
    if (refreshedByToken) {
      return getAngelStatus();
    }
    if (env.totpSecret) {
      return loginAngelWithTotp(undefined, { preserveWindowFrom: current });
    }
    throw new AngelServiceError(
      400,
      'Refresh token renewal was declined and ANGEL_TOTP_SECRET is not set. Enter a fresh 6-digit TOTP code.',
    );
  }

  if (env.totpSecret) {
    return loginAngelWithTotp();
  }

  throw new AngelServiceError(
    400,
    'No active 24-hour session or ANGEL_TOTP_SECRET available to renew silently.',
  );
}

export function getAngelRuntimeMetrics() {
  return {
    quoteCacheEntries: quoteCache.size,
    scripMasterAgeMinutes:
      scripMasterFetchedAt > 0 ? Math.round((Date.now() - scripMasterFetchedAt) / 60000) : null,
    persistenceMode,
  };
}

export function clearAngelQuoteCache(): number {
  const count = quoteCache.size;
  quoteCache.clear();
  return count;
}

export interface AngelScripRow {
  token?: string;
  symbol?: string;
  name?: string;
  exch_seg?: string;
  instrumenttype?: string;
}

export function parseAngelScripMaster(rows: AngelScripRow[]): Map<string, string> {
  const map = new Map<string, string>();
  const nseCleanPriority = new Map<string, number>();

  for (const row of rows) {
    const token = typeof row.token === 'string' ? row.token.trim() : '';
    const symbol = typeof row.symbol === 'string' ? row.symbol.trim().toUpperCase() : '';
    const name = typeof row.name === 'string' ? row.name.trim().toUpperCase() : '';
    const exch = typeof row.exch_seg === 'string' ? row.exch_seg.trim().toUpperCase() : '';
    if (!token || (exch !== 'NSE' && exch !== 'BSE')) continue;

    if (exch === 'NSE') {
      if (symbol) map.set(`NSE:${symbol}`, token);
      if (symbol.endsWith('-EQ')) {
        const clean = symbol.slice(0, -3);
        map.set(`NSE:${clean}`, token);
        nseCleanPriority.set(clean, 3);
      } else if (symbol.endsWith('-BE')) {
        const clean = symbol.slice(0, -3);
        if ((nseCleanPriority.get(clean) ?? 0) < 2) {
          map.set(`NSE:${clean}`, token);
          nseCleanPriority.set(clean, 2);
        }
      } else if (name && !nseCleanPriority.has(name) && (!row.instrumenttype || row.instrumenttype === '')) {
        map.set(`NSE:${name}`, token);
        nseCleanPriority.set(name, 1);
      }
    } else {
      // BSE equities carry numeric scrip token directly (e.g. 500325) plus ticker symbol
      map.set(`BSE:${token}`, token);
      if (symbol && !map.has(`BSE:${symbol}`)) {
        map.set(`BSE:${symbol}`, token);
      }
      if (name && !map.has(`BSE:${name}`)) {
        map.set(`BSE:${name}`, token);
      }
    }
  }

  return map;
}

export async function refreshAngelScripMaster(): Promise<number> {
  if (!isValidAngelUrl(ANGEL_SCRIP_MASTER_URL)) {
    throw new AngelServiceError(400, 'Invalid Angel One Scrip Master URL.');
  }
  const res = await fetch(ANGEL_SCRIP_MASTER_URL, { signal: AbortSignal.timeout(25000) });
  if (!res.ok) {
    throw new AngelServiceError(502, `Unable to fetch Angel One Scrip Master (HTTP ${res.status}).`);
  }
  const rows = (await res.json()) as AngelScripRow[];
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new AngelServiceError(502, 'Angel One Scrip Master returned an empty instrument list.');
  }

  const parsed = parseAngelScripMaster(rows);
  scripMasterMap.clear();
  parsed.forEach((v, k) => scripMasterMap.set(k, v));
  scripMasterFetchedAt = Date.now();
  return scripMasterMap.size;
}

function toFiniteNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function parseDepthLevels(rawList: unknown): MarketDepthLevel[] {
  if (!Array.isArray(rawList)) return [];
  const levels: MarketDepthLevel[] = [];
  for (const item of rawList.slice(0, 5)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const price = toFiniteNumber(rec.price);
    const quantity = toFiniteNumber(rec.quantity) ?? 0;
    const orders = toFiniteNumber(rec.orders) ?? 0;
    if (price !== null && price > 0) {
      levels.push({
        price: round2(price),
        quantity: Math.max(0, Math.round(quantity)),
        orders: Math.max(0, Math.round(orders)),
      });
    }
  }
  return levels;
}

export function normalizeAngelQuotePayload(
  rawJson: unknown,
  symbol: string,
  exchangeSegment: 'NSE' | 'BSE',
): NormalizedAngelQuote | null {
  if (!rawJson || typeof rawJson !== 'object') return null;
  const root = rawJson as Record<string, unknown>;
  if (root.status === false) return null;

  const dataObj = (root.data && typeof root.data === 'object' ? root.data : root) as Record<string, unknown>;
  const fetchedList = Array.isArray(dataObj.fetched)
    ? dataObj.fetched
    : Array.isArray(root.fetched)
      ? root.fetched
      : [dataObj];

  const row = fetchedList[0];
  if (!row || typeof row !== 'object') return null;
  const d = row as Record<string, unknown>;

  const ltp = toFiniteNumber(d.ltp);
  if (ltp === null || ltp <= 0) return null;

  const open = toFiniteNumber(d.open);
  const high = toFiniteNumber(d.high);
  const low = toFiniteNumber(d.low);
  const previousClose = toFiniteNumber(d.close);

  const rawChange = toFiniteNumber(d.netChange);
  const rawChangePct = toFiniteNumber(d.percentChange);
  const computedChange =
    rawChange ?? (previousClose && previousClose > 0 ? round2(ltp - previousClose) : null);
  const computedChangePct =
    rawChangePct ??
    (computedChange !== null && previousClose && previousClose > 0
      ? round2((computedChange / previousClose) * 100)
      : null);

  const volume = toFiniteNumber(d.tradeVolume);
  const depthObj = (d.depth && typeof d.depth === 'object' ? d.depth : {}) as Record<string, unknown>;
  const bids = parseDepthLevels(depthObj.buy);
  const asks = parseDepthLevels(depthObj.sell);

  const totalBuyQty = toFiniteNumber(d.totBuyQuan) ?? bids.reduce((sum, lvl) => sum + lvl.quantity, 0);
  const totalSellQty = toFiniteNumber(d.totSellQuan) ?? asks.reduce((sum, lvl) => sum + lvl.quantity, 0);

  const bestBid = bids[0]?.price ?? null;
  const bestAsk = asks[0]?.price ?? null;
  const spreadInr = bestBid !== null && bestAsk !== null && bestAsk >= bestBid ? round2(bestAsk - bestBid) : null;
  const spreadBps = spreadInr !== null && ltp > 0 ? round2((spreadInr / ltp) * 10_000) : null;

  const tradingSymbol = String(d.tradingSymbol ?? symbol.replace(/\.(NS|BO)$/i, ''));

  const depth: MarketDepthSnapshot = {
    symbol,
    exchangeSegment,
    tradingSymbol,
    ltp: round2(ltp),
    change: computedChange !== null ? round2(computedChange) : 0,
    changePct: computedChangePct !== null ? round2(computedChangePct) : 0,
    volume: volume !== null ? Math.max(0, Math.round(volume)) : 0,
    lowerCircuitLimit: toFiniteNumber(d.lowerCircuit),
    upperCircuitLimit: toFiniteNumber(d.upperCircuit),
    totalBuyQty: Math.max(0, Math.round(totalBuyQty)),
    totalSellQty: Math.max(0, Math.round(totalSellQty)),
    spreadInr,
    spreadBps,
    bids,
    asks,
    timestamp: new Date().toISOString(),
    sourceName: 'Angel One SmartAPI v1',
  };

  return {
    ltp: round2(ltp),
    open: open !== null ? round2(open) : null,
    high: high !== null ? round2(high) : null,
    low: low !== null ? round2(low) : null,
    previousClose: previousClose !== null ? round2(previousClose) : null,
    change: computedChange !== null ? round2(computedChange) : null,
    changePct: computedChangePct !== null ? round2(computedChangePct) : null,
    volume: volume !== null ? Math.max(0, Math.round(volume)) : null,
    marketDepth: depth,
  };
}

async function ensureAutoSessionIfConfigured(): Promise<AngelSessionState | null> {
  const rehydrated = await ensureSessionRehydrated();
  if (rehydrated) return rehydrated;
  if (explicitlyDisconnected) return null;

  const env = getEnvConfig();
  if (env.missingKeys.length > 0 || !env.totpSecret) return null;
  if (Date.now() < autoLoginCooldownUntilMs) return null;

  if (!autoLoginPromise) {
    autoLoginPromise = loginAngelWithTotp()
      .catch((err) => {
        autoLoginCooldownUntilMs = Date.now() + 60_000;
        lastAngelError = err instanceof Error ? err.message : 'Angel One automatic TOTP login failed.';
        return getAngelStatus();
      })
      .finally(() => {
        autoLoginPromise = null;
      });
  }
  await autoLoginPromise;
  return getValidSession();
}

export async function fetchAngelLiveQuote(
  symbol: string,
  scripCodeHint?: string,
  allowRetryAfterRenew = true,
): Promise<NormalizedAngelQuote | null> {
  const cached = quoteCache.get(symbol);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.data;
  }

  const session = await ensureAutoSessionIfConfigured();
  const env = getEnvConfig();
  if (!session || !env.apiKey) return null;

  if (Date.now() - scripMasterFetchedAt > 12 * 60 * 60 * 1000) {
    await refreshAngelScripMaster().catch(() => 0);
  }

  const exchangeSegment: 'NSE' | 'BSE' = symbol.endsWith('.BO') ? 'BSE' : 'NSE';
  const cleanTicker = symbol.replace(/\.(NS|BO)$/i, '').toUpperCase();
  const token =
    scripMasterMap.get(`${exchangeSegment}:${cleanTicker}`) ??
    scripMasterMap.get(`${exchangeSegment}:${cleanTicker}-EQ`) ??
    (exchangeSegment === 'BSE' && scripCodeHint ? scripCodeHint : undefined) ??
    (exchangeSegment === 'BSE' && /^\d{5,7}$/.test(cleanTicker) ? cleanTicker : undefined);

  if (!token) return null;

  // Respect Angel One SmartAPI 1 req/sec REST rate limit cleanly
  const elapsedMs = Date.now() - lastQuoteCallMs;
  if (elapsedMs < 1050) {
    if (cached) return cached.data;
    await new Promise((r) => setTimeout(r, 1050 - elapsedMs));
  }
  lastQuoteCallMs = Date.now();

  try {
    const res = await fetch(`${ANGEL_API_BASE}/rest/secure/angelbroking/market/v1/quote/`, {
      method: 'POST',
      headers: buildAngelHeaders(env.apiKey, session.jwtToken),
      body: JSON.stringify({
        mode: 'FULL',
        exchangeTokens: {
          [exchangeSegment]: [token],
        },
      }),
      signal: AbortSignal.timeout(10000),
    });

    const json = (await res.json().catch(() => null)) as {
      status?: boolean;
      errorcode?: string;
      message?: string;
    } | null;

    if (res.status === 401 || json?.errorcode === 'AG8001' || json?.errorcode === 'AB1010') {
      if (allowRetryAfterRenew && Date.now() < session.expiresAtMs) {
        try {
          await renewAngelSession();
          return fetchAngelLiveQuote(symbol, scripCodeHint, false);
        } catch {
          // Fall through to clean disconnect notice if renewal impossible
        }
      }
      activeSession = null;
      await persistEncryptedSession(null);
      lastAngelError = 'Angel One SmartAPI session token expired. Re-connect to resume live quotes.';
      return null;
    }

    if (!res.ok || !json?.status) {
      return null;
    }

    const normalized = normalizeAngelQuotePayload(json, symbol, exchangeSegment);
    if (normalized) {
      quoteCache.set(symbol, { data: normalized, expiresAt: Date.now() + 1800 });
    }
    return normalized;
  } catch {
    return null;
  }
}

export function mergeAngelQuoteIntoBundle(
  quote: QuoteSnapshot,
  candles: Candle[],
  intradayCandles: Candle[],
  angelQuote: NormalizedAngelQuote,
): {
  quote: QuoteSnapshot;
  candles: Candle[];
  intradayCandles: Candle[];
  marketDepth: MarketDepthSnapshot;
} {
  const prevClose = angelQuote.previousClose ?? quote.previousClose;
  const price = angelQuote.ltp;
  const change = angelQuote.change ?? round2(price - prevClose);
  const changePct =
    angelQuote.changePct ?? (prevClose > 0 ? round2((change / prevClose) * 100) : quote.changePct);

  const updatedQuote: QuoteSnapshot = {
    ...quote,
    price,
    previousClose: round2(prevClose),
    change: round2(change),
    changePct: round2(changePct),
    open: angelQuote.open ?? quote.open,
    dayHigh: angelQuote.high ?? Math.max(quote.dayHigh, price),
    dayLow: angelQuote.low ?? Math.min(quote.dayLow, price),
    volume: angelQuote.volume ?? quote.volume,
    dataTimestamp: angelQuote.marketDepth.timestamp,
    fetchedAt: new Date().toISOString(),
    sourceName: 'Angel One SmartAPI + Yahoo Adjusted History',
  };

  const todayIstIso = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const patchedDaily = [...candles];
  if (patchedDaily.length > 0) {
    const last = patchedDaily[patchedDaily.length - 1];
    if (last.isoDate === todayIstIso) {
      patchedDaily[patchedDaily.length - 1] = {
        ...last,
        open: angelQuote.open ?? last.open,
        high: Math.max(last.high, angelQuote.high ?? price, price),
        low: Math.min(last.low, angelQuote.low ?? price, price),
        close: price,
        adjClose: price,
        volume: Math.max(last.volume, angelQuote.volume ?? last.volume),
      };
    } else {
      patchedDaily.push({
        timestamp: Date.now(),
        isoDate: todayIstIso,
        open: angelQuote.open ?? price,
        high: Math.max(angelQuote.high ?? price, price),
        low: Math.min(angelQuote.low ?? price, price),
        close: price,
        adjClose: price,
        volume: angelQuote.volume ?? 0,
      });
    }
  }

  const patchedIntraday = [...intradayCandles];
  if (patchedIntraday.length > 0) {
    const lastIntra = patchedIntraday[patchedIntraday.length - 1];
    patchedIntraday[patchedIntraday.length - 1] = {
      ...lastIntra,
      timestamp: Date.now(),
      isoDate: new Date().toISOString().slice(0, 19),
      high: Math.max(lastIntra.high, price),
      low: Math.min(lastIntra.low, price),
      close: price,
      adjClose: price,
    };
  }

  return {
    quote: updatedQuote,
    candles: patchedDaily,
    intradayCandles: patchedIntraday,
    marketDepth: angelQuote.marketDepth,
  };
}
