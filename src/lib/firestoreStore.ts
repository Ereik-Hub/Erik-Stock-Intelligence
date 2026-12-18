import type { User } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  enableNetwork,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type {
  BacktestResult,
  HorizonId,
  HorizonResearchReport,
  ScoringModelDefinition,
  UserRole,
} from '../shared/types.ts';
import { db, handleFirestoreError, OperationType } from './firebase.ts';

const BOOTSTRAP_ADMIN_EMAIL = 'jollycharacter4@gmail.com';

export interface StoredUserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
}

export interface StoredWatchlist {
  id: string;
  ownerId: string;
  name: string;
  symbols: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StoredPortfolioPosition {
  id: string;
  ownerId: string;
  symbol: string;
  exchange: 'NSE' | 'BSE';
  quantity: number;
  avgEntryPrice: number;
  stopLoss: number;
  targetPrice: number;
  horizon: HorizonId;
  status: 'OPEN' | 'CLOSED';
  realizedPnl: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StoredPriceAlert {
  id: string;
  ownerId: string;
  symbol: string;
  conditionType: 'PRICE_ABOVE' | 'PRICE_BELOW' | 'RSI_OVERSOLD' | 'RSI_OVERBOUGHT';
  thresholdValue: number;
  isActive: boolean;
  createdAt?: unknown;
}

export interface StoredResearchReport {
  id: string;
  ownerId: string;
  symbol: string;
  exchange: 'NSE' | 'BSE';
  horizon: HorizonId;
  modelVersion: string;
  researchScore: number;
  isCalibratedProbability: boolean;
  gateStatus: 'APPROVED' | 'REJECTED_STALE' | 'REJECTED_RISK';
  entryCondition: string;
  entryPrice: number;
  targetPrice: number;
  stopLoss: number;
  invalidationLevel: number;
  holdingPeriod: string;
  rewardToRisk: number;
  supportingEvidence: string[];
  contradictoryEvidence: string[];
  citations: Array<{ title: string; url: string; source: string }>;
  dataTimestamp: string;
  outcomeStatus: 'OPEN' | 'TARGET_HIT' | 'STOPPED_OUT' | 'EXPIRED';
  outcomeReturnPct: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StoredBacktestRun {
  id: string;
  ownerId: string;
  symbol: string;
  strategyName: string;
  inSampleCagr: number;
  outOfSampleCagr: number;
  sharpeRatio: number;
  maxDrawdownPct: number;
  winRatePct: number;
  totalTrades: number;
  createdAt?: unknown;
}

export interface StoredAuditLog {
  id: string;
  actorUid: string;
  action: string;
  resourceType: string;
  resourceId: string;
  summary: string;
  createdAt?: unknown;
}

export async function logAuditEvent(
  actorUid: string,
  action: string,
  resourceType: string,
  resourceId: string,
  summary: string,
): Promise<void> {
  const path = 'auditLogs';
  try {
    await addDoc(collection(db, path), {
      actorUid,
      action: action.slice(0, 80),
      resourceType: resourceType.slice(0, 64),
      resourceId: resourceId.slice(0, 128),
      summary: summary.slice(0, 400),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Audit log write skipped or denied:', err);
  }
}

function isTransientOfflineError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    msg.includes('client is offline') ||
    msg.includes('unavailable') ||
    msg.includes('network-request-failed')
  );
}

async function syncUserProfileOnce(user: User): Promise<StoredUserProfile> {
  const normalizedEmail = user.email?.trim().toLowerCase() ?? '';
  const isBootstrapAdmin =
    Boolean(user.emailVerified) && normalizedEmail === BOOTSTRAP_ADMIN_EMAIL;

  const userRef = doc(db, 'users', user.uid);
  const snap = await getDoc(userRef);

  if (!snap.exists()) {
    const role: UserRole = isBootstrapAdmin ? 'admin' : 'analyst';
    const profile: StoredUserProfile = {
      uid: user.uid,
      email: normalizedEmail || user.email || 'unknown@erik.in',
      displayName: (user.displayName || user.email?.split('@')[0] || 'Analyst').slice(0, 120),
      role,
    };
    await setDoc(userRef, {
      ...profile,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (isBootstrapAdmin) {
      const adminRef = doc(db, 'admins', user.uid);
      const adminSnap = await getDoc(adminRef);
      if (!adminSnap.exists()) {
        await setDoc(adminRef, {
          uid: user.uid,
          grantedBy: 'system_bootstrap',
          createdAt: serverTimestamp(),
        });
      }
    }

    await logAuditEvent(user.uid, 'USER_REGISTERED', 'users', user.uid, `Initialized ${role} profile`);
    return profile;
  }

  const data = snap.data();
  let effectiveRole: UserRole = (data.role as UserRole) || 'analyst';

  if (isBootstrapAdmin) {
    if (effectiveRole !== 'admin') {
      await updateDoc(userRef, {
        role: 'admin',
        email: normalizedEmail || String(data.email || BOOTSTRAP_ADMIN_EMAIL),
        updatedAt: serverTimestamp(),
      });
      await logAuditEvent(
        user.uid,
        'PROFILE_ELEVATED',
        'users',
        user.uid,
        'Self-healed verified bootstrap admin role in Firestore profile',
      );
    }

    const adminRef = doc(db, 'admins', user.uid);
    const adminSnap = await getDoc(adminRef);
    if (!adminSnap.exists()) {
      await setDoc(adminRef, {
        uid: user.uid,
        grantedBy: 'system_bootstrap',
        createdAt: serverTimestamp(),
      });
    }
    effectiveRole = 'admin';
  }

  return {
    uid: user.uid,
    email: String(data.email || user.email || ''),
    displayName: String(data.displayName || user.displayName || 'Analyst'),
    role: effectiveRole,
  };
}

export async function ensureUserProfile(user: User): Promise<StoredUserProfile> {
  const path = `users/${user.uid}`;
  try {
    return await syncUserProfileOnce(user);
  } catch (err) {
    if (
      isTransientOfflineError(err) &&
      (typeof navigator === 'undefined' || navigator.onLine !== false)
    ) {
      try {
        await enableNetwork(db);
        await new Promise((resolve) => setTimeout(resolve, 800));
        return await syncUserProfileOnce(user);
      } catch (retryErr) {
        handleFirestoreError(retryErr, OperationType.GET, path);
      }
    }
    handleFirestoreError(err, OperationType.GET, path);
  }
}

// --- Watchlists ---
export async function listWatchlists(uid: string): Promise<StoredWatchlist[]> {
  const path = 'watchlists';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StoredWatchlist, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createWatchlist(uid: string, name: string, symbols: string[]): Promise<string> {
  const path = 'watchlists';
  try {
    const ref = await addDoc(collection(db, path), {
      ownerId: uid,
      name: name.trim().slice(0, 64),
      symbols: symbols.slice(0, 50),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent(uid, 'WATCHLIST_CREATED', 'watchlists', ref.id, `Created watchlist "${name}"`);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateWatchlistSymbols(id: string, name: string, symbols: string[]): Promise<void> {
  const path = `watchlists/${id}`;
  try {
    await updateDoc(doc(db, 'watchlists', id), {
      name: name.trim().slice(0, 64),
      symbols: symbols.slice(0, 50),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteWatchlist(id: string): Promise<void> {
  const path = `watchlists/${id}`;
  try {
    await deleteDoc(doc(db, 'watchlists', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Paper Portfolio ---
export async function listPortfolioPositions(uid: string): Promise<StoredPortfolioPosition[]> {
  const path = 'portfolioPositions';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<StoredPortfolioPosition, 'id'>),
    }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function addPortfolioPosition(
  uid: string,
  pos: Omit<StoredPortfolioPosition, 'id' | 'ownerId' | 'status' | 'realizedPnl' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  const path = 'portfolioPositions';
  try {
    const ref = await addDoc(collection(db, path), {
      ownerId: uid,
      symbol: pos.symbol.toUpperCase().slice(0, 24),
      exchange: pos.exchange,
      quantity: Math.max(1, pos.quantity),
      avgEntryPrice: Math.max(0.01, pos.avgEntryPrice),
      stopLoss: Math.max(0, pos.stopLoss),
      targetPrice: Math.max(0, pos.targetPrice),
      horizon: pos.horizon,
      status: 'OPEN',
      realizedPnl: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent(
      uid,
      'PAPER_POSITION_OPENED',
      'portfolioPositions',
      ref.id,
      `Opened ${pos.quantity} ${pos.symbol} @ ₹${pos.avgEntryPrice}`,
    );
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function closePortfolioPosition(
  uid: string,
  id: string,
  realizedPnl: number,
): Promise<void> {
  const path = `portfolioPositions/${id}`;
  try {
    await updateDoc(doc(db, 'portfolioPositions', id), {
      status: 'CLOSED',
      realizedPnl: Math.round(realizedPnl * 100) / 100,
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent(uid, 'PAPER_POSITION_CLOSED', 'portfolioPositions', id, `Closed P&L ₹${realizedPnl.toFixed(2)}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deletePortfolioPosition(id: string): Promise<void> {
  const path = `portfolioPositions/${id}`;
  try {
    await deleteDoc(doc(db, 'portfolioPositions', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Alerts ---
export async function listAlerts(uid: string): Promise<StoredPriceAlert[]> {
  const path = 'alerts';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StoredPriceAlert, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createAlert(
  uid: string,
  alert: Omit<StoredPriceAlert, 'id' | 'ownerId' | 'isActive' | 'createdAt'>,
): Promise<string> {
  const path = 'alerts';
  try {
    const ref = await addDoc(collection(db, path), {
      ownerId: uid,
      symbol: alert.symbol.toUpperCase().slice(0, 24),
      conditionType: alert.conditionType,
      thresholdValue: Number(alert.thresholdValue),
      isActive: true,
      createdAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function toggleAlert(id: string, isActive: boolean): Promise<void> {
  const path = `alerts/${id}`;
  try {
    await updateDoc(doc(db, 'alerts', id), { isActive });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteAlert(id: string): Promise<void> {
  const path = `alerts/${id}`;
  try {
    await deleteDoc(doc(db, 'alerts', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Research Reports (Historical Performance Tracker) ---
export async function listResearchReports(): Promise<StoredResearchReport[]> {
  const path = 'researchReports';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<StoredResearchReport, 'id'>),
    }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveResearchReport(uid: string, report: HorizonResearchReport): Promise<string> {
  const path = 'researchReports';
  try {
    const ref = await addDoc(collection(db, path), {
      ownerId: uid,
      symbol: report.symbol,
      exchange: report.exchange,
      horizon: report.horizon,
      modelVersion: report.modelVersion,
      researchScore: report.researchScore,
      isCalibratedProbability: false,
      gateStatus: report.gateStatus,
      entryCondition: report.entryCondition.slice(0, 1000),
      entryPrice: report.entryPrice,
      targetPrice: report.targetScenarios.base,
      stopLoss: report.stopLoss,
      invalidationLevel: report.invalidationLevel,
      holdingPeriod: report.holdingPeriod.slice(0, 120),
      rewardToRisk: report.rewardToRisk,
      supportingEvidence: report.supportingEvidence.slice(0, 15).map((s) => s.slice(0, 300)),
      contradictoryEvidence: report.contradictoryEvidence.slice(0, 15).map((s) => s.slice(0, 300)),
      citations: report.citations.slice(0, 20),
      dataTimestamp: report.dataTimestamp.slice(0, 64),
      outcomeStatus: 'OPEN',
      outcomeReturnPct: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent(
      uid,
      'RESEARCH_REPORT_PUBLISHED',
      'researchReports',
      ref.id,
      `Published ${report.horizon} thesis for ${report.symbol} (score ${report.researchScore})`,
    );
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateResearchOutcome(
  uid: string,
  id: string,
  outcomeStatus: 'TARGET_HIT' | 'STOPPED_OUT' | 'EXPIRED',
  outcomeReturnPct: number,
): Promise<void> {
  const path = `researchReports/${id}`;
  try {
    await updateDoc(doc(db, 'researchReports', id), {
      outcomeStatus,
      outcomeReturnPct: Math.round(outcomeReturnPct * 100) / 100,
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent(
      uid,
      'THESIS_OUTCOME_UPDATED',
      'researchReports',
      id,
      `Marked thesis ${outcomeStatus} (${outcomeReturnPct.toFixed(2)}%)`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// --- Backtest History ---
export async function listBacktestRuns(uid: string): Promise<StoredBacktestRun[]> {
  const path = 'backtestRuns';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(30));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<StoredBacktestRun, 'id'>),
    }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveBacktestRun(uid: string, result: BacktestResult): Promise<string> {
  const path = 'backtestRuns';
  try {
    const ref = await addDoc(collection(db, path), {
      ownerId: uid,
      symbol: result.symbol,
      strategyName: result.strategy,
      inSampleCagr: result.inSample.cagrPct,
      outOfSampleCagr: result.outOfSample.cagrPct,
      sharpeRatio: result.outOfSample.sharpeRatio,
      maxDrawdownPct: result.combined.maxDrawdownPct,
      winRatePct: result.combined.winRatePct,
      totalTrades: result.combined.totalTrades,
      createdAt: serverTimestamp(),
    });
    await logAuditEvent(
      uid,
      'BACKTEST_SAVED',
      'backtestRuns',
      ref.id,
      `Saved ${result.strategy} walk-forward run on ${result.symbol}`,
    );
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// --- Governance: Scoring Models & Audit Logs ---
export async function listScoringModels(): Promise<ScoringModelDefinition[]> {
  const path = 'scoringModels';
  try {
    const snap = await getDocs(query(collection(db, path), limit(20)));
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<ScoringModelDefinition, 'id'>),
    }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function upsertScoringModel(uid: string, model: ScoringModelDefinition): Promise<void> {
  const path = `scoringModels/${model.id}`;
  try {
    await setDoc(doc(db, 'scoringModels', model.id), {
      horizon: model.horizon,
      version: model.version,
      maxStalenessSec: model.maxStalenessSec,
      minCandles: model.minCandles,
      isCalibrated: model.isCalibrated,
      weights: model.weights,
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent(
      uid,
      'SCORING_MODEL_UPDATED',
      'scoringModels',
      model.id,
      `Updated ${model.horizon} scoring model to v${model.version}`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function listAuditLogs(): Promise<StoredAuditLog[]> {
  const path = 'auditLogs';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<StoredAuditLog, 'id'>),
    }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}
