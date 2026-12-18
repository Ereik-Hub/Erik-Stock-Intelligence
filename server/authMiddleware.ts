import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';
import { cert, getApp, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

function loadAppletConfig(): { projectId?: string; firestoreDatabaseId?: string } {
  try {
    const cfgUrl = new URL('../firebase-applet-config.json', import.meta.url);
    if (fs.existsSync(cfgUrl)) {
      return JSON.parse(fs.readFileSync(cfgUrl, 'utf8')) as {
        projectId?: string;
        firestoreDatabaseId?: string;
      };
    }
    const cwdPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cwdPath)) {
      return JSON.parse(fs.readFileSync(cwdPath, 'utf8')) as {
        projectId?: string;
        firestoreDatabaseId?: string;
      };
    }
  } catch {
    // Fallback below
  }
  return {};
}

const appletConfig = loadAppletConfig();

export function resolveFirebaseProjectId(): string {
  return process.env.FIREBASE_PROJECT_ID || appletConfig.projectId || 'gen-lang-client-0423504871';
}

export function resolveFirebaseDatabaseId(): string | undefined {
  return process.env.FIREBASE_DATABASE_ID || appletConfig.firestoreDatabaseId || undefined;
}

function parseServiceAccountFromEnv(): ServiceAccount | null {
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON ?? '').trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ServiceAccount;
  } catch {
    return null;
  }
}

const serviceAccount = parseServiceAccountFromEnv();

const adminApp = getApps().length
  ? getApp()
  : initializeApp(
      serviceAccount
        ? {
            credential: cert(serviceAccount),
            projectId: resolveFirebaseProjectId(),
          }
        : {
            projectId: resolveFirebaseProjectId(),
          },
    );

export const adminAuth = getAuth(adminApp);

let cachedDb: Firestore | null = null;
export function getAdminFirestore(): Firestore | null {
  if (cachedDb) return cachedDb;
  try {
    const databaseId = resolveFirebaseDatabaseId();
    cachedDb = databaseId ? getFirestore(adminApp, databaseId) : getFirestore(adminApp);
    return cachedDb;
  } catch {
    return null;
  }
}

export function hasExplicitFirestoreAdminCredentials(): boolean {
  return Boolean(
    serviceAccount ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS ||
      process.env.K_SERVICE ||
      process.env.FIRESTORE_EMULATOR_HOST,
  );
}

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
}

export const ADMIN_EMAIL = (process.env.ERIK_ADMIN_EMAIL || 'jollycharacter4@gmail.com')
  .trim()
  .toLowerCase();

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in to continue.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication token is empty.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    next();
  } catch (err) {
    console.error('Firebase ID token verification failed:', err instanceof Error ? err.message : err);
    res.status(401).json({ error: 'Invalid or expired authentication session.' });
  }
};

export const requireAdmin = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void => {
  const email = req.user?.email?.trim().toLowerCase();
  const verified = req.user?.email_verified !== false;
  if (!email || !verified || email !== ADMIN_EMAIL) {
    res.status(403).json({
      error: 'Admin access required. Only the platform administrator can manage live Angel One SmartAPI sessions.',
    });
    return;
  }
  next();
};

