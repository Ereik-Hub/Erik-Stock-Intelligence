import fs from 'fs';
import path from 'path';
import { cert, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
function loadAppletConfig() {
    try {
        const cfgUrl = new URL('../firebase-applet-config.json', import.meta.url);
        if (fs.existsSync(cfgUrl)) {
            return JSON.parse(fs.readFileSync(cfgUrl, 'utf8'));
        }
        const cwdPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
        if (fs.existsSync(cwdPath)) {
            return JSON.parse(fs.readFileSync(cwdPath, 'utf8'));
        }
    }
    catch {
        // Fallback below
    }
    return {};
}
const appletConfig = loadAppletConfig();
export function resolveFirebaseProjectId() {
    return process.env.FIREBASE_PROJECT_ID || appletConfig.projectId || 'gen-lang-client-0423504871';
}
export function resolveFirebaseDatabaseId() {
    return process.env.FIREBASE_DATABASE_ID || appletConfig.firestoreDatabaseId || undefined;
}
function parseServiceAccountFromEnv() {
    const raw = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON ?? '').trim();
    if (!raw)
        return null;
    try {
        return JSON.parse(raw);
    }
    catch {
        return null;
    }
}
const serviceAccount = parseServiceAccountFromEnv();
const adminApp = getApps().length
    ? getApp()
    : initializeApp(serviceAccount
        ? {
            credential: cert(serviceAccount),
            projectId: resolveFirebaseProjectId(),
        }
        : {
            projectId: resolveFirebaseProjectId(),
        });
export const adminAuth = getAuth(adminApp);
let cachedDb = null;
export function getAdminFirestore() {
    if (cachedDb)
        return cachedDb;
    try {
        const databaseId = resolveFirebaseDatabaseId();
        cachedDb = databaseId ? getFirestore(adminApp, databaseId) : getFirestore(adminApp);
        return cachedDb;
    }
    catch {
        return null;
    }
}
export function hasExplicitFirestoreAdminCredentials() {
    return Boolean(serviceAccount ||
        process.env.GOOGLE_APPLICATION_CREDENTIALS ||
        process.env.K_SERVICE ||
        process.env.FIRESTORE_EMULATOR_HOST);
}
export const ADMIN_EMAIL = (process.env.ERIK_ADMIN_EMAIL || 'jollycharacter4@gmail.com')
    .trim()
    .toLowerCase();
export const requireAuth = async (req, res, next) => {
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
    }
    catch (err) {
        console.error('Firebase ID token verification failed:', err instanceof Error ? err.message : err);
        res.status(401).json({ error: 'Invalid or expired authentication session.' });
    }
};
export const requireAdmin = (req, res, next) => {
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
