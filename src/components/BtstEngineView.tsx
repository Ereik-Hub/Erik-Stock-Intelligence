import {
  Activity,
  AlertTriangle,
  BarChart2,
  BookmarkPlus,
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
  DEFAULT_BTST_SCREENER_CONFIG,
  DEFAULT_BTST_WEIGHTS,
  type BtstBacktestResult,
  type BtstExitMonitorItem,
  type BtstExitPositionInput,
  type BtstGapStressResult,
  type BtstMarketSentimentResponse,
  type BtstScanResponse,
  type BtstScanRow,
  type BtstScoreWeights,
  type BtstScreenerConfig,
  type BtstSetupAnalysis,
} from '../shared/btstTypes.ts';
import { ComprehensiveChart, type ChartTradeLevelLine } from './ComprehensiveChart.tsx';
import { MarketDepthPanel } from './AngelOnePanels.tsx';
import { downloadCsvTable, downloadExcelTable, triggerPrintExport } from './exportUtils.ts';

const BTST_CFG_STORAGE_KEY = 'erik.btst.screener.config.v1';
const BTST_WGT_STORAGE_KEY = 'erik.btst.weights.v1';
const BTST_ALERTS_STORAGE_KEY = 'erik.btst.exit.alerts.v1';
const BTST_PAPER_STORAGE_KEY = 'erik.btst.paper.positions.v1';

interface BtstAiExplanation {
  whySelectedToday: string;
  keyBreakoutLevels: string;
  volumeAndInstitutionalStrength: string;
  optimalEntryTimingAndPrice: string;
  targetAchievementConditions: string;
  keyOvernightRisks: string;
  exactInvalidationConditions: string;
  nextMorningTradePlan: string;
  generatedAtIst: string;
}

type BtstTabId =
  | 'overview'
  | 'chart_patterns'
  | 'indicators_volume'
  | 'ai_explain'
  | 'gap_risk_exit'
  | 'backtester';

function loadStoredJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as Partial<T>) };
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

export const BtstEngineView: React.FC<{
  activeSymbol: string;
  isAuthenticated: boolean;
  onSignIn: () => void;
  onSelectSymbol: (symbol: string) => void;
  onOpenChart: (symbol: string) => void;
  onOpenAngelGuide: () => void;
  onAddToPortfolio: (setup: BtstSetupAnalysis) => Promise<void> | void;
  onSaveThesisReport: (setup: BtstSetupAnalysis) => Promise<void> | void;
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
  const [config, setConfig] = useState<BtstScreenerConfig>(() =>
    loadStoredJson(BTST_CFG_STORAGE_KEY, DEFAULT_BTST_SCREENER_CONFIG),
  );
  const [weights, setWeights] = useState<BtstScoreWeights>(() =>
    loadStoredJson(BTST_WGT_STORAGE_KEY, DEFAULT_BTST_WEIGHTS),
  );
  const [showFilters, setShowFilters] = useState(false);
  const [showRejected, setShowRejected] = useState(false);
  const [simulateStale, setSimulateStale] = useState(false);

  const [sentiment, setSentiment] = useState<BtstMarketSentimentResponse | null>(null);
  const [scanResult, setScanResult] = useState<BtstScanResponse | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const [selectedSetup, setSelectedSetup] = useState<BtstSetupAnalysis | null>(null);
  const [analyzingStock, setAnalyzingStock] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<BtstTabId>('overview');

  // AI Explainability state
  const [aiExplain, setAiExplain] = useState<BtstAiExplanation | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Gap-Stress Risk Calculator state
  const [capitalInr, setCapitalInr] = useState(500_000);
  const [riskPct, setRiskPct] = useState(1.0);
  const [gapStressPct, setGapStressPct] = useState(3.5);
  const [existingBtstAllocInr, setExistingBtstAllocInr] = useState(0);
  const [riskResult, setRiskResult] = useState<BtstGapStressResult | null>(null);

  // T+1 BTST Exit Monitor & Dedupe Alert Log
  const [paperPositions, setPaperPositions] = useState<BtstExitPositionInput[]>(() =>
    loadStoredArray<BtstExitPositionInput>(BTST_PAPER_STORAGE_KEY),
  );
  const [exitSignals, setExitSignals] = useState<BtstExitMonitorItem[]>([]);
  const [alertHistory, setAlertHistory] = useState<
    Array<{ dedupeKey: string; message: string; istTime: string }>
  >(() => loadStoredArray(BTST_ALERTS_STORAGE_KEY));

  // Backtester state
  const [btRange, setBtRange] = useState<'2y' | '3y' | '5y'>('2y');
  const [btResult, setBtResult] = useState<BtstBacktestResult | null>(null);
  const [btLoading, setBtLoading] = useState(false);
  const [btError, setBtError] = useState<string | null>(null);
  const [actionToast, setActionToast] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(BTST_CFG_STORAGE_KEY, JSON.stringify(config));
    } catch {
      // ignore storage quota errors
    }
  }, [config]);

  useEffect(() => {
    try {
      localStorage.setItem(BTST_WGT_STORAGE_KEY, JSON.stringify(weights));
    } catch {
      // ignore
    }
  }, [weights]);

  useEffect(() => {
    try {
      localStorage.setItem(BTST_PAPER_STORAGE_KEY, JSON.stringify(paperPositions));
    } catch {
      // ignore
    }
  }, [paperPositions]);

  const loadSentiment = useCallback(async () => {
    try {
      const res = await fetch('/api/btst/sentiment');
      if (res.ok) {
        setSentiment(await parseJsonResponse<BtstMarketSentimentResponse>(res));
      }
    } catch {
      // non-fatal
    }
  }, []);

  const runScan = useCallback(
    async (offset = 0) => {
      setScanning(true);
      setScanError(null);
      try {
        const res = await fetch('/api/btst/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ config, weights, limit: 20, offset }),
        });
        const data = await parseJsonResponse<BtstScanResponse & { error?: string }>(res);
        if (!res.ok) throw new Error(data.error || 'BTST scan failed.');
        setScanResult(data);
        if (data.items.length > 0 && !selectedSetup) {
          onSelectSymbol(data.items[0].symbol);
        }
      } catch (err) {
        setScanError(err instanceof Error ? err.message : 'BTST universe scan failed.');
      } finally {
        setScanning(false);
      }
    },
    [config, weights, onSelectSymbol, selectedSetup],
  );

  const analyzeSymbol = useCallback(
    async (sym: string) => {
      setAnalyzingStock(true);
      setAnalyzeError(null);
      setAiExplain(null);
      setAiError(null);
      try {
        const res = await fetch('/api/btst/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbol: sym,
            config,
            weights,
            simulateStale,
            includeAllTimeframes: true,
          }),
        });
        const data = await parseJsonResponse<BtstSetupAnalysis & { error?: string }>(res);
        if (!res.ok) throw new Error(data.error || 'BTST analysis failed.');
        setSelectedSetup(data);
      } catch (err) {
        setAnalyzeError(err instanceof Error ? err.message : 'BTST analysis failed.');
      } finally {
        setAnalyzingStock(false);
      }
    },
    [config, weights, simulateStale],
  );

  // Initial load + live symbol tracking
  useEffect(() => {
    void loadSentiment();
    void runScan(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (activeSymbol) {
      void analyzeSymbol(activeSymbol);
    }
  }, [activeSymbol, simulateStale, analyzeSymbol]);

  // Gap-Stress Sizer sync when setup or sliders change
  useEffect(() => {
    if (!selectedSetup) return;
    let cancelled = false;
    const calc = async () => {
      try {
        const res = await fetch('/api/btst/risk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            accountCapitalInr: capitalInr,
            riskPerTradePct: riskPct,
            entryPrice: selectedSetup.entryRange.ideal,
            stopLossPrice: selectedSetup.stopLoss,
            targetPrice: selectedSetup.target1,
            atr14: selectedSetup.technicals.atr14,
            overnightGapStressPct: gapStressPct,
            existingBtstAllocationInr: existingBtstAllocInr,
            maxSingleStockPct: 15,
            maxTotalBtstAllocationPct: 40,
            slippagePct: 0.1,
            dpChargeInr: 15.93,
          }),
        });
        if (res.ok && !cancelled) {
          setRiskResult(await parseJsonResponse<BtstGapStressResult>(res));
        }
      } catch {
        // ignore
      }
    };
    void calc();
    return () => {
      cancelled = true;
    };
  }, [selectedSetup, capitalInr, riskPct, gapStressPct, existingBtstAllocInr]);

  // T+1 Exit Monitor evaluation
  const runExitMonitor = useCallback(async () => {
    if (paperPositions.length === 0) {
      setExitSignals([]);
      return;
    }
    try {
      const updated = paperPositions.map((p) =>
        selectedSetup && p.symbol === selectedSetup.symbol
          ? {
              ...p,
              cmp: selectedSetup.cmp,
              vwap: selectedSetup.technicals.vwap,
            }
          : p,
      );
      const res = await fetch('/api/btst/exit-monitor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ positions: updated }),
      });
      if (!res.ok) return;
      const data = await parseJsonResponse<{ items: BtstExitMonitorItem[] }>(res);
      setExitSignals(data.items);
      const newAlerts = data.items
        .filter((i) => i.action !== 'HOLD_FOR_TARGET2')
        .filter((i) => !alertHistory.some((a) => a.dedupeKey === i.dedupeKey))
        .map((i) => ({
          dedupeKey: i.dedupeKey,
          message: `${i.ticker} [${i.action}]: ${i.message}`,
          istTime: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }),
        }));
      if (newAlerts.length > 0) {
        const merged = [...newAlerts, ...alertHistory].slice(0, 40);
        setAlertHistory(merged);
        try {
          localStorage.setItem(BTST_ALERTS_STORAGE_KEY, JSON.stringify(merged));
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }, [paperPositions, selectedSetup, alertHistory]);

  useEffect(() => {
    void runExitMonitor();
  }, [paperPositions, runExitMonitor]);

  const handleRunAiExplain = async () => {
    if (!selectedSetup) return;
    if (!isAuthenticated) {
      onSignIn();
      return;
    }
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await authFetch('/api/btst/ai-explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: selectedSetup.symbol, config, weights }),
      });
      const data = await parseJsonResponse<{ explanation?: BtstAiExplanation; error?: string }>(res);
      if (!res.ok || !data.explanation) throw new Error(data.error || 'AI explanation failed.');
      setAiExplain(data.explanation);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI explanation failed.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleRunBacktest = async () => {
    if (!selectedSetup) return;
    setBtLoading(true);
    setBtError(null);
    try {
      const res = await fetch('/api/btst/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: selectedSetup.symbol,
          range: btRange,
          initialCapital: capitalInr,
          riskPerTradePct: riskPct,
          minScoreThreshold: config.minScore,
          minClpPct: config.minClpPct,
          minRvol: config.minRvol,
          slippageBps: 10,
        }),
      });
      const data = await parseJsonResponse<BtstBacktestResult & { error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'BTST backtest failed.');
      setBtResult(data);
    } catch (err) {
      setBtError(err instanceof Error ? err.message : 'BTST backtest failed.');
    } finally {
      setBtLoading(false);
    }
  };

  const handleExport = (kind: 'csv' | 'excel' | 'pdf') => {
    const rows = (scanResult?.items ?? []).map((r) => [
      r.rank ?? '—',
      `${r.ticker} (${r.exchange})`,
      r.cmp,
      `₹${r.entryRange.low}–₹${r.entryRange.high}`,
      r.target1,
      r.target2,
      r.stopLoss,
      `${r.expectedNetReturnPct}%`,
      `1:${r.rewardToRisk}`,
      `${r.technicals.rvol ?? '—'}x`,
      r.technicals.rsi14 ?? '—',
      `${r.btstScore}/100`,
      r.riskLevel,
      r.signal,
    ]);
    const headers = [
      'Rank',
      'Stock',
      'CMP',
      'Entry',
      'Target 1',
      'Target 2',
      'SL',
      'Expected Return',
      'R:R',
      'RVOL',
      'RSI',
      'Score',
      'Risk',
      'Signal',
    ];
    if (kind === 'csv') downloadCsvTable('btst-recommendations.csv', headers, rows);
    else if (kind === 'excel')
      downloadExcelTable('btst-recommendations.xls', 'BTST Recommendations', headers, rows);
    else triggerPrintExport();
  };

  const chartLevelLines = useMemo<ChartTradeLevelLine[]>(() => {
    if (!selectedSetup) return [];
    const lines: ChartTradeLevelLine[] = [
      { label: 'BTST Entry', price: selectedSetup.entryRange.ideal, color: '#2563EB', lineStyle: 'solid' },
      { label: 'BTST SL', price: selectedSetup.stopLoss, color: '#DC2626', lineStyle: 'dashed' },
      { label: 'Target 1', price: selectedSetup.target1, color: '#16A34A', lineStyle: 'dashed' },
      { label: 'Target 2', price: selectedSetup.target2, color: '#059669', lineStyle: 'dotted' },
      { label: 'Target 3', price: selectedSetup.target3, color: '#047857', lineStyle: 'dotted' },
    ];
    selectedSetup.chartPatterns.slice(0, 2).forEach((pat) => {
      if (pat.breakoutPrice > 0) {
        lines.push({ label: `${pat.name} BO`, price: pat.breakoutPrice, color: '#D97706', lineStyle: 'dotted' });
      }
    });
    return lines;
  }, [selectedSetup]);

  const logPaperBtst = async (setup: BtstSetupAnalysis) => {
    const qty = Math.max(1, riskResult?.recommendedShares || 10);
    const nextItem: BtstExitPositionInput = {
      id: `${setup.symbol}-${Date.now()}`,
      symbol: setup.symbol,
      ticker: setup.ticker,
      entryPrice: setup.entryRange.ideal,
      cmp: setup.cmp,
      stopLoss: setup.stopLoss,
      target1: setup.target1,
      target2: setup.target2,
      target3: setup.target3,
      quantity: qty,
      vwap: setup.technicals.vwap,
    };
    setPaperPositions((prev) => [nextItem, ...prev.slice(0, 14)]);
    await onAddToPortfolio(setup);
    setActionToast(`Added ${setup.ticker} (${qty} sh) to BTST Paper & T+1 Exit Monitor.`);
    setTimeout(() => setActionToast(null), 4000);
  };

  return (
    <div className="space-y-6">
      {/* Editorial Title & Quick Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-normal tracking-[-0.015em] text-[#17191C] dark:text-[#E7E7E7]">
            BTST Stock Analysis &amp; Overnight Continuation Engine
          </h1>
          <p className="text-xs text-[#777B86] dark:text-[#898989] mt-1">
            Nifty 500 &amp; F&amp;O scanner · 18 OHLCV indicators · 17 chart + 10 candlestick patterns · CLP &amp; overnight gap-stress risk
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-2 text-xs text-[#777B86] dark:text-[#A0A0A0] cursor-pointer px-3 py-1.5 rounded-full border border-[#E7E8EA] dark:border-white/[0.08]">
            <input
              type="checkbox"
              checked={simulateStale}
              onChange={(e) => setSimulateStale(e.target.checked)}
              className="rounded"
            />
            <span>Test Stale Gate</span>
          </label>
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className="steep-pill-ghost px-3.5 py-2 text-xs"
          >
            <Filter className="w-3.5 h-3.5" />
            <span>{showFilters ? 'Hide Rules & Weights' : 'Configure Screener & Weights'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void loadSentiment();
              void runScan(0);
            }}
            disabled={scanning}
            className="steep-pill-primary px-4 py-2 text-xs font-medium disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
            <span>{scanning ? 'Scanning NSE/BSE...' : 'Run Live BTST Scan'}</span>
          </button>
        </div>
      </div>

      {actionToast && (
        <div className="p-3.5 rounded-[16px] border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-950/20 text-xs text-emerald-700 dark:text-emerald-400">
          {actionToast}
        </div>
      )}

      {/* Market Sentiment, Global Cues, Providers & IST Schedule Strip */}
      {sentiment && (
        <div className="steep-panel p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <span
                className={`px-3 py-1 rounded-full text-[11px] font-medium ${
                  sentiment.regime === 'RISK_ON'
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
                    : sentiment.regime === 'RISK_OFF'
                      ? 'bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-300'
                      : 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                }`}
              >
                Regime: {sentiment.regime.replace('_', ' ')}
              </span>
              <span className="text-xs text-[#777B86] dark:text-[#A0A0A0]">{sentiment.guidance}</span>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono-tabular text-[#777B86] dark:text-[#898989]">
              <Clock className="w-3.5 h-3.5" />
              <span>{sentiment.schedule.istNow}</span>
              <span className="px-2 py-0.5 rounded-full bg-[#17191C]/5 dark:bg-white/[0.06]">
                {sentiment.schedule.slots.find((s) => s.active)?.label ?? sentiment.schedule.marketStatus}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div className="steep-surface p-3">
              <div className="text-[11px] text-[#777B86] dark:text-[#898989]">India VIX</div>
              <div className="font-mono-tabular font-medium mt-1">
                {sentiment.indiaVix.value ?? '—'} · {sentiment.indiaVix.regime}
              </div>
            </div>
            <div className="steep-surface p-3">
              <div className="text-[11px] text-[#777B86] dark:text-[#898989]">Nifty 50</div>
              <div className="font-mono-tabular font-medium mt-1">
                {sentiment.nifty50.price ?? '—'}{' '}
                <span className={(sentiment.nifty50.changePct ?? 0) >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
                  ({sentiment.nifty50.changePct ?? '—'}%)
                </span>
              </div>
            </div>
            <div className="steep-surface p-3">
              <div className="text-[11px] text-[#777B86] dark:text-[#898989]">Nifty Bank</div>
              <div className="font-mono-tabular font-medium mt-1">
                {sentiment.niftyBank.price ?? '—'} ({sentiment.niftyBank.changePct ?? '—'}%)
              </div>
            </div>
            <div className="steep-surface p-3">
              <div className="text-[11px] text-[#777B86] dark:text-[#898989]">Nifty 500</div>
              <div className="font-mono-tabular font-medium mt-1">
                {sentiment.nifty500.price ?? '—'} ({sentiment.nifty500.changePct ?? '—'}%)
              </div>
            </div>
            <div className="steep-surface p-3">
              <div className="text-[11px] text-[#777B86] dark:text-[#898989]">Sensex</div>
              <div className="font-mono-tabular font-medium mt-1">
                {sentiment.sensex.price ?? '—'} ({sentiment.sensex.changePct ?? '—'}%)
              </div>
            </div>
            <div className="steep-surface p-3">
              <div className="text-[11px] text-[#777B86] dark:text-[#898989]">FII / DII Cash</div>
              <div className="font-mono-tabular font-medium mt-1 truncate">
                {sentiment.fiiDii
                  ? `FII ${sentiment.fiiDii.fiiNetCashCr ?? '—'} · DII ${sentiment.fiiDii.diiNetCashCr ?? '—'}`
                  : 'Provisional unavailable'}
              </div>
            </div>
          </div>

          {/* Global Cues + IST 8-Slot Schedule + Providers */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E7E8EA] dark:border-white/[0.06] text-[11px]">
            <div className="flex flex-wrap gap-2">
              {sentiment.globalCues.map((g) => (
                <span key={g.symbol} className="px-2.5 py-1 rounded-full bg-[#17191C]/[0.04] dark:bg-white/[0.05] font-mono-tabular">
                  {g.name}: {g.price ?? '—'} ({g.changePct !== null ? `${g.changePct >= 0 ? '+' : ''}${g.changePct}%` : '—'})
                </span>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              {sentiment.providers.map((p) => (
                <span
                  key={p.name}
                  title={p.detail}
                  className={`px-2.5 py-1 rounded-full ${
                    p.status === 'CONNECTED'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : p.status === 'READY'
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'bg-[#17191C]/5 text-[#777B86] dark:bg-white/[0.06] dark:text-[#9A9A9A]'
                  }`}
                >
                  {p.name}: {p.status}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Configurable Primary Screener & Category Weights */}
      {showFilters && (
        <div className="steep-panel p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm font-medium text-[#17191C] dark:text-[#E7E7E7]">
              BTST Primary Screener Filters (Default Institutional Gates)
            </div>
            <button
              type="button"
              onClick={() => {
                setConfig(DEFAULT_BTST_SCREENER_CONFIG);
                setWeights(DEFAULT_BTST_WEIGHTS);
              }}
              className="steep-pill-ghost px-3 py-1 text-xs"
            >
              Reset Defaults
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-[#777B86] dark:text-[#898989]">Universe</span>
              <select
                value={config.universeMode}
                onChange={(e) => setConfig({ ...config, universeMode: e.target.value as BtstScreenerConfig['universeMode'] })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08]"
              >
                <option value="NIFTY_500_FNO">Nifty 500 &amp; F&amp;O</option>
                <option value="NSE_ALL">NSE All</option>
                <option value="BSE_ALL">BSE All</option>
                <option value="ALL">NSE + BSE All</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86] dark:text-[#898989]">Min Price (₹)</span>
              <input
                type="number"
                value={config.minPrice}
                onChange={(e) => setConfig({ ...config, minPrice: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86] dark:text-[#898989]">Min MCap (₹ Cr)</span>
              <input
                type="number"
                value={config.minMarketCapCr}
                onChange={(e) => setConfig({ ...config, minMarketCapCr: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86] dark:text-[#898989]">Min ADTV (₹ Cr)</span>
              <input
                type="number"
                value={config.minAvgDailyTradedValueCr}
                onChange={(e) => setConfig({ ...config, minAvgDailyTradedValueCr: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86] dark:text-[#898989]">Min RVOL (x)</span>
              <input
                type="number"
                step="0.1"
                value={config.minRvol}
                onChange={(e) => setConfig({ ...config, minRvol: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86] dark:text-[#898989]">Min CLP (%)</span>
              <input
                type="number"
                value={config.minClpPct}
                onChange={(e) => setConfig({ ...config, minClpPct: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86] dark:text-[#898989]">Move Min/Max (%)</span>
              <div className="flex gap-1">
                <input
                  type="number"
                  step="0.1"
                  value={config.minDailyMovePct}
                  onChange={(e) => setConfig({ ...config, minDailyMovePct: Number(e.target.value) })}
                  className="w-1/2 px-2 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular"
                />
                <input
                  type="number"
                  step="0.1"
                  value={config.maxDailyMovePct}
                  onChange={(e) => setConfig({ ...config, maxDailyMovePct: Number(e.target.value) })}
                  className="w-1/2 px-2 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular"
                />
              </div>
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86] dark:text-[#898989]">ATR Min/Max (%)</span>
              <div className="flex gap-1">
                <input
                  type="number"
                  step="0.1"
                  value={config.minAtrPct}
                  onChange={(e) => setConfig({ ...config, minAtrPct: Number(e.target.value) })}
                  className="w-1/2 px-2 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular"
                />
                <input
                  type="number"
                  step="0.1"
                  value={config.maxAtrPct}
                  onChange={(e) => setConfig({ ...config, maxAtrPct: Number(e.target.value) })}
                  className="w-1/2 px-2 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular"
                />
              </div>
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86] dark:text-[#898989]">Max Spread (%)</span>
              <input
                type="number"
                step="0.01"
                value={config.maxSpreadPct}
                onChange={(e) => setConfig({ ...config, maxSpreadPct: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86] dark:text-[#898989]">Min R:R (1:X)</span>
              <input
                type="number"
                step="0.1"
                value={config.minRewardToRisk}
                onChange={(e) => setConfig({ ...config, minRewardToRisk: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86] dark:text-[#898989]">Min BTST Score</span>
              <input
                type="number"
                value={config.minScore}
                onChange={(e) => setConfig({ ...config, minScore: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86] dark:text-[#898989]">Search Filter</span>
              <input
                type="text"
                placeholder="Ticker / Company..."
                value={config.query}
                onChange={(e) => setConfig({ ...config, query: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08]"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs pt-2 border-t border-[#E7E8EA] dark:border-white/[0.06]">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={config.requireBrokerEligibility}
                onChange={(e) => setConfig({ ...config, requireBrokerEligibility: e.target.checked })}
              />
              <span>Mandatory Broker BTST Eligibility</span>
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={config.excludeSurveillanceOrCircuit}
                onChange={(e) => setConfig({ ...config, excludeSurveillanceOrCircuit: e.target.checked })}
              />
              <span>Exclude Circuit / Surveillance / Penny Stocks</span>
            </label>
            <button type="button" onClick={() => void runScan(0)} className="steep-pill-primary px-4 py-1.5 text-xs ml-auto">
              Apply &amp; Re-Scan
            </button>
          </div>
        </div>
      )}

      {/* Top 5 Qualified BTST Cards */}
      {scanResult && scanResult.items.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {scanResult.items.slice(0, 5).map((row) => (
            <button
              key={row.symbol}
              type="button"
              onClick={() => onSelectSymbol(row.symbol)}
              className={`steep-surface p-4 text-left transition-all ${
                selectedSetup?.symbol === row.symbol
                  ? 'ring-1 ring-[#17191C] dark:ring-white/40'
                  : 'hover:border-[#17191C]/30 dark:hover:border-white/20'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-tabular text-[11px] text-[#777B86] dark:text-[#898989]">#{row.rank} · {row.exchange}</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                  {row.btstScore}/100
                </span>
              </div>
              <div className="font-display text-lg mt-1 text-[#17191C] dark:text-[#E7E7E7]">{row.ticker}</div>
              <div className="text-[11px] text-[#777B86] dark:text-[#898989] truncate">{row.sector}</div>
              <div className="mt-2 flex items-baseline justify-between font-mono-tabular text-xs">
                <span>₹{row.cmp}</span>
                <span className="text-emerald-600 dark:text-emerald-400">+{row.expectedNetReturnPct}% net</span>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Primary Recommendation Output Table */}
      <div className="steep-panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl text-[#17191C] dark:text-[#E7E7E7]">
              BTST Ranked Trade Recommendations
            </h2>
            <p className="text-[11px] text-[#777B86] dark:text-[#898989] mt-0.5">
              {scanResult
                ? `Scanned ${scanResult.scannedCount} equities · ${scanResult.qualifiedCount} qualified · ${Math.max(0, scanResult.scannedCount - scanResult.qualifiedCount)} filtered · Updated ${scanResult.evaluatedAtIst}`
                : 'Loading live market scanner...'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => handleExport('csv')} className="steep-pill-ghost px-3 py-1.5 text-[11px]">
              <Download className="w-3 h-3" /> CSV
            </button>
            <button type="button" onClick={() => handleExport('excel')} className="steep-pill-ghost px-3 py-1.5 text-[11px]">
              <Download className="w-3 h-3" /> Excel
            </button>
            <button type="button" onClick={() => handleExport('pdf')} className="steep-pill-ghost px-3 py-1.5 text-[11px]">
              <Download className="w-3 h-3" /> PDF
            </button>
            {scanResult && scanResult.nextOffset !== null && (
              <button
                type="button"
                onClick={() => void runScan(scanResult.nextOffset ?? 0)}
                disabled={scanning}
                className="steep-pill-ghost px-3 py-1.5 text-[11px]"
              >
                Next Batch →
              </button>
            )}
          </div>
        </div>

        {scanError && (
          <div className="p-3.5 rounded-[14px] border border-red-200 dark:border-red-500/30 text-xs text-red-700 dark:text-red-400">
            {scanError}
          </div>
        )}

        {scanResult && scanResult.items.length === 0 ? (
          <div className="p-8 text-center steep-surface space-y-2">
            <div className="font-display text-lg text-[#17191C] dark:text-[#E7E7E7]">
              No qualified BTST setup found.
            </div>
            <p className="text-xs text-[#777B86] dark:text-[#898989]">
              Strict institutional gates (min score {config.minScore}/100, RVOL {config.minRvol}x, CLP {config.minClpPct}%, R:R 1:{config.minRewardToRisk}) excluded all scanned stocks in the current batch. Inspect the selected equity report below or review rejected audit reasons.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E7E8EA] dark:border-white/[0.08] text-[11px] text-[#777B86] dark:text-[#898989]">
                  <th className="py-2.5 pr-3">Rank</th>
                  <th className="py-2.5 pr-3">Stock</th>
                  <th className="py-2.5 pr-3 text-right">CMP</th>
                  <th className="py-2.5 pr-3 text-right">Entry</th>
                  <th className="py-2.5 pr-3 text-right">Target 1</th>
                  <th className="py-2.5 pr-3 text-right">Target 2</th>
                  <th className="py-2.5 pr-3 text-right">SL</th>
                  <th className="py-2.5 pr-3 text-right">Expected Return</th>
                  <th className="py-2.5 pr-3 text-right">R:R</th>
                  <th className="py-2.5 pr-3 text-right">RVOL</th>
                  <th className="py-2.5 pr-3 text-right">RSI</th>
                  <th className="py-2.5 pr-3 text-right">Score</th>
                  <th className="py-2.5 pr-3">Risk</th>
                  <th className="py-2.5">Signal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7E8EA] dark:divide-white/[0.05] font-mono-tabular">
                {(scanResult?.items ?? []).map((row: BtstScanRow) => (
                  <tr
                    key={row.symbol}
                    onClick={() => onSelectSymbol(row.symbol)}
                    className={`cursor-pointer transition-colors hover:bg-[#17191C]/[0.03] dark:hover:bg-white/[0.03] ${
                      selectedSetup?.symbol === row.symbol ? 'bg-[#17191C]/[0.05] dark:bg-white/[0.05]' : ''
                    }`}
                  >
                    <td className="py-2.5 pr-3">#{row.rank}</td>
                    <td className="py-2.5 pr-3 font-sans">
                      <div className="font-medium text-[#17191C] dark:text-[#E7E7E7]">{row.ticker}</div>
                      <div className="text-[10px] text-[#777B86] dark:text-[#898989] truncate max-w-[140px]">{row.companyName}</div>
                    </td>
                    <td className="py-2.5 pr-3 text-right">₹{row.cmp}</td>
                    <td className="py-2.5 pr-3 text-right">₹{row.entryRange.low}–₹{row.entryRange.high}</td>
                    <td className="py-2.5 pr-3 text-right text-emerald-600 dark:text-emerald-400">₹{row.target1}</td>
                    <td className="py-2.5 pr-3 text-right text-emerald-600 dark:text-emerald-400">₹{row.target2}</td>
                    <td className="py-2.5 pr-3 text-right text-red-600 dark:text-red-400">₹{row.stopLoss}</td>
                    <td className="py-2.5 pr-3 text-right text-emerald-600 dark:text-emerald-400">+{row.expectedNetReturnPct}%</td>
                    <td className="py-2.5 pr-3 text-right">1:{row.rewardToRisk}</td>
                    <td className="py-2.5 pr-3 text-right">{row.technicals.rvol ?? '—'}x</td>
                    <td className="py-2.5 pr-3 text-right">{row.technicals.rsi14 ?? '—'}</td>
                    <td className="py-2.5 pr-3 text-right font-semibold">{row.btstScore}</td>
                    <td className="py-2.5 pr-3 font-sans">{row.riskLevel}</td>
                    <td className="py-2.5 font-sans">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                        {row.signal}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Rejected / Excluded Audit Drawer */}
        {scanResult && scanResult.rejectedSummary.length > 0 && (
          <div className="pt-2 border-t border-[#E7E8EA] dark:border-white/[0.06]">
            <button
              type="button"
              onClick={() => setShowRejected((v) => !v)}
              className="text-xs text-[#777B86] dark:text-[#A0A0A0] hover:text-[#17191C] dark:hover:text-white"
            >
              {showRejected ? '▼ Hide' : '▶ View'} Excluded / Filtered Stocks Audit ({scanResult.rejectedSummary.length})
            </button>
            {showRejected && (
              <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                {scanResult.rejectedSummary.map((r) => (
                  <button
                    key={r.symbol}
                    type="button"
                    onClick={() => onSelectSymbol(r.symbol)}
                    className="steep-surface p-3 text-left hover:border-[#17191C]/30 dark:hover:border-white/20"
                  >
                    <div className="flex justify-between font-medium">
                      <span>{r.ticker}</span>
                      <span className="font-mono-tabular text-[#777B86]">Score {r.btstScore}/100</span>
                    </div>
                    <div className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                      {r.reasons[0] ?? 'Filtered by BTST gate'}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Selected Equity Deep Inspection Tabs */}
      {analyzeError && (
        <div className="p-4 rounded-[16px] border border-red-200 dark:border-red-500/30 text-xs text-red-700 dark:text-red-400">
          {analyzeError}
        </div>
      )}

      {analyzingStock && !selectedSetup && (
        <div className="steep-panel p-8 text-center text-xs text-[#777B86]">
          Evaluating 6-timeframe OHLCV, 18 technical indicators &amp; 17 chart patterns for {activeSymbol}...
        </div>
      )}

      {selectedSetup && (
        <div className="steep-panel p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#E7E8EA] dark:border-white/[0.06]">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="font-display text-2xl text-[#17191C] dark:text-[#E7E7E7]">
                  {selectedSetup.ticker} ({selectedSetup.exchange}) — {selectedSetup.companyName}
                </h2>
                <span
                  className={`px-3 py-1 rounded-full text-xs font-medium ${
                    selectedSetup.eligible
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-red-500/15 text-red-700 dark:text-red-300'
                  }`}
                >
                  {selectedSetup.signal} · {selectedSetup.btstScore}/100 ({selectedSetup.classification})
                </span>
              </div>
              <p className="text-[11px] font-mono-tabular text-[#777B86] dark:text-[#898989] mt-1">
                CMP ₹{selectedSetup.cmp} · CLP {selectedSetup.technicals.clpPct ?? '—'}% · Source: {selectedSetup.dataSource} · Updated {selectedSetup.lastUpdatedIst}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenChart(selectedSetup.symbol)}
                className="steep-pill-ghost px-3.5 py-2 text-xs"
              >
                <BarChart2 className="w-3.5 h-3.5" /> Full Chart
              </button>
              <button
                type="button"
                onClick={() => {
                  void onSaveThesisReport(selectedSetup);
                  setActionToast(`Saved ${selectedSetup.ticker} BTST thesis to Track Record.`);
                  setTimeout(() => setActionToast(null), 3500);
                }}
                className="steep-pill-ghost px-3.5 py-2 text-xs"
              >
                <BookmarkPlus className="w-3.5 h-3.5" /> Save Track Record
              </button>
              <button
                type="button"
                onClick={() => void logPaperBtst(selectedSetup)}
                className="steep-pill-primary px-4 py-2 text-xs font-medium"
              >
                <Target className="w-3.5 h-3.5" /> Paper BTST &amp; Monitor T+1
              </button>
            </div>
          </div>

          {/* Inspection Sub-Tabs */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['overview', 'Overview & 9-Category Score'],
                ['chart_patterns', 'Chart, 6-Timeframe & 27 Patterns'],
                ['indicators_volume', '18 Indicators, Depth & F&O/News'],
                ['ai_explain', 'AI Explainability (8 Q&As)'],
                ['gap_risk_exit', 'Gap-Stress Sizer & T+1 Exit Monitor'],
                ['backtester', 'Historical BTST Backtest (2y–5y)'],
              ] as Array<[BtstTabId, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`px-3.5 py-1.5 rounded-full text-xs transition-colors ${
                  activeTab === id
                    ? 'bg-[#17191C] text-white dark:bg-white dark:text-black font-medium'
                    : 'text-[#777B86] dark:text-[#A0A0A0] hover:bg-[#17191C]/[0.05] dark:hover:bg-white/[0.06]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {activeTab === 'overview' && (
            <div className="space-y-5">
              {/* Required Evidence Fields Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs font-mono-tabular">
                <div className="steep-surface p-3">
                  <div className="font-sans text-[11px] text-[#777B86]">Buy Entry Range</div>
                  <div className="font-semibold mt-1">₹{selectedSetup.entryRange.low}–₹{selectedSetup.entryRange.high}</div>
                </div>
                <div className="steep-surface p-3">
                  <div className="font-sans text-[11px] text-[#777B86]">Target 1</div>
                  <div className="font-semibold text-emerald-600 dark:text-emerald-400 mt-1">₹{selectedSetup.target1}</div>
                </div>
                <div className="steep-surface p-3">
                  <div className="font-sans text-[11px] text-[#777B86]">Target 2</div>
                  <div className="font-semibold text-emerald-600 dark:text-emerald-400 mt-1">₹{selectedSetup.target2}</div>
                </div>
                <div className="steep-surface p-3">
                  <div className="font-sans text-[11px] text-[#777B86]">Target 3</div>
                  <div className="font-semibold text-emerald-600 dark:text-emerald-400 mt-1">₹{selectedSetup.target3}</div>
                </div>
                <div className="steep-surface p-3">
                  <div className="font-sans text-[11px] text-[#777B86]">Stop-Loss / Inval.</div>
                  <div className="font-semibold text-red-600 dark:text-red-400 mt-1">₹{selectedSetup.stopLoss}</div>
                </div>
                <div className="steep-surface p-3">
                  <div className="font-sans text-[11px] text-[#777B86]">Expected Net Return</div>
                  <div className="font-semibold text-emerald-600 dark:text-emerald-400 mt-1">
                    +{selectedSetup.expectedNetReturnPct}% (Gross {selectedSetup.expectedGrossReturnPct}%)
                  </div>
                </div>
                <div className="steep-surface p-3">
                  <div className="font-sans text-[11px] text-[#777B86]">Risk : Reward</div>
                  <div className="font-semibold mt-1">1:{selectedSetup.rewardToRisk}</div>
                </div>
              </div>

              {selectedSetup.exclusionReasons.length > 0 && (
                <div className="p-4 rounded-[14px] border border-red-200 dark:border-red-500/30 bg-red-50/50 dark:bg-red-950/20 text-xs space-y-1">
                  <div className="font-medium text-red-700 dark:text-red-300 flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4" /> Exclusion / Hard Risk Gates Triggered
                  </div>
                  <ul className="list-disc pl-5 text-red-700 dark:text-red-400 space-y-0.5">
                    {selectedSetup.exclusionReasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 9-Category Breakdown */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                {selectedSetup.categoryBreakdown.map((cat) => (
                  <div key={cat.key} className="steep-surface p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[#17191C] dark:text-[#E7E7E7]">{cat.label}</span>
                      <span className="font-mono-tabular font-semibold">
                        {cat.netScore}/{cat.effectiveWeight}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#777B86] dark:text-[#898989]">{cat.rationale}</div>
                    {!cat.available && (
                      <div className="text-[10px] text-amber-600 dark:text-amber-400">
                        Proportionally redistributed due to unavailable licensed F&amp;O OI stream
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Reasoning, Overnight Risk & Invalidation Conditions */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                <div className="steep-surface p-4 space-y-2">
                  <div className="font-medium flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-emerald-500" /> Trade Setup Reasoning
                  </div>
                  <ul className="list-disc pl-4 space-y-1 text-[#777B86] dark:text-[#A0A0A0]">
                    {selectedSetup.setupReasoning.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </div>
                <div className="steep-surface p-4 space-y-2">
                  <div className="font-medium flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-500" /> Overnight Risk Assessment
                  </div>
                  <ul className="list-disc pl-4 space-y-1 text-[#777B86] dark:text-[#A0A0A0]">
                    {selectedSetup.overnightRiskAssessment.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </div>
                <div className="steep-surface p-4 space-y-2">
                  <div className="font-medium flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-red-500" /> Trade Invalidation Conditions
                  </div>
                  <ul className="list-disc pl-4 space-y-1 text-[#777B86] dark:text-[#A0A0A0]">
                    {selectedSetup.invalidationConditions.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'chart_patterns' && (
            <div className="space-y-5">
              <ComprehensiveChart
                symbol={selectedSetup.symbol}
                height={460}
                tradeLevelLines={chartLevelLines}
              />

              {/* 6-Timeframe Multi-Timeframe Matrix */}
              <div>
                <h3 className="text-sm font-medium mb-2.5">6-Timeframe Confluence (Completed vs Live Incomplete)</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  {selectedSetup.multiTimeframe.map((tf) => (
                    <div key={tf.timeframe} className="steep-surface p-3.5 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-mono-tabular font-semibold uppercase">{tf.timeframe}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#17191C]/5 dark:bg-white/[0.06]">
                          {tf.candleState}
                        </span>
                      </div>
                      <div className="font-medium text-[#17191C] dark:text-[#E7E7E7]">{tf.stance} · {tf.role}</div>
                      <div className="text-[11px] text-[#777B86] dark:text-[#898989]">{tf.summary}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Chart & Candlestick Patterns */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="space-y-2">
                  <div className="font-medium text-sm">Detected Algorithmic Chart Patterns ({selectedSetup.chartPatterns.length})</div>
                  {selectedSetup.chartPatterns.length === 0 ? (
                    <div className="steep-surface p-4 text-[#777B86]">No chart breakout pattern confirmed on current bar window.</div>
                  ) : (
                    selectedSetup.chartPatterns.map((p) => (
                      <div key={p.id} className="steep-surface p-3.5 space-y-1">
                        <div className="flex justify-between font-medium">
                          <span>{p.name} ({p.formationPeriodBars} bars)</span>
                          <span className="font-mono-tabular">Score {p.qualityScore}/100</span>
                        </div>
                        <div className="font-mono-tabular text-[11px] text-[#777B86]">
                          Breakout ₹{p.breakoutPrice} · Target ₹{p.measuredTarget} · Invalidation ₹{p.invalidationLevel}
                        </div>
                        <div className="text-[11px] text-[#777B86]">
                          {p.status} · Support ₹{p.supportLevel} / Resistance ₹{p.resistanceLevel} · Volume {p.volumeConfirmed ? 'Confirmed' : 'Pending'}
                        </div>
                      </div>
                    ))
                  )}
                </div>
                <div className="space-y-2">
                  <div className="font-medium text-sm">Candlestick &amp; CLP Analysis ({selectedSetup.candlestickPatterns.length})</div>
                  {selectedSetup.candlestickPatterns.length === 0 ? (
                    <div className="steep-surface p-4 text-[#777B86]">No specialized reversal/continuation candlestick detected; CLP={selectedSetup.technicals.clpPct ?? '—'}%.</div>
                  ) : (
                    selectedSetup.candlestickPatterns.map((c) => (
                      <div key={c.id} className="steep-surface p-3.5 space-y-1">
                        <div className="flex justify-between font-medium">
                          <span>{c.name}</span>
                          <span className="font-mono-tabular">CLP {c.clpPct ?? '—'}% · Body {c.bodyPct}%</span>
                        </div>
                        <div className="text-[11px] text-[#777B86]">
                          {c.isoDate} · Prior {c.priorTrend} · Volume {c.volumeRatio}x · Quality {c.qualityScore}/100
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'indicators_volume' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                <div className="steep-surface p-4 space-y-1.5 font-mono-tabular">
                  <div className="font-sans font-medium text-sm mb-2">Moving Averages &amp; VWAP</div>
                  <div className="flex justify-between"><span>EMA 5 / 9 / 20</span><span>{selectedSetup.technicals.ema.ema5} / {selectedSetup.technicals.ema.ema9} / {selectedSetup.technicals.ema.ema20}</span></div>
                  <div className="flex justify-between"><span>EMA 50 / 200</span><span>{selectedSetup.technicals.ema.ema50} / {selectedSetup.technicals.ema.ema200 ?? 'N/A'}</span></div>
                  <div className="flex justify-between"><span>SMA 20 / 50 / 200</span><span>{selectedSetup.technicals.sma.sma20} / {selectedSetup.technicals.sma.sma50} / {selectedSetup.technicals.sma.sma200 ?? 'N/A'}</span></div>
                  <div className="flex justify-between"><span>Session VWAP</span><span>₹{selectedSetup.technicals.vwap ?? '—'}</span></div>
                  <div className="flex justify-between"><span>Supertrend (10,3)</span><span>{selectedSetup.technicals.supertrend.direction} · ₹{selectedSetup.technicals.supertrend.value}</span></div>
                </div>
                <div className="steep-surface p-4 space-y-1.5 font-mono-tabular">
                  <div className="font-sans font-medium text-sm mb-2">Momentum &amp; Money Flow</div>
                  <div className="flex justify-between"><span>RSI(14) / StochRSI K</span><span>{selectedSetup.technicals.rsi14} / {selectedSetup.technicals.stochRsi.k ?? '—'}</span></div>
                  <div className="flex justify-between"><span>MACD / Signal</span><span>{selectedSetup.technicals.macd.macdLine} / {selectedSetup.technicals.macd.signalLine}</span></div>
                  <div className="flex justify-between"><span>ADX(14) +DI/-DI</span><span>{selectedSetup.technicals.adx14} (+{selectedSetup.technicals.plusDI}/-{selectedSetup.technicals.minusDI})</span></div>
                  <div className="flex justify-between"><span>MFI(14) / CMF(20)</span><span>{selectedSetup.technicals.mfi14 ?? '—'} / {selectedSetup.technicals.cmf20 ?? '—'}</span></div>
                  <div className="flex justify-between"><span>OBV Rising / ATR%</span><span>{selectedSetup.technicals.obvRising ? 'Yes' : 'No'} / {selectedSetup.technicals.atrPct}%</span></div>
                </div>
                <div className="steep-surface p-4 space-y-1.5 font-mono-tabular">
                  <div className="font-sans font-medium text-sm mb-2">CPR Pivots &amp; Volume</div>
                  <div className="flex justify-between"><span>CPR (BC / P / TC)</span><span>{selectedSetup.technicals.cpr.bc} / {selectedSetup.technicals.cpr.pivot} / {selectedSetup.technicals.cpr.tc}</span></div>
                  <div className="flex justify-between"><span>R1 / R2</span><span>{selectedSetup.technicals.standardPivots.r1} / {selectedSetup.technicals.standardPivots.r2}</span></div>
                  <div className="flex justify-between"><span>S1 / S2</span><span>{selectedSetup.technicals.standardPivots.s1} / {selectedSetup.technicals.standardPivots.s2}</span></div>
                  <div className="flex justify-between"><span>Cumulative RVOL</span><span>{selectedSetup.technicals.rvol ?? '—'}x</span></div>
                  <div className="flex justify-between"><span>RS vs Nifty / Sector</span><span>{selectedSetup.technicals.rsVsNiftyPct ?? '—'}% / {selectedSetup.technicals.rsVsSectorPct ?? '—'}%</span></div>
                </div>
              </div>

              {/* Delivery, F&O Disclosures & Verified News */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="steep-surface p-4 space-y-2">
                  <div className="font-medium">Volume, Delivery &amp; F&amp;O Feed Disclosures</div>
                  <div className="text-[#777B86] dark:text-[#A0A0A0]">{selectedSetup.volumeDelivery.deliveryStatus}</div>
                  <div className="text-amber-600 dark:text-amber-400">{selectedSetup.fnoMetrics.notice}</div>
                </div>
                <div className="steep-surface p-4 space-y-2">
                  <div className="font-medium">Verified News &amp; Overnight Events ({selectedSetup.newsAndEvents.overnightEventRisk})</div>
                  {selectedSetup.newsAndEvents.items.length === 0 ? (
                    <div className="text-[#777B86]">No verified company-specific breaking news headlines matched.</div>
                  ) : (
                    <ul className="space-y-1.5">
                      {selectedSetup.newsAndEvents.items.slice(0, 4).map((n, i) => (
                        <li key={i} className="text-[11px]">
                          <a href={n.url} target="_blank" rel="noreferrer" className="hover:underline font-medium">
                            {n.headline}
                          </a>
                          <span className="text-[#777B86] ml-1.5">({n.sourceName})</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <MarketDepthPanel
                depth={selectedSetup.marketDepth}
                symbol={selectedSetup.symbol}
                onOpenAngelGuide={onOpenAngelGuide}
              />
            </div>
          )}

          {activeTab === 'ai_explain' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-[#777B86] dark:text-[#898989]">
                  AI Explainability is strictly grounded in computed numerical indicators and verified headlines — zero invented levels or win probabilities.
                </p>
                <button
                  type="button"
                  onClick={() => void handleRunAiExplain()}
                  disabled={aiLoading}
                  className="steep-pill-primary px-4 py-2 text-xs font-medium disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{aiLoading ? 'Synthesizing...' : isAuthenticated ? 'Generate 8-Point Explanation' : 'Sign In for AI Explainability'}</span>
                </button>
              </div>
              {aiError && (
                <div className="p-3.5 rounded-[14px] border border-red-200 dark:border-red-500/30 text-xs text-red-700 dark:text-red-400">
                  {aiError}
                </div>
              )}
              {aiExplain && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {(
                    [
                      ['1. Why Selected / Evaluated Today', aiExplain.whySelectedToday],
                      ['2. Key Breakout & S/R Levels', aiExplain.keyBreakoutLevels],
                      ['3. Volume & Delivery/Institutional Context', aiExplain.volumeAndInstitutionalStrength],
                      ['4. Optimal Entry Timing (15:00–15:25 IST)', aiExplain.optimalEntryTimingAndPrice],
                      ['5. Target Achievement Conditions', aiExplain.targetAchievementConditions],
                      ['6. Key Overnight Risks', aiExplain.keyOvernightRisks],
                      ['7. Exact Invalidation Conditions', aiExplain.exactInvalidationConditions],
                      ['8. T+1 Morning Trade Plan', aiExplain.nextMorningTradePlan],
                    ] as Array<[string, string]>
                  ).map(([title, body]) => (
                    <div key={title} className="steep-surface p-4 space-y-1">
                      <div className="font-medium text-[#17191C] dark:text-[#E7E7E7]">{title}</div>
                      <p className="text-[#777B86] dark:text-[#A0A0A0] leading-relaxed">{body}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'gap_risk_exit' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
              <div className="steep-surface p-4 space-y-4">
                <div className="font-medium text-sm">Overnight Gap-Down Stress Position Sizer</div>
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-[#777B86]">Capital (₹)</span>
                    <input type="number" value={capitalInr} onChange={(e) => setCapitalInr(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[#777B86]">Risk / Trade (%)</span>
                    <input type="number" step="0.1" value={riskPct} onChange={(e) => setRiskPct(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[#777B86]">Gap Stress Shock (%)</span>
                    <input type="number" step="0.5" value={gapStressPct} onChange={(e) => setGapStressPct(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[#777B86]">Existing BTST Alloc (₹)</span>
                    <input type="number" value={existingBtstAllocInr} onChange={(e) => setExistingBtstAllocInr(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" />
                  </label>
                </div>
                {riskResult && (
                  <div className="space-y-1.5 pt-2 border-t border-[#E7E8EA] dark:border-white/[0.06] font-mono-tabular">
                    <div className="flex justify-between"><span>Recommended Quantity</span><span className="font-semibold">{riskResult.recommendedShares} shares</span></div>
                    <div className="flex justify-between"><span>Required Capital</span><span>₹{riskResult.positionValueInr.toLocaleString('en-IN')} ({riskResult.positionAllocationPct}%)</span></div>
                    <div className="flex justify-between"><span>Statutory + DP (₹{riskResult.estimatedDpChargeInr})</span><span>₹{riskResult.estimatedRoundTripChargesInr}</span></div>
                    <div className="flex justify-between text-red-600 dark:text-red-400"><span>-{gapStressPct}% Overnight Gap Loss</span><span>-₹{riskResult.stressedGapLossInr.toLocaleString('en-IN')} ({riskResult.stressedGapPctOfCapital}%)</span></div>
                    <div className="flex justify-between text-emerald-600 dark:text-emerald-400"><span>Net T1 Target Gain</span><span>₹{riskResult.netTargetPnlInr.toLocaleString('en-IN')} ({riskResult.gateStatus})</span></div>
                  </div>
                )}
              </div>

              <div className="steep-surface p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="font-medium text-sm">T+1 Morning BTST Exit Monitor ({paperPositions.length})</div>
                  <button type="button" onClick={() => void runExitMonitor()} className="steep-pill-ghost px-2.5 py-1 text-[11px]">
                    Refresh Exits
                  </button>
                </div>
                {exitSignals.length === 0 ? (
                  <div className="text-[#777B86]">No active BTST paper positions tracked. Click “Paper BTST &amp; Monitor T+1” above to simulate monitoring.</div>
                ) : (
                  <div className="space-y-2">
                    {exitSignals.map((ex) => (
                      <div key={ex.id} className="p-3 rounded-lg bg-white dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.06]">
                        <div className="flex justify-between font-medium">
                          <span>{ex.ticker} · {ex.action}</span>
                          <span className={ex.pnlPct >= 0 ? 'text-emerald-500' : 'text-red-500'}>
                            {ex.pnlPct >= 0 ? '+' : ''}
                            {ex.pnlPct}%
                          </span>
                        </div>
                        <div className="text-[11px] text-[#777B86] mt-1">{ex.message}</div>
                      </div>
                    ))}
                  </div>
                )}
                {alertHistory.length > 0 && (
                  <div className="pt-2 border-t border-[#E7E8EA] dark:border-white/[0.06] space-y-1">
                    <div className="font-medium text-[11px]">Duplicate-Safe Exit Alert Log</div>
                    {alertHistory.slice(0, 5).map((a) => (
                      <div key={a.dedupeKey} className="text-[11px] text-[#777B86]">
                        [{a.istTime}] {a.message}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'backtester' && (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={btRange}
                  onChange={(e) => setBtRange(e.target.value as '2y' | '3y' | '5y')}
                  className="px-3 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08]"
                >
                  <option value="2y">2 Years Daily Overnight</option>
                  <option value="3y">3 Years Daily Overnight</option>
                  <option value="5y">5 Years Daily Overnight</option>
                </select>
                <button
                  type="button"
                  onClick={() => void handleRunBacktest()}
                  disabled={btLoading}
                  className="steep-pill-primary px-4 py-1.5 text-xs font-medium"
                >
                  <Flame className="w-3.5 h-3.5" />
                  <span>{btLoading ? 'Simulating...' : `Backtest ${selectedSetup.ticker} BTST`}</span>
                </button>
              </div>
              {btError && <div className="text-red-500">{btError}</div>}
              {btResult && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 font-mono-tabular">
                    <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Trades</div><div className="font-semibold">{btResult.totalTrades}</div></div>
                    <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Win Rate</div><div className="font-semibold">{btResult.winRatePct}%</div></div>
                    <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">CAGR</div><div className="font-semibold">{btResult.cagrPct}%</div></div>
                    <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Max DD</div><div className="font-semibold text-red-500">{btResult.maxDrawdownPct}%</div></div>
                    <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Sharpe</div><div className="font-semibold">{btResult.sharpeRatio}</div></div>
                    <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Profit Factor</div><div className="font-semibold">{btResult.profitFactor}</div></div>
                    <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Best Gap</div><div className="font-semibold text-emerald-500">+{btResult.bestOvernightGapPct}%</div></div>
                    <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Worst Gap</div><div className="font-semibold text-red-500">{btResult.worstOvernightGapPct}%</div></div>
                  </div>
                  <div className="text-[11px] text-[#777B86]">{btResult.biasWarnings.join(' ')}</div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
