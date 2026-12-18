import {
  Activity,
  AlertTriangle,
  BarChart2,
  BookmarkPlus,
  BookOpen,
  Clock,
  Download,
  Filter,
  Flame,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Target,
  TrendingUp,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { parseJsonResponse } from '../lib/apiClient.ts';
import { authFetch } from '../lib/firebase.ts';
import {
  DEFAULT_SWING_SCREENER_CONFIG,
  DEFAULT_SWING_WEIGHTS,
  SWING_STRATEGY_LABELS,
  type SwingBacktestRequest,
  type SwingBacktestResult,
  type SwingExitMonitorAlert,
  type SwingJournalEntry,
  type SwingMarketContextResponse,
  type SwingPaperPosition,
  type SwingPositionInput,
  type SwingRiskCalculationResult,
  type SwingScanResponse,
  type SwingScanRow,
  type SwingScoreWeights,
  type SwingScreenerConfig,
  type SwingSetupAnalysis,
  type SwingStrategyId,
  type SwingTrailingMethod,
} from '../shared/swingTypes.ts';
import { MarketDepthPanel } from './AngelOnePanels.tsx';
import { ComprehensiveChart, type ChartTradeLevelLine } from './ComprehensiveChart.tsx';
import { downloadCsvTable, downloadExcelTable, triggerPrintExport } from './exportUtils.ts';

const SWING_CFG_KEY = 'erik.swing.screener.config.v1';
const SWING_WGT_KEY = 'erik.swing.weights.v1';
const SWING_PAPER_KEY = 'erik.swing.paper.positions.v1';
const SWING_JOURNAL_KEY = 'erik.swing.journal.entries.v1';
const SWING_ALERTS_KEY = 'erik.swing.exit.alerts.v1';

type SwingTabId =
  | 'overview'
  | 'charts_patterns'
  | 'fundamentals_events'
  | 'sector_rs'
  | 'ai_explain'
  | 'risk_paper_journal'
  | 'backtester';

interface SwingAiExplanation {
  whySelectedForSwing: string;
  marketRegimeAndStructure: string;
  fundamentalAndVolumeBacking: string;
  favorableCatalysts: string[];
  unfavorableAndConflictingRisks: string[];
  entryStopAndTargetsPlan: string;
  invalidationAndDiscipline: string;
  generatedAt: string;
}

const TRAILING_METHODS: Array<{ id: SwingTrailingMethod; label: string }> = [
  { id: 'ATR_TRAIL', label: 'ATR Volatility Trail' },
  { id: 'SWING_LOW_TRAIL', label: 'Higher-Low / Swing-Low Trail' },
  { id: 'EMA20_TRAIL', label: '20 EMA Close Trail' },
  { id: 'EMA50_TRAIL', label: '50 EMA Close Trail' },
  { id: 'SUPERTREND_TRAIL', label: 'Supertrend (10,3) Trail' },
  { id: 'PCT_TRAIL', label: 'Fixed Percentage Trail (4%)' },
  { id: 'BREAKEVEN_LOCK', label: 'Breakeven Lock Above +1R' },
  { id: 'R_MULTIPLE_TRAIL', label: 'R-Multiple Profit Lock' },
  { id: 'PARTIAL_BOOKING', label: 'Partial Target 1 + Trail Remainder' },
  { id: 'TIME_BASED_EXIT', label: 'Time-Based Decay Exit' },
];

const ALL_STRATEGY_IDS = Object.keys(SWING_STRATEGY_LABELS) as SwingStrategyId[];

function loadStoredJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...(JSON.parse(raw) as Partial<T>) } : fallback;
  } catch {
    return fallback;
  }
}

function loadStoredArray<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

function formatInr(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Unavailable';
  return `₹${value.toLocaleString('en-IN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

function getClassificationBadge(cls: SwingSetupAnalysis['classification']): { label: string; tone: string } {
  switch (cls) {
    case 'EXCELLENT_SWING':
      return {
        label: 'Excellent Swing',
        tone: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
      };
    case 'STRONG_SWING':
      return {
        label: 'Strong Swing',
        tone: 'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/25',
      };
    case 'WATCHLIST':
      return {
        label: 'Watchlist Setup',
        tone: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25',
      };
    case 'WEAK':
      return {
        label: 'Weak / Pass',
        tone: 'bg-neutral-500/10 text-neutral-700 dark:text-neutral-300 border-neutral-500/25',
      };
    default:
      return {
        label: 'Reject / Avoid',
        tone: 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25',
      };
  }
}

function getStatusPillTone(status: SwingSetupAnalysis['status']): string {
  if (status === 'QUALIFIED') {
    return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25';
  }
  if (status === 'WATCHLIST') {
    return 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25';
  }
  return 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25';
}

export const SwingEngineView: React.FC<{
  activeSymbol: string;
  isAuthenticated: boolean;
  onSignIn: () => void;
  onSelectSymbol: (symbol: string) => void;
  onOpenChart: (symbol: string) => void;
  onOpenAngelGuide: () => void;
  onAddToPortfolio: (setup: SwingSetupAnalysis, shares: number) => Promise<void> | void;
  onSaveThesisReport: (setup: SwingSetupAnalysis) => Promise<void> | void;
}> = ({
  activeSymbol,
  isAuthenticated,
  onSignIn,
  onSelectSymbol,
  onOpenChart,
  onOpenAngelGuide,
  onAddToPortfolio,
  onSaveThesisReport,
}) => {
  const [config, setConfig] = useState<SwingScreenerConfig>(() =>
    loadStoredJson(SWING_CFG_KEY, DEFAULT_SWING_SCREENER_CONFIG),
  );
  const [weights, setWeights] = useState<SwingScoreWeights>(() =>
    loadStoredJson(SWING_WGT_KEY, DEFAULT_SWING_WEIGHTS),
  );
  const [showFilters, setShowFilters] = useState(false);
  const [showRejected, setShowRejected] = useState(false);
  const [autoScanEnabled, setAutoScanEnabled] = useState(false);
  const [simulateStale, setSimulateStale] = useState(false);

  const [context, setContext] = useState<SwingMarketContextResponse | null>(null);
  const [scanResult, setScanResult] = useState<SwingScanResponse | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const [selectedSetup, setSelectedSetup] = useState<SwingSetupAnalysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<SwingTabId>('overview');

  // AI Explanation
  const [aiExplain, setAiExplain] = useState<SwingAiExplanation | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Risk & Position Sizing
  const [capitalInr, setCapitalInr] = useState(500_000);
  const [availableCashInr, setAvailableCashInr] = useState(500_000);
  const [riskPct, setRiskPct] = useState(1.0);
  const [gapStressPct, setGapStressPct] = useState(3.5);
  const [maxSinglePct, setMaxSinglePct] = useState(15);
  const [maxSectorPct, setMaxSectorPct] = useState(30);
  const [maxHeatPct, setMaxHeatPct] = useState(6);
  const [maxDdGuardPct, setMaxDdGuardPct] = useState(12);
  const [currentDdPct, setCurrentDdPct] = useState(0);
  const [riskResult, setRiskResult] = useState<SwingRiskCalculationResult | null>(null);

  // Paper Portfolio, Journal & 10-Method Exit Monitor
  const [paperPositions, setPaperPositions] = useState<SwingPaperPosition[]>(() =>
    loadStoredArray<SwingPaperPosition>(SWING_PAPER_KEY),
  );
  const [journalEntries, setJournalEntries] = useState<SwingJournalEntry[]>(() =>
    loadStoredArray<SwingJournalEntry>(SWING_JOURNAL_KEY),
  );
  const [exitAlerts, setExitAlerts] = useState<SwingExitMonitorAlert[]>([]);
  const [alertHistory, setAlertHistory] = useState<
    Array<{ dedupeKey: string; message: string; istTime: string }>
  >(() => loadStoredArray(SWING_ALERTS_KEY));

  // Historical Walk-Forward Backtester
  const [btStrategy, setBtStrategy] = useState<SwingBacktestRequest['strategy']>('COMBINED_SCORE');
  const [btRange, setBtRange] = useState<SwingBacktestRequest['range']>('5y');
  const [btTrailing, setBtTrailing] = useState<SwingTrailingMethod>('EMA20_TRAIL');
  const [btAtrMult, setBtAtrMult] = useState(1.65);
  const [btTargetR, setBtTargetR] = useState(2.5);
  const [btMaxDays, setBtMaxDays] = useState(20);
  const [btResult, setBtResult] = useState<SwingBacktestResult | null>(null);
  const [btLoading, setBtLoading] = useState(false);
  const [btError, setBtError] = useState<string | null>(null);

  const [toastMsg, setToastMsg] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(SWING_CFG_KEY, JSON.stringify(config));
    } catch {
      // ignore storage quota errors
    }
  }, [config]);

  useEffect(() => {
    try {
      localStorage.setItem(SWING_WGT_KEY, JSON.stringify(weights));
    } catch {
      // ignore
    }
  }, [weights]);

  useEffect(() => {
    try {
      localStorage.setItem(SWING_PAPER_KEY, JSON.stringify(paperPositions));
    } catch {
      // ignore
    }
  }, [paperPositions]);

  useEffect(() => {
    try {
      localStorage.setItem(SWING_JOURNAL_KEY, JSON.stringify(journalEntries));
    } catch {
      // ignore
    }
  }, [journalEntries]);

  useEffect(() => {
    try {
      localStorage.setItem(SWING_ALERTS_KEY, JSON.stringify(alertHistory.slice(0, 60)));
    } catch {
      // ignore
    }
  }, [alertHistory]);

  const loadContext = useCallback(async () => {
    try {
      const res = await fetch('/api/swing/context');
      if (res.ok) {
        const json = await parseJsonResponse<SwingMarketContextResponse>(res);
        setContext(json);
      }
    } catch {
      // non-blocking
    }
  }, []);

  const analyzeStock = useCallback(
    async (symbol: string) => {
      setAnalyzing(true);
      setAnalyzeError(null);
      setAiExplain(null);
      setAiError(null);
      try {
        const res = await fetch('/api/swing/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbol,
            config,
            weights,
            simulateStale,
            includeAllTimeframes: true,
          }),
        });
        const json = await parseJsonResponse<SwingSetupAnalysis & { error?: string }>(res);
        if (!res.ok) {
          throw new Error(json?.error || `HTTP ${res.status}`);
        }
        setSelectedSetup(json);
      } catch (err) {
        setAnalyzeError(err instanceof Error ? err.message : 'Swing analysis failed.');
      } finally {
        setAnalyzing(false);
      }
    },
    [config, weights, simulateStale],
  );

  const runScan = useCallback(
    async (offset = 0) => {
      setScanning(true);
      setScanError(null);
      try {
        const res = await fetch('/api/swing/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            config,
            weights,
            offset,
            limit: 18,
          }),
        });
        const json = await parseJsonResponse<SwingScanResponse & { error?: string }>(res);
        if (!res.ok) {
          throw new Error(json?.error || `HTTP ${res.status}`);
        }
        setScanResult(json);
      } catch (err) {
        setScanError(err instanceof Error ? err.message : 'Swing universe scan failed.');
      } finally {
        setScanning(false);
      }
    },
    [config, weights],
  );

  useEffect(() => {
    loadContext();
  }, [loadContext]);

  useEffect(() => {
    analyzeStock(activeSymbol);
  }, [activeSymbol, simulateStale]);

  useEffect(() => {
    if (!scanResult && !scanning) {
      runScan(0);
    }
  }, []);

  useEffect(() => {
    if (!autoScanEnabled) return;
    const id = window.setInterval(() => {
      if (!document.hidden) {
        loadContext();
        runScan(0);
      }
    }, 300_000);
    return () => window.clearInterval(id);
  }, [autoScanEnabled, loadContext, runScan]);

  // Recalculate Risk & Position Size whenever inputs or selected stock change
  useEffect(() => {
    if (!selectedSetup) return;
    const openPositions = paperPositions.filter((p) => p.status !== 'CLOSED');
    const existingSectorExposureInr = openPositions
      .filter((p) => p.sector === selectedSetup.sector)
      .reduce((acc, p) => acc + p.remainingShares * p.entryPrice, 0);
    const existingPortfolioRiskInr = openPositions.reduce(
      (acc, p) => acc + Math.max(0, p.entryPrice - p.trailingStop) * p.remainingShares,
      0,
    );
    const correlatedHoldingsCount = openPositions.filter((p) => p.sector === selectedSetup.sector).length;

    let cancelled = false;
    fetch('/api/swing/risk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountCapitalInr: capitalInr,
        availableCashInr,
        riskPerTradePct: riskPct,
        entryPrice: selectedSetup.entryRange.ideal,
        stopLossPrice: selectedSetup.stopLoss,
        targetPrice: selectedSetup.target2,
        overnightGapStressPct: gapStressPct,
        slippagePct: 0.1,
        maxSingleStockPct: maxSinglePct,
        maxSectorExposurePct: maxSectorPct,
        maxPortfolioHeatPct: maxHeatPct,
        maxDrawdownGuardPct: maxDdGuardPct,
        currentDrawdownPct: currentDdPct,
        existingSectorExposureInr,
        existingPortfolioRiskInr,
        correlatedHoldingsCount,
        sector: selectedSetup.sector,
      }),
    })
      .then((r) => (r.ok ? parseJsonResponse<SwingRiskCalculationResult>(r) : null))
      .then((data) => {
        if (!cancelled && data) setRiskResult(data);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [
    selectedSetup,
    capitalInr,
    availableCashInr,
    riskPct,
    gapStressPct,
    maxSinglePct,
    maxSectorPct,
    maxHeatPct,
    maxDdGuardPct,
    currentDdPct,
    paperPositions,
  ]);

  const refreshExitMonitor = useCallback(async () => {
    const active = paperPositions.filter((p) => p.status !== 'CLOSED');
    if (active.length === 0) {
      setExitAlerts([]);
      return;
    }
    const payload: SwingPositionInput[] = active.map((p) => {
      const matchesSelected = selectedSetup?.symbol === p.symbol;
      return {
        id: p.id,
        symbol: p.symbol,
        ticker: p.ticker,
        sector: p.sector,
        strategyId: p.strategyId,
        quantity: p.remainingShares,
        entryPrice: p.entryPrice,
        cmp: matchesSelected ? selectedSetup.cmp : p.entryPrice,
        stopLoss: p.stopLoss,
        target1: p.target1,
        target2: p.target2,
        target3: p.target3,
        trailingMethod: p.trailingMethod,
        trailingStopLevel: p.trailingStop,
        atr14: matchesSelected ? selectedSetup.technicals.atr14 : null,
        ema20: matchesSelected ? selectedSetup.technicals.ema.ema20 : null,
        ema50: matchesSelected ? selectedSetup.technicals.ema.ema50 : null,
        supertrendLevel: matchesSelected ? selectedSetup.technicals.supertrend.value : null,
        supertrendDir: matchesSelected ? selectedSetup.technicals.supertrend.direction : null,
        recentSwingLow: matchesSelected ? selectedSetup.supportLevels[0] ?? null : null,
        holdingDaysElapsed: p.holdingDaysElapsed,
        maxHoldingDays: p.maxHoldingDays,
        adverseNewsFlag: matchesSelected ? selectedSetup.newsRiskLevel === 'HIGH' : false,
        rsDeclinedFlag: matchesSelected ? (selectedSetup.technicals.rsVsNifty.m1 ?? 0) < -4 : false,
      };
    });

    try {
      const res = await fetch('/api/swing/exit-monitor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ positions: payload }),
      });
      if (!res.ok) return;
      const json = await parseJsonResponse<{ items: SwingExitMonitorAlert[] }>(res);
      setExitAlerts(json.items);

      const newItems = json.items.filter(
        (it) => it.action !== 'HOLD' && !alertHistory.some((h) => h.dedupeKey === it.dedupeKey),
      );
      if (newItems.length > 0) {
        const istTime = new Date().toLocaleTimeString('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour12: false,
        });
        setAlertHistory((prev) => [
          ...newItems.map((it) => ({ dedupeKey: it.dedupeKey, message: it.message, istTime })),
          ...prev,
        ]);
      }
    } catch {
      // non-blocking
    }
  }, [paperPositions, selectedSetup, alertHistory]);

  useEffect(() => {
    refreshExitMonitor();
  }, [paperPositions.length, selectedSetup?.symbol]);

  const handleGenerateAiExplain = async () => {
    if (!isAuthenticated) {
      onSignIn();
      return;
    }
    if (!selectedSetup) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await authFetch('/api/swing/ai-explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: selectedSetup.symbol,
          config,
          weights,
        }),
      });
      const json = await parseJsonResponse<{ explanation?: SwingAiExplanation; error?: string }>(res);
      if (!res.ok || !json.explanation) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      setAiExplain(json.explanation);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to generate Swing AI explanation.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleRunBacktest = async () => {
    const sym = selectedSetup?.symbol || activeSymbol;
    setBtLoading(true);
    setBtError(null);
    try {
      const res = await fetch('/api/swing/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: sym,
          strategy: btStrategy,
          range: btRange,
          initialCapital: capitalInr,
          riskPerTradePct: riskPct,
          slippageBps: 10,
          stopLossAtrMult: btAtrMult,
          targetRMultiple: btTargetR,
          maxHoldingDays: btMaxDays,
          trailingMethod: btTrailing,
          inSamplePct: 70,
        }),
      });
      const json = await parseJsonResponse<SwingBacktestResult & { error?: string }>(res);
      if (!res.ok) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      setBtResult(json);
    } catch (err) {
      setBtError(err instanceof Error ? err.message : 'Swing backtest failed.');
    } finally {
      setBtLoading(false);
    }
  };

  const handleAddPaperPosition = () => {
    if (!selectedSetup) return;
    const shares = Math.max(1, riskResult?.recommendedShares || selectedSetup.recommendedPositionSizeDefault || 10);
    const entryPx = selectedSetup.entryRange.ideal;
    const entryCharges = Number((entryPx * shares * 0.0014).toFixed(2));
    const newPos: SwingPaperPosition = {
      id: `${selectedSetup.symbol}-${Date.now()}`,
      symbol: selectedSetup.symbol,
      ticker: selectedSetup.ticker,
      exchange: selectedSetup.exchange,
      sector: selectedSetup.sector,
      strategyId: selectedSetup.primaryStrategy,
      openedAtIst: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }),
      entryPrice: entryPx,
      initialShares: shares,
      remainingShares: shares,
      stopLoss: selectedSetup.stopLoss,
      trailingStop: selectedSetup.trailingStopLoss.level,
      trailingMethod: selectedSetup.trailingStopLoss.method,
      target1: selectedSetup.target1,
      target2: selectedSetup.target2,
      target3: selectedSetup.target3,
      maxHoldingDays: selectedSetup.estimatedHoldingDaysMax,
      holdingDaysElapsed: 0,
      entryChargesInr: entryCharges,
      realizedPnlInr: 0,
      status: 'OPEN',
      notes: selectedSetup.primaryStrategyLabel,
    };
    setPaperPositions((prev) => [newPos, ...prev]);
    setJournalEntries((prev) => [
      {
        id: `j-${Date.now()}`,
        symbol: selectedSetup.symbol,
        strategyLabel: selectedSetup.primaryStrategyLabel,
        timestampIst: newPos.openedAtIst,
        action: 'BUY_DELIVERY',
        price: entryPx,
        shares,
        pnlInr: -entryCharges,
        thesisNote: `Opened delivery swing (${selectedSetup.holdingBucketLabel}), SL ₹${selectedSetup.stopLoss}, T1 ₹${selectedSetup.target1}, T2 ₹${selectedSetup.target2}.`,
      },
      ...prev,
    ]);
    setToastMsg(`Added ${shares} ${selectedSetup.ticker} to Swing Paper Portfolio.`);
  };

  const handlePartialBookT1 = (pos: SwingPaperPosition) => {
    const qtyToBook = Math.max(1, Math.floor(pos.remainingShares / 2));
    const remaining = pos.remainingShares - qtyToBook;
    const bookPrice = pos.target1;
    const exitCharges = bookPrice * qtyToBook * 0.0014 + 15.93;
    const pnl = (bookPrice - pos.entryPrice) * qtyToBook - exitCharges;

    setPaperPositions((prev) =>
      prev.map((p) =>
        p.id === pos.id
          ? {
              ...p,
              remainingShares: remaining,
              trailingStop: Math.max(p.trailingStop, p.entryPrice),
              realizedPnlInr: Number((p.realizedPnlInr + pnl).toFixed(2)),
              status: remaining === 0 ? 'CLOSED' : 'PARTIAL_BOOKED',
            }
          : p,
      ),
    );
    setJournalEntries((prev) => [
      {
        id: `j-${Date.now()}`,
        symbol: pos.symbol,
        strategyLabel: SWING_STRATEGY_LABELS[pos.strategyId],
        timestampIst: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }),
        action: remaining === 0 ? 'FULL_EXIT' : 'PARTIAL_EXIT',
        price: bookPrice,
        shares: qtyToBook,
        pnlInr: Number(pnl.toFixed(2)),
        thesisNote: 'Booked partial profits near Target 1 and raised trailing SL to breakeven.',
      },
      ...prev,
    ]);
  };

  const handleClosePaperPosition = (pos: SwingPaperPosition, reason: 'MANUAL_EXIT' | 'STOP_LOSS_HIT' | 'TARGET_HIT') => {
    const exitPx =
      reason === 'STOP_LOSS_HIT'
        ? pos.trailingStop
        : reason === 'TARGET_HIT'
          ? pos.target2
          : selectedSetup?.symbol === pos.symbol
            ? selectedSetup.cmp
            : pos.entryPrice;
    const charges = exitPx * pos.remainingShares * 0.0014 + 15.93;
    const pnl = (exitPx - pos.entryPrice) * pos.remainingShares - charges;

    setPaperPositions((prev) =>
      prev.map((p) =>
        p.id === pos.id
          ? {
              ...p,
              remainingShares: 0,
              realizedPnlInr: Number((p.realizedPnlInr + pnl).toFixed(2)),
              status: 'CLOSED',
              closeReason: reason,
            }
          : p,
      ),
    );
    setJournalEntries((prev) => [
      {
        id: `j-${Date.now()}`,
        symbol: pos.symbol,
        strategyLabel: SWING_STRATEGY_LABELS[pos.strategyId],
        timestampIst: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }),
        action: reason === 'STOP_LOSS_HIT' ? 'SL_BREACH' : 'FULL_EXIT',
        price: exitPx,
        shares: pos.remainingShares,
        pnlInr: Number(pnl.toFixed(2)),
        thesisNote: `Closed remaining ${pos.remainingShares} shares (${reason.replace(/_/g, ' ')}).`,
      },
      ...prev,
    ]);
  };

  const handleExportTable = (kind: 'csv' | 'xls' | 'pdf') => {
    if (kind === 'pdf') {
      triggerPrintExport();
      return;
    }
    const rows = scanResult?.items ?? [];
    const headers = [
      'Rank',
      'Symbol',
      'CMP (INR)',
      'Strategy',
      'Entry Low',
      'Entry High',
      'Target 1',
      'Target 2',
      'Target 3',
      'Stop-Loss',
      'Expected Net Return %',
      'Holding Horizon',
      'R:R',
      'Tech Score',
      'Fund Score',
      'Swing Score',
      'Risk',
      'Status',
    ];
    const matrix = rows.map((r) => [
      r.rank,
      r.ticker,
      r.cmp,
      r.strategyLabel,
      r.entryRange.low,
      r.entryRange.high,
      r.target1,
      r.target2,
      r.target3,
      r.stopLoss,
      `${r.expectedNetReturnPct}%`,
      r.holdingDaysLabel,
      `1:${r.rewardToRisk}`,
      r.technicalScore,
      r.fundamentalScore,
      r.swingScore,
      r.riskLevel,
      r.status,
    ]);
    const dateSlug = new Date().toISOString().slice(0, 10);
    if (kind === 'csv') {
      downloadCsvTable(`swing_scanner_${dateSlug}.csv`, headers, matrix);
    } else {
      downloadExcelTable(`swing_scanner_${dateSlug}.xls`, 'ERIK Swing Trading Recommendations', headers, matrix);
    }
  };

  const chartLevelLines: ChartTradeLevelLine[] = useMemo(() => {
    if (!selectedSetup) return [];
    return [
      { label: 'Target 3', price: selectedSetup.target3, color: '#059669', lineStyle: 'dashed' },
      { label: 'Target 2', price: selectedSetup.target2, color: '#10b981', lineStyle: 'dashed' },
      { label: 'Target 1', price: selectedSetup.target1, color: '#34d399', lineStyle: 'dotted' },
      { label: 'Entry Ideal', price: selectedSetup.entryRange.ideal, color: '#3b82f6', lineStyle: 'solid' },
      { label: 'Trail SL', price: selectedSetup.trailingStopLoss.level, color: '#f59e0b', lineStyle: 'dotted' },
      { label: 'Stop-Loss', price: selectedSetup.stopLoss, color: '#ef4444', lineStyle: 'solid' },
    ];
  }, [selectedSetup]);

  const weightTotal = useMemo(
    () => (Object.values(weights) as number[]).reduce((s, n) => s + Number(n || 0), 0),
    [weights],
  );

  const selectedBadge = selectedSetup ? getClassificationBadge(selectedSetup.classification) : null;

  return (
    <div className="space-y-6">
      {/* Top Regime, Context & Schedule Header */}
      <div className="steep-card p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-display text-2xl text-[#17191C] dark:text-[#E7E7E7] tracking-tight">
                Swing Trading Engine
              </h2>
              <span className="px-2.5 py-0.5 text-[11px] font-medium rounded-full border border-[#E7E8EA] dark:border-white/[0.08] text-[#777B86] dark:text-[#A0A0A0]">
                Delivery Long · 2–30 Sessions
              </span>
              {context && (
                <span className="px-2.5 py-0.5 text-[11px] font-medium rounded-full bg-[#17191C]/5 dark:bg-white/[0.08] text-[#17191C] dark:text-[#E7E7E7]">
                  Regime: {context.regime.label}
                </span>
              )}
              {context?.schedule && (
                <span className="px-2.5 py-0.5 text-[11px] font-medium rounded-full border border-[#E7E8EA] dark:border-white/[0.08] text-[#777B86] dark:text-[#A0A0A0]">
                  {context.schedule.istTimeShort} · {context.schedule.marketStatus.replace(/_/g, ' ')}
                </span>
              )}
            </div>
            <p className="text-xs text-[#777B86] dark:text-[#A0A0A0] max-w-4xl">
              {context?.regime.guidance ||
                'Multi-timeframe 7-TF structural swing engine spanning 14 strategies, 23 chart patterns, sector-aware fundamentals, and gap-stressed risk sizing.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => runScan(0)}
              disabled={scanning}
              className="steep-pill-primary h-8 px-3.5 text-xs font-medium disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
              <span>{scanning ? 'Scanning Universe...' : 'Run Swing Scan'}</span>
            </button>
            <button
              type="button"
              onClick={() => setAutoScanEnabled((v) => !v)}
              className={`steep-pill-ghost h-8 px-3 text-xs ${
                autoScanEnabled ? 'text-emerald-600 dark:text-emerald-400' : ''
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>{autoScanEnabled ? 'Auto-Scan 5m: On' : 'Auto-Scan: Off'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className="steep-pill-ghost h-8 px-3 text-xs"
            >
              <Filter className="w-3.5 h-3.5" />
              <span>Rules & Weights</span>
            </button>
            <button
              type="button"
              onClick={() => setSimulateStale((v) => !v)}
              className={`steep-pill-ghost h-8 px-3 text-xs ${
                simulateStale ? 'text-amber-600 dark:text-amber-400' : ''
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>{simulateStale ? 'Stale Test: On' : 'Test Stale Gate'}</span>
            </button>
          </div>
        </div>

        {/* Benchmark, VIX, FII/DII & Schedule Telemetry Grid */}
        {context && (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 pt-2 border-t border-[#E7E8EA] dark:border-white/[0.06]">
            <div className="p-2.5 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
              <div className="text-[11px] text-[#777B86] dark:text-[#898989]">Nifty 50</div>
              <div className="font-mono-tabular text-sm font-medium mt-0.5">
                {context.nifty50.price !== null ? context.nifty50.price.toLocaleString('en-IN') : '—'}
                {context.nifty50.changePct !== null && (
                  <span
                    className={`ml-1.5 text-xs ${
                      context.nifty50.changePct >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {context.nifty50.changePct >= 0 ? '+' : ''}
                    {context.nifty50.changePct.toFixed(2)}%
                  </span>
                )}
              </div>
              <div className="text-[10px] text-[#777B86] dark:text-[#898989] mt-0.5">
                50 EMA {context.nifty50.ema50?.toLocaleString('en-IN') ?? '—'} · 200 EMA{' '}
                {context.nifty50.ema200?.toLocaleString('en-IN') ?? '—'}
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
              <div className="text-[11px] text-[#777B86] dark:text-[#898989]">India VIX</div>
              <div className="font-mono-tabular text-sm font-medium mt-0.5">
                {context.indiaVix.value !== null ? context.indiaVix.value.toFixed(2) : 'Unavailable'}
              </div>
              <div className="text-[10px] text-[#777B86] dark:text-[#898989] mt-0.5">{context.indiaVix.regime}</div>
            </div>

            <div className="p-2.5 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
              <div className="text-[11px] text-[#777B86] dark:text-[#898989]">Nifty 500</div>
              <div className="font-mono-tabular text-sm font-medium mt-0.5">
                {context.nifty500.price !== null ? context.nifty500.price.toLocaleString('en-IN') : '—'}
              </div>
              <div className="text-[10px] text-[#777B86] dark:text-[#898989] mt-0.5">
                {context.nifty500.changePct !== null
                  ? `${context.nifty500.changePct >= 0 ? '+' : ''}${context.nifty500.changePct.toFixed(2)}%`
                  : 'Broad market proxy'}
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
              <div className="text-[11px] text-[#777B86] dark:text-[#898989]">FII Cash Provisional</div>
              <div className="font-mono-tabular text-xs font-medium mt-1 truncate">
                {context.fiiDii?.fiiNetCashCr ?? 'Check NSE provisional'}
              </div>
              <div className="text-[10px] text-[#777B86] dark:text-[#898989] mt-0.5 truncate">
                DII: {context.fiiDii?.diiNetCashCr ?? 'Check NSE provisional'}
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
              <div className="text-[11px] text-[#777B86] dark:text-[#898989]">Top Leading Sectors</div>
              <div className="text-xs font-medium mt-1 truncate">
                {context.sectorRotation
                  .filter((s) => s.quadrant === 'Leading')
                  .slice(0, 2)
                  .map((s) => s.sector)
                  .join(', ') || context.sectorRotation[0]?.sector || 'Mixed'}
              </div>
              <div className="text-[10px] text-[#777B86] dark:text-[#898989] mt-0.5">
                60D Relative Strength vs Nifty
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
              <div className="text-[11px] text-[#777B86] dark:text-[#898989]">Execution Mode</div>
              <div className="text-xs font-medium mt-1">Read-Only Broker Status</div>
              <button
                type="button"
                onClick={onOpenAngelGuide}
                className="text-[10px] text-sky-600 dark:text-sky-400 hover:underline mt-0.5 text-left"
              >
                {context.brokers[0]?.status === 'CONNECTED'
                  ? 'Angel One Live + Auto-Order Disabled'
                  : 'Connect Angel One / Paper Mode'}
              </button>
            </div>
          </div>
        )}

        {/* 9-Slot IST Swing Schedule Strip */}
        {context?.schedule && (
          <div className="pt-2 border-t border-[#E7E8EA] dark:border-white/[0.06]">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="text-[11px] font-medium text-[#777B86] dark:text-[#898989]">
                IST Swing Workflow Schedule · {context.schedule.note}
              </span>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-1.5">
              {context.schedule.slots.map((slot) => (
                <div
                  key={slot.id}
                  title={slot.purpose}
                  className={`px-2 py-1.5 rounded-lg border text-[11px] ${
                    slot.active
                      ? 'border-[#17191C] dark:border-white bg-[#17191C] text-white dark:bg-white dark:text-black'
                      : slot.completedToday
                        ? 'border-emerald-500/30 bg-emerald-500/5 text-[#17191C] dark:text-[#E7E7E7]'
                        : 'border-[#E7E8EA] dark:border-white/[0.06] text-[#777B86] dark:text-[#898989]'
                  }`}
                >
                  <div className="font-mono-tabular font-medium truncate">{slot.timeIst}</div>
                  <div className="truncate text-[10px] opacity-85">{slot.label}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Customizable Screener Thresholds & 10-Category Scoring Weights Drawer */}
        {showFilters && (
          <div className="pt-4 border-t border-[#E7E8EA] dark:border-white/[0.08] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-medium">Custom Swing Screener Rules & 100-Point Model Weights</h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConfig(DEFAULT_SWING_SCREENER_CONFIG);
                    setWeights(DEFAULT_SWING_WEIGHTS);
                  }}
                  className="steep-pill-ghost h-7 px-2.5 text-[11px]"
                >
                  Reset Institutional Defaults
                </button>
                <button
                  type="button"
                  onClick={() => runScan(0)}
                  className="steep-pill-primary h-7 px-3 text-[11px]"
                >
                  Apply & Rescan
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-[11px] text-[#777B86] dark:text-[#898989]">Universe Scope</span>
                <select
                  value={config.universeMode}
                  onChange={(e) =>
                    setConfig({ ...config, universeMode: e.target.value as SwingScreenerConfig['universeMode'] })
                  }
                  className="w-full h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919]"
                >
                  <option value="NIFTY_500">Nifty 500 & Liquid</option>
                  <option value="NSE_ALL">NSE Full Universe</option>
                  <option value="BSE_ALL">BSE Full Universe</option>
                  <option value="ALL">All NSE + BSE</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[#777B86] dark:text-[#898989]">Min Price (₹)</span>
                <input
                  type="number"
                  value={config.minPrice}
                  onChange={(e) => setConfig({ ...config, minPrice: Math.max(10, Number(e.target.value)) })}
                  className="w-full h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919] font-mono-tabular"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[#777B86] dark:text-[#898989]">Min Mcap (₹ Cr)</span>
                <input
                  type="number"
                  value={config.minMarketCapCr}
                  onChange={(e) => setConfig({ ...config, minMarketCapCr: Math.max(100, Number(e.target.value)) })}
                  className="w-full h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919] font-mono-tabular"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[#777B86] dark:text-[#898989]">Min Avg Turnover (₹ Cr)</span>
                <input
                  type="number"
                  value={config.minAvgDailyTradedValueCr}
                  onChange={(e) =>
                    setConfig({ ...config, minAvgDailyTradedValueCr: Math.max(1, Number(e.target.value)) })
                  }
                  className="w-full h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919] font-mono-tabular"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[#777B86] dark:text-[#898989]">Min R:R (1:X)</span>
                <input
                  type="number"
                  step="0.1"
                  value={config.minRewardToRisk}
                  onChange={(e) => setConfig({ ...config, minRewardToRisk: Math.max(1, Number(e.target.value)) })}
                  className="w-full h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919] font-mono-tabular"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[#777B86] dark:text-[#898989]">Min Swing Score</span>
                <input
                  type="number"
                  value={config.minSwingScore}
                  onChange={(e) =>
                    setConfig({ ...config, minSwingScore: Math.min(95, Math.max(0, Number(e.target.value))) })
                  }
                  className="w-full h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919] font-mono-tabular"
                />
              </label>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium">
                  10-Category Model Weights (Normalized if redistributed · Sum = {weightTotal})
                </span>
                <label className="inline-flex items-center gap-2 text-[11px] text-[#777B86] dark:text-[#898989]">
                  <input
                    type="checkbox"
                    checked={config.allowLeveragedShortDerivatives}
                    onChange={(e) =>
                      setConfig({ ...config, allowLeveragedShortDerivatives: e.target.checked })
                    }
                  />
                  <span>Acknowledge F&O Futures Hedging (Cash Short Always Disabled)</span>
                </label>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
                {(
                  [
                    ['priceActionPatterns', 'Price Action & Patterns'],
                    ['trendMultiTimeframe', 'Trend & MTF Alignment'],
                    ['fundamentalQuality', 'Fundamental Quality'],
                    ['volumeDelivery', 'Volume & Delivery'],
                    ['relativeStrengthSector', 'RS & Sector'],
                    ['momentumIndicators', 'Momentum'],
                    ['marketRegimeSentiment', 'Market Regime'],
                    ['institutionalFno', 'Institutional & F&O'],
                    ['rewardToRiskStructure', 'Risk-to-Reward'],
                    ['newsCorporateEvents', 'News & Events'],
                  ] as Array<[keyof SwingScoreWeights, string]>
                ).map(([k, lbl]) => (
                  <label key={k} className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#FAFAFB] dark:bg-[#191919]">
                    <span className="truncate">{lbl}</span>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={weights[k]}
                      onChange={(e) => setWeights({ ...weights, [k]: Math.max(0, Number(e.target.value)) })}
                      className="w-12 h-6 px-1.5 text-right rounded border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#121212] font-mono-tabular"
                    />
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {toastMsg && (
        <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
          <span>{toastMsg}</span>
          <button type="button" onClick={() => setToastMsg(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Top-5 Swing Buckets (2-5d, 5-15d, 15-30d) */}
      {scanResult && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {[
            { title: 'Top 5 Short Swing', subtitle: '2–5 Trading Days', rows: scanResult.topShortSwing },
            { title: 'Top 5 Medium Swing', subtitle: '5–15 Trading Days', rows: scanResult.topMediumSwing },
            { title: 'Top 5 Extended Swing', subtitle: '15–30 Trading Days', rows: scanResult.topExtendedSwing },
          ].map((bucket) => (
            <div key={bucket.title} className="steep-card p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-medium">{bucket.title}</h3>
                  <div className="text-[11px] text-[#777B86] dark:text-[#898989]">{bucket.subtitle}</div>
                </div>
                <span className="font-mono-tabular text-xs px-2 py-0.5 rounded-full bg-[#17191C]/5 dark:bg-white/[0.08]">
                  {bucket.rows.length} Qualified
                </span>
              </div>
              {bucket.rows.length === 0 ? (
                <p className="text-xs text-[#777B86] dark:text-[#898989] py-3">
                  No qualified setups in this duration bucket under active score & R:R gates.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {bucket.rows.map((r) => (
                    <button
                      key={r.symbol}
                      type="button"
                      onClick={() => {
                        onSelectSymbol(r.symbol);
                        setSelectedSetup(r.setup);
                      }}
                      className="w-full flex items-center justify-between p-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.06] hover:bg-[#17191C]/[0.03] dark:hover:bg-white/[0.04] text-left transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium flex items-center gap-1.5">
                          <span>{r.ticker}</span>
                          <span className="font-mono-tabular text-[11px] text-[#777B86]">
                            {formatInr(r.cmp)}
                          </span>
                        </div>
                        <div className="text-[10px] text-[#777B86] dark:text-[#898989] truncate">
                          {r.strategyLabel.replace(/^Strategy [A-N] · /, '')} · R:R 1:{r.rewardToRisk}
                        </div>
                      </div>
                      <div className="text-right shrink-0 ml-2">
                        <div className="font-mono-tabular text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                          {r.swingScore}/100
                        </div>
                        <div className="font-mono-tabular text-[10px] text-[#777B86]">
                          +{r.expectedNetReturnPct.toFixed(1)}% net
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Full-Width 17-Column Dynamic Swing Recommendation Table + §25 Filters */}
      <div className="steep-card p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <h3 className="font-display text-lg text-[#17191C] dark:text-[#E7E7E7]">
              Dynamic Swing Recommendation Screener
            </h3>
            <p className="text-xs text-[#777B86] dark:text-[#898989]">
              {scanResult
                ? `Scanned ${scanResult.scannedCount} stocks (${scanResult.matchedUniverseCount} matched universe · ${scanResult.totalIndexed.toLocaleString('en-IN')} indexed) · ${scanResult.qualifiedCount} qualified at ${scanResult.evaluatedAtIst}`
                : 'Scanning Nifty 500 & liquid NSE/BSE equities...'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => handleExportTable('csv')} className="steep-pill-ghost h-8 px-3 text-xs">
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
            <button type="button" onClick={() => handleExportTable('xls')} className="steep-pill-ghost h-8 px-3 text-xs">
              <Download className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>
            <button type="button" onClick={() => handleExportTable('pdf')} className="steep-pill-ghost h-8 px-3 text-xs">
              <Download className="w-3.5 h-3.5" />
              <span>Print / PDF</span>
            </button>
            {scanResult?.nextOffset != null && (
              <button
                type="button"
                onClick={() => runScan(scanResult.nextOffset ?? 0)}
                disabled={scanning}
                className="steep-pill-ghost h-8 px-3 text-xs"
              >
                Next Batch
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowRejected((v) => !v)}
              className="steep-pill-ghost h-8 px-3 text-xs"
            >
              {showRejected ? 'Hide Rejected Audit' : `Rejected Audit (${scanResult?.rejectedSummary.length ?? 0})`}
            </button>
          </div>
        </div>

        {/* Interactive §25 Filter Row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-xs">
          <input
            type="text"
            placeholder="Ticker / Company..."
            value={config.query}
            onChange={(e) => setConfig({ ...config, query: e.target.value })}
            className="h-8 px-2.5 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919]"
          />
          <select
            value={config.holdingCategory}
            onChange={(e) =>
              setConfig({ ...config, holdingCategory: e.target.value as SwingScreenerConfig['holdingCategory'] })
            }
            className="h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919]"
          >
            <option value="ALL">All Horizons (2–30d)</option>
            <option value="SHORT_SWING">Short Swing (2–5d)</option>
            <option value="MEDIUM_SWING">Medium Swing (5–15d)</option>
            <option value="EXTENDED_SWING">Extended Swing (15–30d)</option>
          </select>
          <select
            value={config.strategyFilter}
            onChange={(e) =>
              setConfig({ ...config, strategyFilter: e.target.value as SwingScreenerConfig['strategyFilter'] })
            }
            className="h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919]"
          >
            <option value="ALL">All 14 Strategies</option>
            {ALL_STRATEGY_IDS.map((sid) => (
              <option key={sid} value={sid}>
                {SWING_STRATEGY_LABELS[sid]}
              </option>
            ))}
          </select>
          <select
            value={config.marketCapTier}
            onChange={(e) =>
              setConfig({ ...config, marketCapTier: e.target.value as SwingScreenerConfig['marketCapTier'] })
            }
            className="h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919]"
          >
            <option value="ALL">All Market Caps</option>
            <option value="LARGE_20K">Large Cap (&gt;₹20,000 Cr)</option>
            <option value="MID_5K_20K">Mid Cap (₹5K–20K Cr)</option>
            <option value="SMALL_1K_5K">Small Cap (₹1K–5K Cr)</option>
          </select>
          <select
            value={config.newsRiskFilter}
            onChange={(e) =>
              setConfig({ ...config, newsRiskFilter: e.target.value as SwingScreenerConfig['newsRiskFilter'] })
            }
            className="h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919]"
          >
            <option value="ALL">All News Risk</option>
            <option value="LOW">Low News Risk Only</option>
            <option value="MEDIUM">Medium News Risk</option>
            <option value="HIGH">High News Risk</option>
          </select>
          <select
            value={config.liquidityFilter}
            onChange={(e) =>
              setConfig({ ...config, liquidityFilter: e.target.value as SwingScreenerConfig['liquidityFilter'] })
            }
            className="h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919]"
          >
            <option value="ALL">All Liquid (&ge;₹10 Cr)</option>
            <option value="HIGH_25CR">High Liquidity (&ge;₹25 Cr)</option>
            <option value="STANDARD_10CR">Standard (&ge;₹10 Cr)</option>
          </select>
          <input
            type="number"
            placeholder="Min Tech Score"
            value={config.minTechnicalScore || ''}
            onChange={(e) => setConfig({ ...config, minTechnicalScore: Number(e.target.value || 0) })}
            className="h-8 px-2.5 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919] font-mono-tabular"
          />
          <button
            type="button"
            onClick={() => runScan(0)}
            disabled={scanning}
            className="steep-pill-primary h-8 px-3 text-xs justify-center"
          >
            Filter Scan
          </button>
        </div>

        {scanError && (
          <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300">
            {scanError}
          </div>
        )}

        {scanResult && scanResult.items.length === 0 ? (
          <div className="p-6 rounded-2xl border border-[#E7E8EA] dark:border-white/[0.08] bg-[#FAFAFB] dark:bg-[#181818] text-center space-y-2">
            <div className="text-sm font-medium text-[#17191C] dark:text-[#E7E7E7]">
              {scanResult.emptyStateMessage || 'No qualified swing trading setup found.'}
            </div>
            <p className="text-xs text-[#777B86] dark:text-[#898989] max-w-2xl mx-auto">
              Strict institutional filters enforce minimum Swing Score ({config.minSwingScore}/100), R:R (&ge;1:
              {config.minRewardToRisk}), stale-chase protection, liquidity, and delivery/trend alignment. Adjust
              thresholds in Rules & Weights or inspect the Rejected Audit to see exact exclusions.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E7E8EA] dark:border-white/[0.08] text-[11px] text-[#777B86] dark:text-[#898989]">
                  <th className="py-2 pr-3 font-medium">Rank</th>
                  <th className="py-2 pr-3 font-medium">Stock</th>
                  <th className="py-2 pr-3 font-medium text-right">CMP</th>
                  <th className="py-2 pr-3 font-medium">Strategy</th>
                  <th className="py-2 pr-3 font-medium text-right">Entry Range</th>
                  <th className="py-2 pr-3 font-medium text-right">T1</th>
                  <th className="py-2 pr-3 font-medium text-right">T2</th>
                  <th className="py-2 pr-3 font-medium text-right">T3</th>
                  <th className="py-2 pr-3 font-medium text-right">SL</th>
                  <th className="py-2 pr-3 font-medium text-right">Exp. Return</th>
                  <th className="py-2 pr-3 font-medium">Holding</th>
                  <th className="py-2 pr-3 font-medium text-right">R:R</th>
                  <th className="py-2 pr-3 font-medium text-right">Tech</th>
                  <th className="py-2 pr-3 font-medium text-right">Fund</th>
                  <th className="py-2 pr-3 font-medium text-right">Score</th>
                  <th className="py-2 pr-3 font-medium">Risk</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7E8EA] dark:divide-white/[0.05]">
                {(scanResult?.items ?? []).map((row: SwingScanRow) => (
                  <tr
                    key={row.symbol}
                    onClick={() => {
                      onSelectSymbol(row.symbol);
                      setSelectedSetup(row.setup);
                    }}
                    className={`cursor-pointer transition-colors ${
                      selectedSetup?.symbol === row.symbol
                        ? 'bg-[#17191C]/[0.05] dark:bg-white/[0.07]'
                        : 'hover:bg-[#17191C]/[0.03] dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    <td className="py-2.5 pr-3 font-mono-tabular">#{row.rank}</td>
                    <td className="py-2.5 pr-3 font-medium whitespace-nowrap">
                      <div>{row.ticker}</div>
                      <div className="text-[10px] text-[#777B86] dark:text-[#898989]">{row.sector}</div>
                    </td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-right whitespace-nowrap">
                      <div>{formatInr(row.cmp)}</div>
                      <div
                        className={`text-[10px] ${
                          row.changePct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {row.changePct >= 0 ? '+' : ''}
                        {row.changePct.toFixed(2)}%
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap max-w-[160px] truncate">
                      {row.strategyLabel.replace(/^Strategy [A-N] · /, '')}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-right whitespace-nowrap">
                      {formatInr(row.entryRange.low, 1)}–{formatInr(row.entryRange.high, 1)}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-right text-emerald-600 dark:text-emerald-400">
                      {formatInr(row.target1, 1)}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-right text-emerald-600 dark:text-emerald-400 font-medium">
                      {formatInr(row.target2, 1)}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-right text-emerald-600 dark:text-emerald-400">
                      {formatInr(row.target3, 1)}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-right text-rose-600 dark:text-rose-400">
                      {formatInr(row.stopLoss, 1)}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-right whitespace-nowrap">
                      +{row.expectedNetReturnPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{row.holdingDaysLabel}</td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-right">1:{row.rewardToRisk}</td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-right">{row.technicalScore}</td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-right">{row.fundamentalScore}</td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-right font-semibold">{row.swingScore}</td>
                    <td className="py-2.5 pr-3">{row.riskLevel}</td>
                    <td className="py-2.5">
                      <span className={`px-2 py-0.5 text-[10px] rounded-full border ${getStatusPillTone(row.status)}`}>
                        {row.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {showRejected && scanResult && scanResult.rejectedSummary.length > 0 && (
          <div className="pt-3 border-t border-[#E7E8EA] dark:border-white/[0.08] space-y-2">
            <h4 className="text-xs font-medium text-[#777B86] dark:text-[#898989]">
              Rejected / Filtered Stocks Audit
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
              {scanResult.rejectedSummary.map((rej) => (
                <button
                  key={rej.symbol}
                  type="button"
                  onClick={() => onSelectSymbol(rej.symbol)}
                  className="p-2.5 rounded-xl border border-[#E7E8EA] dark:border-white/[0.06] text-left hover:bg-[#17191C]/[0.03] dark:hover:bg-white/[0.03]"
                >
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span>{rej.ticker}</span>
                    <span className="font-mono-tabular text-[#777B86]">Score {rej.swingScore}/100</span>
                  </div>
                  <div className="text-[11px] text-rose-600 dark:text-rose-400 mt-1 line-clamp-2">
                    {rej.reasons[0]}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Selected Stock Detailed 7-Tab Analysis Workspace */}
      <div className="steep-card p-5 space-y-5">
        {analyzing && (
          <div className="text-xs text-[#777B86] dark:text-[#898989] py-2">
            Evaluating 7 timeframes, 14 swing strategies, 23 chart patterns & fundamentals for {activeSymbol}...
          </div>
        )}
        {analyzeError && (
          <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300">
            {analyzeError}
          </div>
        )}

        {selectedSetup && (
          <>
            {/* Selected Stock Summary Banner */}
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-[#E7E8EA] dark:border-white/[0.08]">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h3 className="font-display text-2xl text-[#17191C] dark:text-[#E7E7E7]">
                    {selectedSetup.companyName} ({selectedSetup.ticker})
                  </h3>
                  <span className="font-mono-tabular text-lg font-medium">{formatInr(selectedSetup.cmp)}</span>
                  <span
                    className={`font-mono-tabular text-xs ${
                      selectedSetup.changePct >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {selectedSetup.changePct >= 0 ? '+' : ''}
                    {selectedSetup.changePct.toFixed(2)}%
                  </span>
                  {selectedBadge && (
                    <span className={`px-2.5 py-0.5 text-[11px] font-medium rounded-full border ${selectedBadge.tone}`}>
                      {selectedBadge.label} · {selectedSetup.swingScore}/100
                    </span>
                  )}
                  <span className={`px-2.5 py-0.5 text-[11px] rounded-full border ${getStatusPillTone(selectedSetup.status)}`}>
                    {selectedSetup.status}
                  </span>
                </div>
                <div className="text-xs text-[#777B86] dark:text-[#A0A0A0] flex flex-wrap gap-x-4 gap-y-1">
                  <span>{selectedSetup.primaryStrategyLabel}</span>
                  <span>Horizon: {selectedSetup.holdingBucketLabel}</span>
                  <span>R:R 1:{selectedSetup.rewardToRisk}</span>
                  <span>
                    Score Breakdown: Tech {selectedSetup.technicalScore} · Fund {selectedSetup.fundamentalScore} (Non-Calibrated)
                  </span>
                  <span>Data: {selectedSetup.dataTimestampIst}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenChart(selectedSetup.symbol)}
                  className="steep-pill-ghost h-8 px-3 text-xs"
                >
                  <BarChart2 className="w-3.5 h-3.5" />
                  <span>Full Chart</span>
                </button>
                <button
                  type="button"
                  onClick={handleAddPaperPosition}
                  className="steep-pill-ghost h-8 px-3 text-xs"
                >
                  <Target className="w-3.5 h-3.5" />
                  <span>Paper Buy Delivery</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await onAddToPortfolio(
                      selectedSetup,
                      riskResult?.recommendedShares || selectedSetup.recommendedPositionSizeDefault || 10,
                    );
                    setToastMsg(`Added ${selectedSetup.ticker} swing position to Firestore Portfolio.`);
                  }}
                  className="steep-pill-ghost h-8 px-3 text-xs"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                  <span>Log Portfolio</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await onSaveThesisReport(selectedSetup);
                    setToastMsg(`Saved ${selectedSetup.ticker} Swing Research Thesis to Track Record.`);
                  }}
                  className="steep-pill-primary h-8 px-3.5 text-xs font-medium"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Save Thesis</span>
                </button>
              </div>
            </div>

            {/* 7 Sub-Tabs */}
            <div className="flex flex-wrap items-center gap-1.5 border-b border-[#E7E8EA] dark:border-white/[0.08] pb-3">
              {(
                [
                  ['overview', 'Overview & 18-Pt Report'],
                  ['charts_patterns', 'Charts, 23 Patterns & MTF'],
                  ['fundamentals_events', 'Fundamentals, Delivery & Events'],
                  ['sector_rs', 'Sector Rotation & RS'],
                  ['ai_explain', 'AI Explanation'],
                  ['risk_paper_journal', 'Risk, Paper Portfolio & 10-Method Exit'],
                  ['backtester', 'Walk-Forward Backtest (2y–10y)'],
                ] as Array<[SwingTabId, string]>
              ).map(([tid, label]) => (
                <button
                  key={tid}
                  type="button"
                  onClick={() => setActiveTab(tid)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-full transition-colors ${
                    activeTab === tid
                      ? 'bg-[#17191C] text-white dark:bg-white dark:text-black'
                      : 'text-[#777B86] dark:text-[#A0A0A0] hover:bg-[#17191C]/[0.05] dark:hover:bg-white/[0.06]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* TAB 1: OVERVIEW & 18-POINT SWING REPORT */}
            {activeTab === 'overview' && (
              <div className="space-y-5">
                {selectedSetup.hardGatesTriggered.length > 0 && (
                  <div className="p-3.5 rounded-xl border border-rose-500/35 bg-rose-500/10 space-y-1 text-xs text-rose-700 dark:text-rose-300">
                    <div className="font-medium flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4" />
                      <span>Hard Compliance Gates Triggered</span>
                    </div>
                    <ul className="list-disc pl-5 space-y-0.5">
                      {selectedSetup.hardGatesTriggered.map((g, i) => (
                        <li key={i}>{g}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {selectedSetup.scoreWeightRedistributed && (
                  <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-300">
                    Unavailable feed components ({selectedSetup.unavailableCategories.join(', ')}) were excluded rather
                    than fabricated, and weights were proportionally redistributed across available factors.
                  </div>
                )}

                {/* Key Execution Levels Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
                  <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                    <div className="text-[11px] text-[#777B86]">Buy Entry Zone</div>
                    <div className="font-mono-tabular text-sm font-medium mt-0.5">
                      {formatInr(selectedSetup.entryRange.low)}–{formatInr(selectedSetup.entryRange.high)}
                    </div>
                    <div className="text-[10px] text-[#777B86] mt-0.5">
                      Limit ideal {formatInr(selectedSetup.entryModes.limitOrderPrice)}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                    <div className="text-[11px] text-[#777B86]">Targets (T1 / T2 / T3)</div>
                    <div className="font-mono-tabular text-sm font-medium text-emerald-600 dark:text-emerald-400 mt-0.5">
                      {formatInr(selectedSetup.target1, 0)} / {formatInr(selectedSetup.target2, 0)} /{' '}
                      {formatInr(selectedSetup.target3, 0)}
                    </div>
                    <div className="text-[10px] text-[#777B86] mt-0.5">
                      Net exp. +{selectedSetup.expectedNetReturnPct.toFixed(2)}% (after 0.38% cost)
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                    <div className="text-[11px] text-[#777B86]">Stop-Loss & Invalidation</div>
                    <div className="font-mono-tabular text-sm font-medium text-rose-600 dark:text-rose-400 mt-0.5">
                      {formatInr(selectedSetup.stopLoss)}
                    </div>
                    <div className="text-[10px] text-[#777B86] mt-0.5">
                      Invalidate below {formatInr(selectedSetup.invalidationLevel)}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                    <div className="text-[11px] text-[#777B86]">Trailing SL Method</div>
                    <div className="font-mono-tabular text-sm font-medium text-amber-600 dark:text-amber-400 mt-0.5">
                      {formatInr(selectedSetup.trailingStopLoss.level)}
                    </div>
                    <div className="text-[10px] text-[#777B86] mt-0.5 truncate">
                      {selectedSetup.trailingStopLoss.method.replace(/_/g, ' ')}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                    <div className="text-[11px] text-[#777B86]">Holding Horizon & Expiry</div>
                    <div className="text-sm font-medium mt-0.5">{selectedSetup.holdingBucketLabel}</div>
                    <div className="text-[10px] text-[#777B86] mt-0.5">
                      Signal expires {selectedSetup.signalExpiryDateIst}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                    <div className="text-[11px] text-[#777B86]">Risk & Default Qty</div>
                    <div className="text-sm font-medium mt-0.5">
                      {selectedSetup.riskLevel} · {selectedSetup.recommendedPositionSizeDefault} sh
                    </div>
                    <div className="text-[10px] text-[#777B86] mt-0.5">
                      Turnover ₹{selectedSetup.avgDailyTradedValueCr} Cr/day
                    </div>
                  </div>
                </div>

                {/* 5 Entry Modes & Invalidation / Conflicting Evidence */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl border border-[#E7E8EA] dark:border-white/[0.08] space-y-2 text-xs">
                    <h4 className="font-medium text-sm">5 Execution Entry Modes</h4>
                    <div>
                      <span className="font-medium">Immediate Entry:</span> {selectedSetup.entryModes.immediate}
                    </div>
                    <div>
                      <span className="font-medium">Conditional Breakout Trigger:</span>{' '}
                      {selectedSetup.entryModes.conditionalBreakout
                        ? formatInr(selectedSetup.entryModes.conditionalBreakout)
                        : 'N/A'}
                    </div>
                    <div>
                      <span className="font-medium">Pullback Zone:</span> {selectedSetup.entryModes.pullbackZone}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {selectedSetup.entryModes.staggeredTranches.map((t) => (
                        <span
                          key={t.tranche}
                          className="px-2 py-1 rounded-lg bg-[#FAFAFB] dark:bg-[#191919] font-mono-tabular text-[11px]"
                        >
                          {t.tranche} ({t.pct}%): {formatInr(t.price)}
                        </span>
                      ))}
                    </div>
                    {selectedSetup.entryModes.staleEntryRejected && (
                      <div className="text-rose-600 dark:text-rose-400 font-medium">
                        Stale Entry Chase Guard: {selectedSetup.entryModes.staleEntryReason}
                      </div>
                    )}
                  </div>

                  <div className="p-4 rounded-xl border border-[#E7E8EA] dark:border-white/[0.08] space-y-2 text-xs">
                    <h4 className="font-medium text-sm">Thesis Reasoning, Conflicting Evidence & Invalidation</h4>
                    <ul className="list-disc pl-4 space-y-1">
                      {selectedSetup.tradeReasoning.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                    {selectedSetup.conflictingEvidence.length > 0 && (
                      <div className="pt-1 text-amber-700 dark:text-amber-300">
                        <span className="font-medium">Conflicting Signals: </span>
                        {selectedSetup.conflictingEvidence.join(' • ')}
                      </div>
                    )}
                    <div className="pt-1 text-[#777B86] dark:text-[#898989]">
                      <span className="font-medium">Duration Uncertainty: </span>
                      {selectedSetup.holdingUncertainNote}
                    </div>
                  </div>
                </div>

                {/* 10-Category Scoring Breakdown */}
                <div className="space-y-2">
                  <h4 className="text-sm font-medium">10-Category Weighted Swing Scorecard (Total {selectedSetup.swingScore}/100)</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-2.5">
                    {selectedSetup.categoryBreakdown.map((cat) => (
                      <div
                        key={cat.key}
                        className="p-3 rounded-xl border border-[#E7E8EA] dark:border-white/[0.08] space-y-1 text-xs"
                      >
                        <div className="flex items-center justify-between font-medium">
                          <span className="truncate">{cat.label}</span>
                          <span className="font-mono-tabular">
                            {cat.available ? `${cat.netScore}/${cat.effectiveWeight}` : 'N/A'}
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-[#E7E8EA] dark:bg-white/[0.08] overflow-hidden">
                          <div
                            className="h-full bg-emerald-500"
                            style={{
                              width: `${cat.effectiveWeight > 0 ? Math.min(100, (cat.netScore / cat.effectiveWeight) * 100) : 0}%`,
                            }}
                          />
                        </div>
                        <p className="text-[11px] text-[#777B86] dark:text-[#898989] line-clamp-2">
                          {cat.available ? cat.rationale : cat.unavailableReason}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 14-Strategy Evaluation & 7-Timeframe Table */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl border border-[#E7E8EA] dark:border-white/[0.08] space-y-2">
                    <h4 className="text-sm font-medium">14 Swing Strategies Evaluation Matrix</h4>
                    <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                      {selectedSetup.strategies.map((st) => (
                        <div
                          key={st.strategyId}
                          className={`p-2 rounded-lg text-xs border ${
                            st.triggered
                              ? 'border-emerald-500/30 bg-emerald-500/5'
                              : 'border-[#E7E8EA] dark:border-white/[0.05] opacity-75'
                          }`}
                        >
                          <div className="flex items-center justify-between font-medium">
                            <span>
                              {st.name} {st.regimePreferred ? '· Regime Fit' : ''}
                            </span>
                            <span className="font-mono-tabular">
                              {st.triggered ? `TRIGGERED (${st.confidenceScore})` : `No (${st.confidenceScore})`}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#777B86] dark:text-[#898989] mt-0.5">{st.rationale}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="p-4 rounded-xl border border-[#E7E8EA] dark:border-white/[0.08] space-y-2">
                    <h4 className="text-sm font-medium">7-Timeframe Multi-Horizon Alignment</h4>
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-[#E7E8EA] dark:border-white/[0.08] text-[11px] text-[#777B86]">
                          <th className="py-1.5">TF</th>
                          <th className="py-1.5">State</th>
                          <th className="py-1.5">Stance</th>
                          <th className="py-1.5 text-right">RSI</th>
                          <th className="py-1.5">Role</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E7E8EA] dark:divide-white/[0.05]">
                        {selectedSetup.multiTimeframe.map((tf) => (
                          <tr key={tf.timeframe}>
                            <td className="py-1.5 font-medium">{tf.label}</td>
                            <td className="py-1.5 text-[11px]">{tf.candleState.replace(/_/g, ' ')}</td>
                            <td
                              className={`py-1.5 font-medium ${
                                tf.stance === 'BULLISH'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : tf.stance === 'BEARISH'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : ''
                              }`}
                            >
                              {tf.stance}
                            </td>
                            <td className="py-1.5 text-right font-mono-tabular">
                              {tf.rsi14 !== null ? tf.rsi14.toFixed(1) : '—'}
                            </td>
                            <td className="py-1.5 text-[11px] text-[#777B86] truncate max-w-[160px]">
                              {tf.responsibility}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: CHARTS, 23 PATTERNS, VOLUME PROFILE & INDICATORS */}
            {activeTab === 'charts_patterns' && (
              <div className="space-y-5">
                <ComprehensiveChart
                  symbol={selectedSetup.symbol}
                  height={460}
                  tradeLevelLines={chartLevelLines}
                />

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl border border-[#E7E8EA] dark:border-white/[0.08] space-y-2">
                    <h4 className="text-sm font-medium">
                      Detected Bullish & Bearish Chart Patterns ({selectedSetup.chartPatterns.length})
                    </h4>
                    {selectedSetup.chartPatterns.length === 0 ? (
                      <p className="text-xs text-[#777B86]">No qualifying structural chart patterns detected in current lookback.</p>
                    ) : (
                      <div className="space-y-2">
                        {selectedSetup.chartPatterns.map((p, i) => (
                          <div
                            key={`${p.id}-${i}`}
                            className={`p-2.5 rounded-lg border text-xs ${
                              p.direction === 'BULLISH'
                                ? 'border-emerald-500/30 bg-emerald-500/5'
                                : 'border-rose-500/30 bg-rose-500/5'
                            }`}
                          >
                            <div className="flex items-center justify-between font-medium">
                              <span>
                                {p.name} ({p.status.replace(/_/g, ' ')})
                              </span>
                              <span className="font-mono-tabular">Score {p.qualityScore}/100</span>
                            </div>
                            <div className="text-[11px] text-[#777B86] dark:text-[#898989] mt-0.5 font-mono-tabular">
                              Window: {p.startIso} → {p.endIso} ({p.formationDays}d) · Breakout {formatInr(p.breakoutLevel)} ·
                              Target {formatInr(p.targetProjection)} · Invalidation {formatInr(p.riskLevel)}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="p-4 rounded-xl border border-[#E7E8EA] dark:border-white/[0.08] space-y-3">
                    <h4 className="text-sm font-medium">
                      Candlestick Formations ({selectedSetup.candlestickPatterns.length}) & Volume Profile
                    </h4>
                    <div className="space-y-1.5">
                      {selectedSetup.candlestickPatterns.map((c, i) => (
                        <div key={`${c.id}-${i}`} className="flex items-center justify-between text-xs p-2 rounded-lg bg-[#FAFAFB] dark:bg-[#191919]">
                          <span>
                            {c.name} ({c.polarity === 'BULLISH' ? 'Bullish' : 'Exit Warning'}) · {c.priorTrend}
                          </span>
                          <span className="font-mono-tabular text-[11px]">
                            Body {c.bodyPct}% · Vol {c.volumeRatio}x
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="p-3 rounded-lg bg-[#FAFAFB] dark:bg-[#191919] text-xs space-y-1">
                      <div className="font-medium">Volume Profile ({selectedSetup.technicals.volumeProfile.sourceKind})</div>
                      <div className="font-mono-tabular">
                        POC {formatInr(selectedSetup.technicals.volumeProfile.poc)} · VAH{' '}
                        {formatInr(selectedSetup.technicals.volumeProfile.vah)} · VAL{' '}
                        {formatInr(selectedSetup.technicals.volumeProfile.val)}
                      </div>
                      <p className="text-[11px] text-[#777B86]">{selectedSetup.technicals.volumeProfile.note}</p>
                    </div>
                  </div>
                </div>

                {/* Technical Profile & Multi-Horizon Relative Strength */}
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                    <div className="text-[11px] text-[#777B86]">EMAs (20 / 50 / 200)</div>
                    <div className="font-mono-tabular mt-1">
                      {formatInr(selectedSetup.technicals.ema.ema20, 0)} /{' '}
                      {formatInr(selectedSetup.technicals.ema.ema50, 0)} /{' '}
                      {formatInr(selectedSetup.technicals.ema.ema200, 0)}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                    <div className="text-[11px] text-[#777B86]">Ichimoku & Supertrend</div>
                    <div className="font-medium mt-1">
                      {selectedSetup.technicals.ichimoku.aboveCloud ? 'Above Cloud' : 'Inside/Below'} ·{' '}
                      {selectedSetup.technicals.supertrend.direction ?? '—'}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                    <div className="text-[11px] text-[#777B86]">Donchian (20D Upper)</div>
                    <div className="font-mono-tabular mt-1">{formatInr(selectedSetup.technicals.donchian20.upper)}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                    <div className="text-[11px] text-[#777B86]">Anchored VWAP</div>
                    <div className="font-mono-tabular mt-1">{formatInr(selectedSetup.technicals.anchoredVwap.value)}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                    <div className="text-[11px] text-[#777B86]">RS vs Nifty (1M / 3M)</div>
                    <div className="font-mono-tabular mt-1">
                      {selectedSetup.technicals.rsVsNifty.m1 ?? '—'}% / {selectedSetup.technicals.rsVsNifty.m3 ?? '—'}%
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                    <div className="text-[11px] text-[#777B86]">HV 20D & Squeeze</div>
                    <div className="font-mono-tabular mt-1">
                      {selectedSetup.technicals.historicalVolatilityPct ?? '—'}% ·{' '}
                      {selectedSetup.technicals.keltner.squeezeOn ? 'Squeeze ON' : 'Normal'}
                    </div>
                  </div>
                </div>

                {selectedSetup.marketDepth && <MarketDepthPanel depth={selectedSetup.marketDepth} />}
              </div>
            )}

            {/* TAB 3: FUNDAMENTALS, DELIVERY & CORPORATE EVENTS */}
            {activeTab === 'fundamentals_events' && (
              <div className="space-y-5 text-xs">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl border border-[#E7E8EA] dark:border-white/[0.08] space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-sm font-medium">
                        Sector-Aware Fundamental Audit ({selectedSetup.fundamentals.sectorClassification})
                      </h4>
                      <span className="font-mono-tabular font-semibold">
                        {selectedSetup.fundamentals.scoreOutOf100}/100
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {selectedSetup.fundamentals.passedChecks.map((c, i) => (
                        <div key={i} className="flex justify-between p-2 rounded-lg bg-emerald-500/5">
                          <span>{c.label}</span>
                          <span className="font-mono-tabular text-emerald-700 dark:text-emerald-300">
                            {c.value} ({c.benchmark})
                          </span>
                        </div>
                      ))}
                      {selectedSetup.fundamentals.failedChecks.map((c, i) => (
                        <div key={i} className="flex justify-between p-2 rounded-lg bg-rose-500/5">
                          <span>{c.label}</span>
                          <span className="font-mono-tabular text-rose-700 dark:text-rose-300">
                            {c.value} ({c.benchmark})
                          </span>
                        </div>
                      ))}
                      {selectedSetup.fundamentals.unavailableChecks.length > 0 && (
                        <div className="p-2 rounded-lg bg-[#FAFAFB] dark:bg-[#191919] text-[#777B86]">
                          Unavailable Checks (Excluded Without Fabrication):{' '}
                          {selectedSetup.fundamentals.unavailableChecks.join(', ')}
                        </div>
                      )}
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#FAFAFB] dark:bg-[#191919]">
                      <div className="font-medium">Ownership & Pledge Disclosures</div>
                      <p className="text-[#777B86] dark:text-[#898989] mt-0.5">
                        {selectedSetup.fundamentals.ownershipDisclosures.statusNote}
                      </p>
                    </div>
                  </div>

                  <div className="p-4 rounded-xl border border-[#E7E8EA] dark:border-white/[0.08] space-y-3">
                    <h4 className="text-sm font-medium">Delivery, F&O Context & Corporate Event Calendar</h4>
                    <div className="p-2.5 rounded-lg bg-[#FAFAFB] dark:bg-[#191919] space-y-1">
                      <div className="font-medium">NSE Delivery Report Status</div>
                      <p className="text-[#777B86]">{selectedSetup.deliveryMetrics.note}</p>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#FAFAFB] dark:bg-[#191919] space-y-1">
                      <div className="font-medium">F&O / Derivatives Positioning Status</div>
                      <p className="text-[#777B86]">{selectedSetup.fnoMetrics.notice}</p>
                    </div>

                    <div className="space-y-1.5 max-h-60 overflow-y-auto">
                      <div className="font-medium">Verified Corporate Events & News ({selectedSetup.corporateEvents.length})</div>
                      {selectedSetup.corporateEvents.length === 0 ? (
                        <p className="text-[#777B86]">No verified corporate announcements or earnings alerts matched.</p>
                      ) : (
                        selectedSetup.corporateEvents.map((ev, i) => (
                          <a
                            key={i}
                            href={ev.url}
                            target="_blank"
                            rel="noreferrer"
                            className="block p-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.06] hover:bg-[#17191C]/[0.03]"
                          >
                            <div className="flex items-center justify-between font-medium">
                              <span className="truncate">{ev.title}</span>
                              <span className="ml-2 shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-[#17191C]/5 dark:bg-white/[0.08]">
                                {ev.category} · {ev.sentiment}
                              </span>
                            </div>
                            <div className="text-[10px] text-[#777B86] mt-0.5">
                              {ev.sourceName} · {ev.eventDate}
                            </div>
                          </a>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 4: SECTOR ROTATION & RS HEATMAP */}
            {activeTab === 'sector_rs' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-medium">NSE Sector Rotation Heatmap (5D / 10D / 20D / 60D & RS vs Nifty)</h4>
                  <span className="text-xs text-[#777B86]">
                    Stock Sector: {selectedSetup.sector} ({selectedSetup.sectorQuadrant}) · Universe RS Percentile:{' '}
                    {selectedSetup.rsPercentileUniverse ?? 'Scan Cohort Pending'}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[#E7E8EA] dark:border-white/[0.08] text-[11px] text-[#777B86]">
                        <th className="py-2">Sector Index</th>
                        <th className="py-2 text-right">5D %</th>
                        <th className="py-2 text-right">10D %</th>
                        <th className="py-2 text-right">20D %</th>
                        <th className="py-2 text-right">60D %</th>
                        <th className="py-2 text-right">RS vs Nifty</th>
                        <th className="py-2">Quadrant</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E7E8EA] dark:divide-white/[0.05]">
                      {(context?.sectorRotation ?? []).map((sec) => (
                        <tr key={sec.indexSymbol}>
                          <td className="py-2 font-medium">{sec.sector}</td>
                          <td className="py-2 text-right font-mono-tabular">{sec.change5D?.toFixed(2) ?? '—'}%</td>
                          <td className="py-2 text-right font-mono-tabular">{sec.change10D?.toFixed(2) ?? '—'}%</td>
                          <td className="py-2 text-right font-mono-tabular">{sec.change20D?.toFixed(2) ?? '—'}%</td>
                          <td className="py-2 text-right font-mono-tabular">{sec.change60D?.toFixed(2) ?? '—'}%</td>
                          <td className="py-2 text-right font-mono-tabular font-medium">
                            {sec.rsVsNifty !== null ? `${sec.rsVsNifty >= 0 ? '+' : ''}${sec.rsVsNifty.toFixed(2)}%` : '—'}
                          </td>
                          <td className="py-2">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] ${
                                sec.quadrant === 'Leading'
                                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                  : sec.quadrant === 'Improving'
                                    ? 'bg-sky-500/12 text-sky-700 dark:text-sky-300'
                                    : sec.quadrant === 'Weakening'
                                      ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
                                      : 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                              }`}
                            >
                              {sec.quadrant}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 5: GROUNDED AI EXPLANATION */}
            {activeTab === 'ai_explain' && (
              <div className="space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-medium">Grounded Quantitative Swing Explainability</h4>
                    <p className="text-[#777B86] dark:text-[#898989]">
                      Strictly grounded in computed indicators, chart patterns, verified filings, and both favorable and conflicting evidence.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleGenerateAiExplain}
                    disabled={aiLoading}
                    className="steep-pill-primary h-8 px-4 text-xs font-medium disabled:opacity-60"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      {aiLoading
                        ? 'Synthesizing Explanation...'
                        : isAuthenticated
                          ? 'Generate AI Swing Explanation'
                          : 'Sign In for AI Explanation'}
                    </span>
                  </button>
                </div>

                {aiError && (
                  <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300">
                    {aiError}
                  </div>
                )}

                {aiExplain && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="p-4 rounded-xl border border-[#E7E8EA] dark:border-white/[0.08] space-y-2.5">
                      <div>
                        <div className="font-medium text-sm">Why Selected / Current Eligibility</div>
                        <p className="mt-1 leading-relaxed">{aiExplain.whySelectedForSwing}</p>
                      </div>
                      <div>
                        <div className="font-medium text-sm">Market Regime & Pattern Structure</div>
                        <p className="mt-1 leading-relaxed">{aiExplain.marketRegimeAndStructure}</p>
                      </div>
                      <div>
                        <div className="font-medium text-sm">Fundamentals & Volume Backing</div>
                        <p className="mt-1 leading-relaxed">{aiExplain.fundamentalAndVolumeBacking}</p>
                      </div>
                      <div>
                        <div className="font-medium text-sm">Entry, Stop & Targets Plan</div>
                        <p className="mt-1 leading-relaxed">{aiExplain.entryStopAndTargetsPlan}</p>
                      </div>
                    </div>

                    <div className="p-4 rounded-xl border border-[#E7E8EA] dark:border-white/[0.08] space-y-3">
                      <div>
                        <div className="font-medium text-sm text-emerald-700 dark:text-emerald-300">
                          Favorable Catalysts
                        </div>
                        <ul className="list-disc pl-4 mt-1 space-y-1">
                          {aiExplain.favorableCatalysts.map((c, i) => (
                            <li key={i}>{c}</li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <div className="font-medium text-sm text-rose-700 dark:text-rose-300">
                          Unfavorable & Conflicting Risks
                        </div>
                        <ul className="list-disc pl-4 mt-1 space-y-1">
                          {aiExplain.unfavorableAndConflictingRisks.map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="p-3 rounded-lg bg-[#FAFAFB] dark:bg-[#191919]">
                        <div className="font-medium">Invalidation & Exit Discipline</div>
                        <p className="mt-1">{aiExplain.invalidationAndDiscipline}</p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 6: RISK SIZER, PAPER PORTFOLIO, 10-METHOD EXIT MONITOR & JOURNAL */}
            {activeTab === 'risk_paper_journal' && (
              <div className="space-y-6 text-xs">
                {/* Gap-Stress & Portfolio Heat Risk Sizer */}
                <div className="p-4 rounded-xl border border-[#E7E8EA] dark:border-white/[0.08] space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-medium">
                      Swing Capital, Gap-Stress & Portfolio Heat Risk Sizer ({selectedSetup.ticker})
                    </h4>
                    {riskResult && (
                      <span
                        className={`px-2.5 py-0.5 rounded-full font-medium border ${
                          riskResult.riskGateStatus === 'PASS'
                            ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                            : riskResult.riskGateStatus === 'CAUTION'
                              ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25'
                              : 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25'
                        }`}
                      >
                        Risk Gate: {riskResult.riskGateStatus}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#777B86]">Capital (₹)</span>
                      <input
                        type="number"
                        value={capitalInr}
                        onChange={(e) => setCapitalInr(Math.max(10_000, Number(e.target.value)))}
                        className="w-full h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919] font-mono-tabular"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#777B86]">Free Cash (₹)</span>
                      <input
                        type="number"
                        value={availableCashInr}
                        onChange={(e) => setAvailableCashInr(Math.max(0, Number(e.target.value)))}
                        className="w-full h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919] font-mono-tabular"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#777B86]">Risk / Trade (%)</span>
                      <input
                        type="number"
                        step="0.25"
                        value={riskPct}
                        onChange={(e) => setRiskPct(Math.max(0.25, Number(e.target.value)))}
                        className="w-full h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919] font-mono-tabular"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#777B86]">Gap Stress (%)</span>
                      <input
                        type="number"
                        step="0.5"
                        value={gapStressPct}
                        onChange={(e) => setGapStressPct(Math.max(0, Number(e.target.value)))}
                        className="w-full h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919] font-mono-tabular"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#777B86]">Max Stock (%)</span>
                      <input
                        type="number"
                        value={maxSinglePct}
                        onChange={(e) => setMaxSinglePct(Math.max(2, Number(e.target.value)))}
                        className="w-full h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919] font-mono-tabular"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#777B86]">Max Sector (%)</span>
                      <input
                        type="number"
                        value={maxSectorPct}
                        onChange={(e) => setMaxSectorPct(Math.max(5, Number(e.target.value)))}
                        className="w-full h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919] font-mono-tabular"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#777B86]">Portfolio DD (%)</span>
                      <input
                        type="number"
                        step="0.5"
                        value={currentDdPct}
                        onChange={(e) => setCurrentDdPct(Math.max(0, Number(e.target.value)))}
                        className="w-full h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919] font-mono-tabular"
                      />
                    </label>
                  </div>

                  {riskResult && (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                        <div className="p-2.5 rounded-lg bg-[#FAFAFB] dark:bg-[#191919]">
                          <div className="text-[11px] text-[#777B86]">Recommended Qty</div>
                          <div className="font-mono-tabular text-sm font-semibold">
                            {riskResult.recommendedShares} shares
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#FAFAFB] dark:bg-[#191919]">
                          <div className="text-[11px] text-[#777B86]">Position Value</div>
                          <div className="font-mono-tabular text-sm font-medium">
                            {formatInr(riskResult.positionValueInr, 0)} ({riskResult.positionAllocationPct}%)
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#FAFAFB] dark:bg-[#191919]">
                          <div className="text-[11px] text-[#777B86]">Stressed Gap Loss</div>
                          <div className="font-mono-tabular text-sm text-rose-600 dark:text-rose-400">
                            {formatInr(riskResult.stressedGapLossInr, 0)}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#FAFAFB] dark:bg-[#191919]">
                          <div className="text-[11px] text-[#777B86]">Statutory + CDSL DP</div>
                          <div className="font-mono-tabular text-sm">
                            {formatInr(riskResult.estimatedRoundTripChargesInr)}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#FAFAFB] dark:bg-[#191919]">
                          <div className="text-[11px] text-[#777B86]">Net Target PnL</div>
                          <div className="font-mono-tabular text-sm text-emerald-600 dark:text-emerald-400">
                            {formatInr(riskResult.netTargetPnlInr, 0)} (1:{riskResult.rewardToRiskNet})
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#FAFAFB] dark:bg-[#191919]">
                          <div className="text-[11px] text-[#777B86]">Portfolio Heat / Sector</div>
                          <div className="font-mono-tabular text-sm">
                            {riskResult.projectedPortfolioHeatPct}% / {riskResult.projectedSectorExposurePct}%
                          </div>
                        </div>
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-[#777B86] dark:text-[#898989]">
                        {riskResult.riskGateMessages.map((m, i) => (
                          <li key={i}>{m}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>

                {/* Paper Trading Portfolio & 10-Method Exit Monitor */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl border border-[#E7E8EA] dark:border-white/[0.08] space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-sm font-medium">Swing Paper Positions ({paperPositions.length})</h4>
                      <button type="button" onClick={refreshExitMonitor} className="steep-pill-ghost h-7 px-2.5 text-[11px]">
                        <RefreshCw className="w-3 h-3" />
                        <span>Evaluate 10 Exit Rules</span>
                      </button>
                    </div>
                    {paperPositions.length === 0 ? (
                      <p className="text-[#777B86]">
                        Click "Paper Buy Delivery" on any stock above to track paper swing entries, partial T1 exits, and 10 trailing-stop rules.
                      </p>
                    ) : (
                      <div className="space-y-2 max-h-72 overflow-y-auto">
                        {paperPositions.map((pos) => (
                          <div
                            key={pos.id}
                            className="p-2.5 rounded-lg border border-[#E7E8EA] dark:border-white/[0.06] space-y-1.5"
                          >
                            <div className="flex items-center justify-between font-medium">
                              <span>
                                {pos.ticker} · {pos.remainingShares}/{pos.initialShares} sh @ {formatInr(pos.entryPrice)}
                              </span>
                              <span
                                className={`font-mono-tabular ${
                                  pos.realizedPnlInr >= 0 ? 'text-emerald-600' : 'text-rose-600'
                                }`}
                              >
                                {pos.status} {pos.realizedPnlInr !== 0 ? `(${formatInr(pos.realizedPnlInr, 0)})` : ''}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              <span>Trail SL: {formatInr(pos.trailingStop)}</span>
                              <select
                                value={pos.trailingMethod}
                                onChange={(e) => {
                                  const m = e.target.value as SwingTrailingMethod;
                                  setPaperPositions((prev) =>
                                    prev.map((p) => (p.id === pos.id ? { ...p, trailingMethod: m } : p)),
                                  );
                                }}
                                className="h-6 px-1.5 rounded border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919]"
                              >
                                {TRAILING_METHODS.map((tm) => (
                                  <option key={tm.id} value={tm.id}>
                                    {tm.label}
                                  </option>
                                ))}
                              </select>
                              {pos.status !== 'CLOSED' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handlePartialBookT1(pos)}
                                    className="px-2 py-0.5 rounded bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                                  >
                                    Book 50% T1
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleClosePaperPosition(pos, 'MANUAL_EXIT')}
                                    className="px-2 py-0.5 rounded bg-rose-500/12 text-rose-700 dark:text-rose-300"
                                  >
                                    Close Trade
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="p-4 rounded-xl border border-[#E7E8EA] dark:border-white/[0.08] space-y-3">
                    <h4 className="text-sm font-medium">Exit Alerts & Trade Journal</h4>
                    {exitAlerts.map((al) => (
                      <div
                        key={al.dedupeKey}
                        className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/5 space-y-0.5"
                      >
                        <div className="font-medium flex justify-between">
                          <span>
                            {al.ticker} · {al.action.replace(/_/g, ' ')}
                          </span>
                          <span className="font-mono-tabular">Rec. Trail SL {formatInr(al.recommendedTrailingStop)}</span>
                        </div>
                        <p>{al.message}</p>
                        <p className="text-[10px] text-[#777B86]">{al.neverConvertRule}</p>
                      </div>
                    ))}
                    <div className="space-y-1.5 max-h-52 overflow-y-auto">
                      {journalEntries.length === 0 ? (
                        <p className="text-[#777B86]">Trade journal records paper entries, partial exits, and stop-loss disciplines automatically.</p>
                      ) : (
                        journalEntries.slice(0, 12).map((j) => (
                          <div key={j.id} className="p-2 rounded-lg bg-[#FAFAFB] dark:bg-[#191919]">
                            <div className="flex justify-between font-medium">
                              <span>
                                {j.symbol.replace(/\.(NS|BO)$/i, '')} · {j.action} ({j.shares} @ {formatInr(j.price)})
                              </span>
                              <span className="font-mono-tabular">{formatInr(j.pnlInr)}</span>
                            </div>
                            <div className="text-[10px] text-[#777B86]">{j.thesisNote}</div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 7: HISTORICAL WALK-FORWARD SWING BACKTESTER (2Y / 5Y / 10Y) */}
            {activeTab === 'backtester' && (
              <div className="space-y-5 text-xs">
                <div className="flex flex-wrap items-end gap-3 p-4 rounded-xl border border-[#E7E8EA] dark:border-white/[0.08]">
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#777B86]">Strategy</span>
                    <select
                      value={btStrategy}
                      onChange={(e) => setBtStrategy(e.target.value as SwingBacktestRequest['strategy'])}
                      className="h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919]"
                    >
                      <option value="COMBINED_SCORE">Combined Swing Score (&ge;70)</option>
                      {ALL_STRATEGY_IDS.map((sid) => (
                        <option key={sid} value={sid}>
                          {SWING_STRATEGY_LABELS[sid]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#777B86]">Window</span>
                    <select
                      value={btRange}
                      onChange={(e) => setBtRange(e.target.value as SwingBacktestRequest['range'])}
                      className="h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919]"
                    >
                      <option value="2y">2 Years</option>
                      <option value="5y">5 Years</option>
                      <option value="10y">10 Years</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#777B86]">Trailing Method</span>
                    <select
                      value={btTrailing}
                      onChange={(e) => setBtTrailing(e.target.value as SwingTrailingMethod)}
                      className="h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919]"
                    >
                      {TRAILING_METHODS.map((tm) => (
                        <option key={tm.id} value={tm.id}>
                          {tm.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#777B86]">SL ATR Mult</span>
                    <input
                      type="number"
                      step="0.1"
                      value={btAtrMult}
                      onChange={(e) => setBtAtrMult(Math.max(0.8, Number(e.target.value)))}
                      className="w-20 h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919] font-mono-tabular"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#777B86]">Target R</span>
                    <input
                      type="number"
                      step="0.2"
                      value={btTargetR}
                      onChange={(e) => setBtTargetR(Math.max(1.2, Number(e.target.value)))}
                      className="w-20 h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919] font-mono-tabular"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#777B86]">Max Hold Days</span>
                    <input
                      type="number"
                      value={btMaxDays}
                      onChange={(e) => setBtMaxDays(Math.max(3, Number(e.target.value)))}
                      className="w-20 h-8 px-2 rounded-lg border border-[#E7E8EA] dark:border-white/[0.1] bg-white dark:bg-[#191919] font-mono-tabular"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={handleRunBacktest}
                    disabled={btLoading}
                    className="steep-pill-primary h-8 px-4 text-xs font-medium disabled:opacity-60"
                  >
                    <Flame className="w-3.5 h-3.5" />
                    <span>{btLoading ? 'Simulating Walk-Forward...' : 'Run Backtest'}</span>
                  </button>
                </div>

                {btError && (
                  <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300">
                    {btError}
                  </div>
                )}

                {btResult && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
                      <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                        <div className="text-[11px] text-[#777B86]">Net Return / CAGR</div>
                        <div className="font-mono-tabular text-sm font-semibold">
                          {btResult.netReturnPct}% · {btResult.cagrPct}% CAGR
                        </div>
                        <div className="text-[10px] text-[#777B86]">Nifty {btResult.benchmarkCagrPct}% CAGR</div>
                      </div>
                      <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                        <div className="text-[11px] text-[#777B86]">Win Rate / PF</div>
                        <div className="font-mono-tabular text-sm font-semibold">
                          {btResult.winRatePct}% · PF {btResult.profitFactor}
                        </div>
                        <div className="text-[10px] text-[#777B86]">{btResult.totalTrades} trades</div>
                      </div>
                      <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                        <div className="text-[11px] text-[#777B86]">IS vs OOS CAGR</div>
                        <div className="font-mono-tabular text-sm font-medium">
                          {btResult.inSampleCagrPct}% vs {btResult.outOfSampleCagrPct}%
                        </div>
                        <div className="text-[10px] text-[#777B86]">
                          OOS WR {btResult.outOfSampleWinRatePct}% · PF {btResult.outOfSampleProfitFactor}
                        </div>
                      </div>
                      <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                        <div className="text-[11px] text-[#777B86]">Max DD / Ulcer</div>
                        <div className="font-mono-tabular text-sm text-rose-600 dark:text-rose-400">
                          -{btResult.maxDrawdownPct}% / {btResult.ulcerIndex}
                        </div>
                      </div>
                      <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                        <div className="text-[11px] text-[#777B86]">Sharpe / Sortino / Calmar</div>
                        <div className="font-mono-tabular text-sm">
                          {btResult.sharpeRatio} / {btResult.sortinoRatio} / {btResult.calmarRatio}
                        </div>
                      </div>
                      <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                        <div className="text-[11px] text-[#777B86]">Avg MAE / MFE</div>
                        <div className="font-mono-tabular text-sm">
                          -{btResult.avgMaePct}% / +{btResult.avgMfePct}%
                        </div>
                        <div className="text-[10px] text-[#777B86]">Worst gap {btResult.worstOvernightGapPct}%</div>
                      </div>
                      <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919]">
                        <div className="text-[11px] text-[#777B86]">Total Delivery Costs</div>
                        <div className="font-mono-tabular text-sm">{formatInr(btResult.totalCostsPaidInr, 0)}</div>
                        <div className="text-[10px] text-[#777B86]">Util {btResult.capitalUtilizationPct}%</div>
                      </div>
                    </div>

                    {/* Inline SVG Equity Curve vs Benchmark */}
                    {btResult.equityCurve.length > 1 && (() => {
                      const pts = btResult.equityCurve;
                      const vals = pts.flatMap((p) => [p.equity, p.benchmark]);
                      const minV = Math.min(...vals);
                      const maxV = Math.max(...vals);
                      const span = Math.max(1, maxV - minV);
                      const toPoints = (getter: (p: typeof pts[number]) => number) =>
                        pts
                          .map((p, i) => {
                            const x = (i / (pts.length - 1)) * 780 + 10;
                            const y = 170 - ((getter(p) - minV) / span) * 150;
                            return `${x.toFixed(1)},${y.toFixed(1)}`;
                          })
                          .join(' ');
                      return (
                        <div className="p-4 rounded-xl border border-[#E7E8EA] dark:border-white/[0.08]">
                          <div className="flex items-center justify-between mb-2">
                            <span className="font-medium">
                              Walk-Forward Equity Curve vs Nifty Benchmark ({btResult.inSampleRange} | OOS {btResult.outOfSampleRange})
                            </span>
                            <span className="text-[11px] text-[#777B86]">
                              Green: Swing Strategy · Gray: Nifty Buy-and-Hold
                            </span>
                          </div>
                          <svg viewBox="0 0 800 185" className="w-full h-44">
                            <polyline
                              fill="none"
                              stroke="#777B86"
                              strokeWidth="1.5"
                              strokeDasharray="4 3"
                              points={toPoints((p) => p.benchmark)}
                            />
                            <polyline
                              fill="none"
                              stroke="#10b981"
                              strokeWidth="2.2"
                              points={toPoints((p) => p.equity)}
                            />
                          </svg>
                        </div>
                      );
                    })()}

                    <div className="p-3 rounded-xl bg-[#FAFAFB] dark:bg-[#191919] text-[#777B86] space-y-1">
                      <div className="font-medium text-[#17191C] dark:text-[#E7E7E7]">
                        Methodology & Bias Safeguards
                      </div>
                      {btResult.biasWarnings.map((w, i) => (
                        <div key={i}>• {w}</div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Explicit Scope & Integrity Footer */}
      <div className="text-[11px] text-[#777B86] dark:text-[#898989] px-1">
        Swing signals reflect uncalibrated deterministic factor scores on verified NSE/BSE market feeds, enforce
        T+1 execution discipline, exclude unavailable institutional fields rather than fabricating them, and disable
        overnight cash-equity naked shorting.
      </div>
    </div>
  );
};
