import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AdminDiagnosticsSummary, HorizonId, ScoringModelDefinition } from '../src/shared/types.ts';
import { DEFAULT_SCORING_MODELS } from '../src/quant/scoring.ts';
import {
  clearAngelQuoteCache,
  getAngelRuntimeMetrics,
  getAngelStatusAsync,
} from './angelOne.ts';
import {
  ADMIN_EMAIL,
  getAdminFirestore,
  hasExplicitFirestoreAdminCredentials,
} from './authMiddleware.ts';
import { clearMarketDataCache, getMarketCacheStats } from './marketData.ts';
import { ensureUniverseLoaded, getUniverseStats } from './universeRegistry.ts';

const SCORING_TMP_FILE = path.join(os.tmpdir(), 'erik-scoring-models.json');
const customModelsByHorizon = new Map<HorizonId, ScoringModelDefinition>();
let loadedModelsOnce = false;

export function getAllowedAdminOrigins(): string[] {
  const raw = (process.env.ALLOWED_ADMIN_ORIGINS ?? '').trim();
  const extra = raw
    ? raw
        .split(',')
        .map((s) => s.trim().replace(/\/+$/, ''))
        .filter((s) => /^https?:\/\//i.test(s))
    : [];

  const implicit = [
    process.env.APP_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ]
    .map((s) => (s ?? '').trim().replace(/\/+$/, ''))
    .filter((s) => /^https?:\/\//i.test(s));

  return Array.from(new Set([...implicit, ...extra]));
}

export function isAllowedAdminOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  const normalized = origin.trim().replace(/\/+$/, '');
  return getAllowedAdminOrigins().includes(normalized);
}

export async function getEffectiveScoringModels(): Promise<ScoringModelDefinition[]> {
  if (!loadedModelsOnce) {
    loadedModelsOnce = true;
    // Try tmp cache first
    try {
      if (fs.existsSync(SCORING_TMP_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(SCORING_TMP_FILE, 'utf8')) as ScoringModelDefinition[];
        if (Array.isArray(parsed)) {
          for (const m of parsed) {
            if (m && m.horizon) customModelsByHorizon.set(m.horizon, m);
          }
        }
      }
    } catch {
      // Ignore tmp read errors
    }

    if (hasExplicitFirestoreAdminCredentials()) {
      const db = getAdminFirestore();
      if (db) {
        try {
          const snap = await Promise.race([
            db.collection('scoringModels').get(),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 2500)),
          ]);
          snap.forEach((docSnap) => {
            const d = docSnap.data() as Partial<ScoringModelDefinition> & { horizon?: HorizonId };
            const base = DEFAULT_SCORING_MODELS.find((m) => m.horizon === (d.horizon || docSnap.id));
            if (base && d.weights && typeof d.weights === 'object') {
              customModelsByHorizon.set(base.horizon, {
                ...base,
                version: typeof d.version === 'string' ? d.version : base.version,
                maxStalenessSec:
                  typeof d.maxStalenessSec === 'number' ? d.maxStalenessSec : base.maxStalenessSec,
                minCandles: typeof d.minCandles === 'number' ? d.minCandles : base.minCandles,
                weights: d.weights as Record<string, number>,
              });
            }
          });
        } catch {
          // Non-fatal fallback
        }
      }
    }
  }

  return DEFAULT_SCORING_MODELS.map((base) => customModelsByHorizon.get(base.horizon) ?? base);
}

export async function getScoringModelForHorizon(
  horizon: HorizonId,
  inlineOverride?: Partial<ScoringModelDefinition>,
): Promise<ScoringModelDefinition | undefined> {
  if (inlineOverride && inlineOverride.weights) {
    return inlineOverride as ScoringModelDefinition;
  }
  const models = await getEffectiveScoringModels();
  return models.find((m) => m.horizon === horizon);
}

export async function saveCustomScoringModel(input: {
  horizon: HorizonId;
  maxStalenessSec?: number;
  minCandles?: number;
  weights: Record<string, number>;
  updatedBy: string;
}): Promise<ScoringModelDefinition[]> {
  const base = DEFAULT_SCORING_MODELS.find((m) => m.horizon === input.horizon);
  if (!base) {
    throw new Error(`Unsupported horizon "${input.horizon}".`);
  }

  const sanitizedWeights: Record<string, number> = {};
  let total = 0;
  for (const key of Object.keys(base.weights)) {
    const rawVal = Number(input.weights?.[key] ?? base.weights[key]);
    if (!Number.isFinite(rawVal) || rawVal < 0 || rawVal > 100) {
      throw new Error(`Weight "${key}" must be between 0 and 100.`);
    }
    sanitizedWeights[key] = Math.round(rawVal);
    total += sanitizedWeights[key];
  }

  if (total !== 100) {
    throw new Error(`Factor weights for ${base.label} must sum to 100% (currently ${total}%).`);
  }

  const maxStalenessSec = Math.min(
    604800,
    Math.max(60, Math.round(Number(input.maxStalenessSec ?? base.maxStalenessSec))),
  );
  const minCandles = Math.min(
    1000,
    Math.max(5, Math.round(Number(input.minCandles ?? base.minCandles))),
  );

  const updated: ScoringModelDefinition = {
    ...base,
    version: `${base.version.split('-')[0]}-custom`,
    maxStalenessSec,
    minCandles,
    weights: sanitizedWeights,
  };

  customModelsByHorizon.set(base.horizon, updated);

  const effective = await getEffectiveScoringModels();
  try {
    fs.writeFileSync(SCORING_TMP_FILE, JSON.stringify(effective), { encoding: 'utf8', mode: 0o600 });
  } catch {
    // Ignore tmp failures
  }

  if (hasExplicitFirestoreAdminCredentials()) {
    const db = getAdminFirestore();
    if (db) {
      await Promise.race([
        db.collection('scoringModels').doc(base.horizon).set({
          horizon: base.horizon,
          version: updated.version,
          maxStalenessSec: updated.maxStalenessSec,
          minCandles: updated.minCandles,
          isCalibrated: false,
          weights: updated.weights,
          updatedBy: input.updatedBy,
          updatedAt: new Date(),
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2500)),
      ]).catch(() => {});
    }
  }

  return effective;
}

export async function resetCustomScoringModels(): Promise<ScoringModelDefinition[]> {
  customModelsByHorizon.clear();
  try {
    if (fs.existsSync(SCORING_TMP_FILE)) fs.unlinkSync(SCORING_TMP_FILE);
  } catch {
    // Ignore
  }
  return DEFAULT_SCORING_MODELS;
}

export async function getAdminDiagnostics(): Promise<AdminDiagnosticsSummary> {
  await ensureUniverseLoaded().catch(() => {});
  const [angel, universe] = await Promise.all([getAngelStatusAsync(), Promise.resolve(getUniverseStats())]);
  const marketCache = getMarketCacheStats();
  const angelMetrics = getAngelRuntimeMetrics();

  return {
    timestamp: new Date().toISOString(),
    angel,
    universe,
    cache: {
      marketCacheEntries: marketCache.entries,
      angelQuoteCacheEntries: angelMetrics.quoteCacheEntries,
      scripMasterAgeMinutes: angelMetrics.scripMasterAgeMinutes,
    },
    environment: {
      adminEmail: ADMIN_EMAIL,
      geminiConfigured: Boolean((process.env.GEMINI_API_KEY ?? '').trim()),
      firebaseAdminDbConfigured: hasExplicitFirestoreAdminCredentials(),
      allowedAdminOrigins: getAllowedAdminOrigins(),
      runtimeMode: process.env.VERCEL || process.env.VERCEL_ENV ? 'vercel-serverless' : 'node-server',
    },
  };
}

export function clearAllServerCaches(): {
  clearedMarketEntries: number;
  clearedAngelQuoteEntries: number;
  clearedAt: string;
} {
  const clearedMarketEntries = clearMarketDataCache();
  const clearedAngelQuoteEntries = clearAngelQuoteCache();
  return {
    clearedMarketEntries,
    clearedAngelQuoteEntries,
    clearedAt: new Date().toISOString(),
  };
}
