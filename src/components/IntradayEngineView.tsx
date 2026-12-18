import {
  Activity,
  AlertTriangle,
  BarChart2,
  Bell,
  BookOpen,
  Clock,
  Download,
  Filter,
  Flame,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  SkipForward,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { parseJsonResponse } from '../lib/apiClient.ts';
import { authFetch } from '../lib/firebase.ts';
import {
  DEFAULT_INTRADAY_SCREENER_CONFIG,
  DEFAULT_INTRADAY_WEIGHTS,
  type IntradayBacktestRequest,
  type IntradayBacktestResult,
  type IntradayExitMonitorResult,
  type IntradayExitPositionInput,
  type IntradayMarketOverviewResponse,
  type IntradayRiskResult,
  type IntradayScanResponse,
  type IntradayScanRow,
  type IntradayScoreWeights,
  type IntradayScreenerConfig,
  type IntradaySetupAnalysis,
  type IntradayStrategyId,
  type IntradayTrailingMethod,
} from '../shared/intradayTypes.ts';
import { MarketDepthPanel } from './AngelOnePanels.tsx';
import { ComprehensiveChart, type ChartTradeLevelLine } from './ComprehensiveChart.tsx';
import { downloadCsvTable, downloadExcelTable, triggerPrintExport } from './exportUtils.ts';

const INTRADAY_CFG_KEY = 'erik.intraday.screener.config.v1';
const INTRADAY_WGT_KEY = 'erik.intraday.weights.v1';
const INTRADAY_PAPER_KEY = 'erik.intraday.paper.trades.v1';
const INTRADAY_JOURNAL_KEY = 'erik.intraday.journal.v1';
const INTRADAY_ALERTS_KEY = 'erik.intraday.alerts.v1';
const INTRADAY_KILL_KEY = 'erik.intraday.killswitch.v1';

interface IntradayAiExplanation {
  whySelectedOrRejected: string;
  directionAndStrategyThesis: string;
  higherTimeframeAndVwapContext: string;
  conflictingIndicatorsAndRisks: string;
  entryAndTargetConditions: string;
  invalidationAndSquareOffPlan: string;
  generatedAtIst: string;
}

interface IntradayPaperOrder {
  id: string;
  symbol: string;
  ticker: string;
  direction: 'BUY' | 'SELL';
  strategy: string;
  quantity: number;
  entryPrice: number;
  stopLoss: number;
  trailingStopLoss: number;
  trailingMethod: IntradayTrailingMethod;
  target1: number;
  target2: number;
  target3: number;
  openedAtIst: string;
  status: 'OPEN' | 'CLOSED';
  exitPrice?: number;
  realizedPnlInr?: number;
}

interface JournalEntry {
  id: string;
  dateIst: string;
  symbol: string;
  strategy: string;
  direction: 'BUY' | 'SELL' | 'WAIT';
  notes: string;
  pnlInr: number | null;
}

type IntradayTabId =
  | 'overview'
  | 'chart_tf_patterns'
  | 'indicators_flow_fno'
  | 'ai_explain'
  | 'risk_exits_alerts'
  | 'replay_paper_journal'
  | 'backtester';

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...(JSON.parse(raw) as Partial<T>) } : fallback;
  } catch {
    return fallback;
  }
}

function loadArr<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

export const IntradayEngineView: React.FC<{
  activeSymbol: string;
  isAuthenticated: boolean;
  onSignIn: () => void;
  onSelectSymbol: (symbol: string) => void;
  onOpenChart: (symbol: string) => void;
  onOpenAngelGuide: () => void;
  onAddToPortfolio: (setup: IntradaySetupAnalysis) => Promise<void> | void;
}> = ({
  activeSymbol,
  isAuthenticated,
  onSignIn,
  onSelectSymbol,
  onOpenChart,
  onOpenAngelGuide,
  onAddToPortfolio,
}) => {
  const [config, setConfig] = useState<IntradayScreenerConfig>(() =>
    loadJson(INTRADAY_CFG_KEY, DEFAULT_INTRADAY_SCREENER_CONFIG),
  );
  const [weights, setWeights] = useState<IntradayScoreWeights>(() =>
    loadJson(INTRADAY_WGT_KEY, DEFAULT_INTRADAY_WEIGHTS),
  );
  const [killSwitchEngaged, setKillSwitchEngaged] = useState<boolean>(() => {
    try {
      return localStorage.getItem(INTRADAY_KILL_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [showFilters, setShowFilters] = useState(false);
  const [showRejected, setShowRejected] = useState(false);
  const [autoScanEnabled, setAutoScanEnabled] = useState(false);
  const [browserAlertsEnabled, setBrowserAlertsEnabled] = useState(false);
  const [simulateStale, setSimulateStale] = useState(false);

  const [overview, setOverview] = useState<IntradayMarketOverviewResponse | null>(null);
  const [angelFeedMode, setAngelFeedMode] = useState<string>('PAPER_DEFAULT');
  const [scanResult, setScanResult] = useState<IntradayScanResponse | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const [selectedSetup, setSelectedSetup] = useState<IntradaySetupAnalysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<IntradayTabId>('overview');
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Capital & Risk Settings (§20)
  const [capitalInr, setCapitalInr] = useState(500_000);
  const [availableMarginInr, setAvailableMarginInr] = useState(500_000);
  const [riskPerTradePct, setRiskPerTradePct] = useState(1.0);
  const [maxDailyLossPct, setMaxDailyLossPct] = useState(3.0);
  const [maxDailyTrades, setMaxDailyTrades] = useState(6);
  const [consecutiveLosses, setConsecutiveLosses] = useState(0);
  const [maxConsecutiveLosses, setMaxConsecutiveLosses] = useState(3);
  const [maxLeverage, setMaxLeverage] = useState(1);
  const [riskResult, setRiskResult] = useState<IntradayRiskResult | null>(null);

  // Paper Trading, Exit Monitor, Alerts, Replay & Journal
  const [paperTrades, setPaperTrades] = useState<IntradayPaperOrder[]>(() => loadArr(INTRADAY_PAPER_KEY));
  const [exitSignals, setExitSignals] = useState<IntradayExitMonitorResult[]>([]);
  const [alerts, setAlerts] = useState<Array<{ dedupeKey: string; message: string; istTime: string }>>(() =>
    loadArr(INTRADAY_ALERTS_KEY),
  );
  const [journal, setJournal] = useState<JournalEntry[]>(() => loadArr(INTRADAY_JOURNAL_KEY));
  const [journalNote, setJournalNote] = useState('');

  // Market Replay state (§26)
  const [replayIndex, setReplayIndex] = useState(12);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeedMs, setReplaySpeedMs] = useState(900);

  // AI Explainability state
  const [aiExplain, setAiExplain] = useState<IntradayAiExplanation | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Event-Driven Backtester state (§25)
  const [btStrategy, setBtStrategy] = useState<IntradayBacktestRequest['strategy']>('ALL');
  const [btInterval, setBtInterval] = useState<IntradayBacktestRequest['interval']>('15m');
  const [btRange, setBtRange] = useState<IntradayBacktestRequest['range']>('1mo');
  const [btResult, setBtResult] = useState<IntradayBacktestResult | null>(null);
  const [btLoading, setBtLoading] = useState(false);
  const [btError, setBtError] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(INTRADAY_CFG_KEY, JSON.stringify(config));
    } catch {
      // ignore
    }
  }, [config]);

  useEffect(() => {
    try {
      localStorage.setItem(INTRADAY_WGT_KEY, JSON.stringify(weights));
    } catch {
      // ignore
    }
  }, [weights]);

  useEffect(() => {
    try {
      localStorage.setItem(INTRADAY_PAPER_KEY, JSON.stringify(paperTrades));
    } catch {
      // ignore
    }
  }, [paperTrades]);

  useEffect(() => {
    try {
      localStorage.setItem(INTRADAY_JOURNAL_KEY, JSON.stringify(journal));
    } catch {
      // ignore
    }
  }, [journal]);

  useEffect(() => {
    try {
      localStorage.setItem(INTRADAY_KILL_KEY, String(killSwitchEngaged));
    } catch {
      // ignore
    }
  }, [killSwitchEngaged]);

  const pushUniqueAlert = useCallback(
    (dedupeKey: string, message: string) => {
      setAlerts((prev) => {
        if (prev.some((a) => a.dedupeKey === dedupeKey)) return prev;
        const next = [
          {
            dedupeKey,
            message,
            istTime: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }),
          },
          ...prev,
        ].slice(0, 50);
        try {
          localStorage.setItem(INTRADAY_ALERTS_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        if (
          browserAlertsEnabled &&
          typeof window !== 'undefined' &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          new Notification('ERIK Intraday Engine', { body: message });
        }
        return next;
      });
    },
    [browserAlertsEnabled],
  );

  const loadMarketOverview = useCallback(async () => {
    try {
      const [ovRes, angelRes] = await Promise.all([
        fetch('/api/intraday/sentiment'),
        fetch('/api/angel/status'),
      ]);
      if (ovRes.ok) {
        setOverview(await parseJsonResponse<IntradayMarketOverviewResponse>(ovRes));
      }
      if (angelRes.ok) {
        const angelJson = await parseJsonResponse<{
          connected?: boolean;
          configured?: boolean;
          feedMode?: string;
        }>(angelRes);
        setAngelFeedMode(
          angelJson.connected
            ? 'ANGEL_HYBRID_LIVE'
            : angelJson.configured
              ? 'ANGEL_READY'
              : 'ANGEL_PAPER_FEED',
        );
      }
    } catch {
      // ignore
    }
  }, []);

  const runScan = useCallback(
    async (offset = 0, overrideCfg?: IntradayScreenerConfig) => {
      if (killSwitchEngaged) {
        setScanError('Emergency Kill Switch is engaged — release Kill Switch before scanning new entries.');
        return;
      }
      setScanning(true);
      setScanError(null);
      try {
        const useCfg = overrideCfg ?? config;
        const res = await fetch('/api/intraday/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            config: useCfg,
            weights,
            limit: 20,
            offset,
            accountCapitalInr: capitalInr,
            riskPerTradePct,
          }),
        });
        const data = await parseJsonResponse<IntradayScanResponse & { error?: string }>(res);
        if (!res.ok) throw new Error(data.error || 'Intraday scan failed.');
        setScanResult(data);
        data.items.slice(0, 3).forEach((row) => {
          pushUniqueAlert(
            `SCAN:${row.symbol}:${row.direction}:${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })}`,
            `${row.direction} ${row.ticker} (${row.strategyLabel}) · Score ${row.intradayScore}/100 · Entry ₹${row.entryPrice}`,
          );
        });
      } catch (err) {
        setScanError(err instanceof Error ? err.message : 'Intraday universe scan failed.');
      } finally {
        setScanning(false);
      }
    },
    [killSwitchEngaged, config, weights, capitalInr, riskPerTradePct, pushUniqueAlert],
  );

  const analyzeSymbol = useCallback(
    async (sym: string) => {
      setAnalyzing(true);
      setAnalyzeError(null);
      setAiExplain(null);
      setAiError(null);
      try {
        const res = await fetch('/api/intraday/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbol: sym,
            config,
            weights,
            simulateStale,
            includeAllTimeframes: true,
            accountCapitalInr: capitalInr,
            riskPerTradePct,
          }),
        });
        const data = await parseJsonResponse<IntradaySetupAnalysis & { error?: string }>(res);
        if (!res.ok) throw new Error(data.error || 'Intraday analysis failed.');
        setSelectedSetup(data);
        setReplayIndex(Math.min(12, Math.max(4, Math.floor(data.intradayCandles.length * 0.4))));
        setReplayPlaying(false);
      } catch (err) {
        setAnalyzeError(err instanceof Error ? err.message : 'Intraday analysis failed.');
      } finally {
        setAnalyzing(false);
      }
    },
    [config, weights, simulateStale, capitalInr, riskPerTradePct],
  );

  useEffect(() => {
    void loadMarketOverview();
    void runScan(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (activeSymbol) {
      void analyzeSymbol(activeSymbol);
    }
  }, [activeSymbol, simulateStale, analyzeSymbol]);

  useEffect(() => {
    if (!autoScanEnabled || killSwitchEngaged) return;
    const id = window.setInterval(() => {
      void loadMarketOverview();
      void runScan(0);
    }, 60_000);
    return () => window.clearInterval(id);
  }, [autoScanEnabled, killSwitchEngaged, loadMarketOverview, runScan]);

  // Recalculate risk sizing when setup or capital inputs change
  useEffect(() => {
    if (!selectedSetup) return;
    let cancelled = false;
    const realizedDaily = paperTrades
      .filter((p) => p.status === 'CLOSED')
      .reduce((acc, p) => acc + (p.realizedPnlInr ?? 0), 0);
    const openCount = paperTrades.filter((p) => p.status === 'OPEN').length;

    const runRisk = async () => {
      try {
        const res = await fetch('/api/intraday/risk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            accountCapitalInr: capitalInr,
            availableMarginInr,
            riskPerTradePct,
            direction: selectedSetup.direction === 'SELL' ? 'SELL' : 'BUY',
            entryPrice: selectedSetup.entryPrice,
            stopLossPrice: selectedSetup.stopLoss,
            targetPrice: selectedSetup.target2,
            atr14: selectedSetup.technicals.atr14,
            maxDailyLossPct,
            realizedDailyPnlInr: realizedDaily,
            consecutiveLosses,
            maxConsecutiveLosses,
            tradesTakenToday: paperTrades.length,
            maxDailyTrades,
            openPositionsCount: openCount,
            maxSimultaneousPositions: 4,
            sameSectorExposurePct: 0,
            maxCorrelatedSectorPct: 30,
            maxLeverageMultiple: maxLeverage,
            slippagePct: 0.05,
            killSwitchEngaged,
            recentSignalSymbols: paperTrades.filter((p) => p.status === 'OPEN').map((p) => p.symbol),
            symbol: selectedSetup.symbol,
          }),
        });
        if (res.ok && !cancelled) {
          setRiskResult(await parseJsonResponse<IntradayRiskResult>(res));
        }
      } catch {
        // ignore
      }
    };
    void runRisk();
    return () => {
      cancelled = true;
    };
  }, [
    selectedSetup,
    capitalInr,
    availableMarginInr,
    riskPerTradePct,
    maxDailyLossPct,
    maxDailyTrades,
    consecutiveLosses,
    maxConsecutiveLosses,
    maxLeverage,
    killSwitchEngaged,
    paperTrades,
  ]);

  // Monitor open paper positions for Exit Signals (§21)
  const checkOpenExits = useCallback(async () => {
    const open = paperTrades.filter((p) => p.status === 'OPEN');
    if (open.length === 0) {
      setExitSignals([]);
      return;
    }
    const payload: IntradayExitPositionInput[] = open.map((p) => {
      const livePx =
        selectedSetup && selectedSetup.symbol === p.symbol ? selectedSetup.cmp : p.entryPrice;
      return {
        id: p.id,
        symbol: p.symbol,
        ticker: p.ticker,
        direction: p.direction,
        entryPrice: p.entryPrice,
        currentPrice: livePx,
        stopLoss: p.stopLoss,
        trailingStopLoss: p.trailingStopLoss,
        trailingMethod: p.trailingMethod,
        target1: p.target1,
        target2: p.target2,
        target3: p.target3,
        quantity: p.quantity,
        vwap: selectedSetup && selectedSetup.symbol === p.symbol ? selectedSetup.technicals.sessionVwap : null,
        ema9: selectedSetup && selectedSetup.symbol === p.symbol ? selectedSetup.technicals.ema.ema9 : null,
        atr14: selectedSetup && selectedSetup.symbol === p.symbol ? selectedSetup.technicals.atr14 : null,
        swingLevel: p.direction === 'BUY' ? p.stopLoss : p.stopLoss,
        circuitHit: selectedSetup?.surveillanceFlag === 'CIRCUIT_NEAR',
        negativeNewsAlert: selectedSetup?.newsEvents.highImpactRestriction ?? false,
      };
    });
    try {
      const res = await fetch('/api/intraday/exit-monitor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          positions: payload,
          squareOffDeadlineActive: overview?.schedule.squareOffAlertActive ?? false,
          trailingParam: config.trailingParam,
        }),
      });
      if (!res.ok) return;
      const data = await parseJsonResponse<{ items: IntradayExitMonitorResult[] }>(res);
      setExitSignals(data.items);
      data.items
        .filter((x) => x.action !== 'HOLD')
        .forEach((x) => pushUniqueAlert(x.dedupeKey, `${x.ticker} [${x.action}]: ${x.reason}`));
    } catch {
      // ignore
    }
  }, [paperTrades, selectedSetup, overview, config.trailingParam, pushUniqueAlert]);

  useEffect(() => {
    void checkOpenExits();
  }, [paperTrades, checkOpenExits]);

  // Historical Replay Timer (§26)
  useEffect(() => {
    if (!replayPlaying || !selectedSetup) return;
    const maxLen = selectedSetup.intradayCandles.length;
    if (replayIndex >= maxLen - 1) {
      setReplayPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setReplayIndex((idx) => Math.min(maxLen - 1, idx + 1));
    }, replaySpeedMs);
    return () => window.clearTimeout(timer);
  }, [replayPlaying, replayIndex, replaySpeedMs, selectedSetup]);

  const applyQuickScanner = (preset: 'ALL' | 'HIGH_RVOL' | IntradayStrategyId) => {
    const next = { ...config };
    if (preset === 'ALL') {
      next.strategyFilter = 'ALL';
      next.minRvol = 1.5;
    } else if (preset === 'HIGH_RVOL') {
      next.strategyFilter = 'ALL';
      next.minRvol = 2.0;
    } else {
      next.strategyFilter = preset;
    }
    setConfig(next);
    void runScan(0, next);
  };

  const openPaperOrder = async (setup: IntradaySetupAnalysis) => {
    if (killSwitchEngaged) {
      setToastMsg('Blocked: Emergency Kill Switch is engaged.');
      return;
    }
    if (setup.direction === 'WAIT') {
      setToastMsg('Signal direction is WAIT — cannot trigger paper entry without BUY/SELL bias.');
      return;
    }
    const qty = Math.max(1, riskResult?.recommendedQuantity || setup.recommendedQuantity || 10);
    const order: IntradayPaperOrder = {
      id: `id-${setup.symbol}-${Date.now()}`,
      symbol: setup.symbol,
      ticker: setup.ticker,
      direction: setup.direction,
      strategy: setup.primaryStrategyLabel,
      quantity: qty,
      entryPrice: setup.entryPrice,
      stopLoss: setup.stopLoss,
      trailingStopLoss: setup.trailingStopLoss,
      trailingMethod: setup.trailingMethod,
      target1: setup.target1,
      target2: setup.target2,
      target3: setup.target3,
      openedAtIst: setup.signalGeneratedAtIst,
      status: 'OPEN',
    };
    setPaperTrades((prev) => [order, ...prev]);
    await onAddToPortfolio(setup);
    setToastMsg(`Paper ${setup.direction} ${qty} ${setup.ticker} @ ₹${setup.entryPrice} opened & monitored.`);
    setTimeout(() => setToastMsg(null), 4000);
  };

  const closePaperOrder = (id: string, exitPrice: number) => {
    setPaperTrades((prev) =>
      prev.map((p) => {
        if (p.id !== id || p.status === 'CLOSED') return p;
        const diff = p.direction === 'BUY' ? exitPrice - p.entryPrice : p.entryPrice - exitPrice;
        const pnl = Number((diff * p.quantity).toFixed(2));
        if (pnl < 0) setConsecutiveLosses((c) => c + 1);
        else setConsecutiveLosses(0);
        return { ...p, status: 'CLOSED', exitPrice, realizedPnlInr: pnl };
      }),
    );
  };

  const handleRunAiExplain = async () => {
    if (!selectedSetup) return;
    if (!isAuthenticated) {
      onSignIn();
      return;
    }
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await authFetch('/api/intraday/ai-explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: selectedSetup.symbol, config, weights }),
      });
      const data = await parseJsonResponse<{ explanation?: IntradayAiExplanation; error?: string }>(res);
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
      const res = await fetch('/api/intraday/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: selectedSetup.symbol,
          strategy: btStrategy,
          interval: btInterval,
          range: btRange,
          initialCapital: capitalInr,
          riskPerTradePct,
          slippageBps: 5,
          minScoreThreshold: config.minScore,
          trailingMethod: config.trailingMethod,
        }),
      });
      const data = await parseJsonResponse<IntradayBacktestResult & { error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Intraday backtest failed.');
      setBtResult(data);
    } catch (err) {
      setBtError(err instanceof Error ? err.message : 'Intraday backtest failed.');
    } finally {
      setBtLoading(false);
    }
  };

  const handleExport = (kind: 'csv' | 'excel' | 'pdf') => {
    const headers = [
      'Rank',
      'Stock',
      'Direction',
      'Strategy',
      'CMP',
      'Entry',
      'T1',
      'T2',
      'T3',
      'SL',
      'R:R',
      'RVOL',
      'RSI',
      'ADX',
      'Score',
      'Risk',
      'Status',
    ];
    const rows = (scanResult?.items ?? []).map((r) => [
      r.rank,
      `${r.ticker} (${r.exchange})`,
      r.direction,
      r.strategyLabel,
      r.cmp,
      r.entryPrice,
      r.target1,
      r.target2,
      r.target3,
      r.stopLoss,
      `1:${r.rewardToRisk}`,
      `${r.rvol ?? '—'}x`,
      r.rsi14 ?? '—',
      r.adx14 ?? '—',
      `${r.intradayScore}/100`,
      r.riskTier,
      `${r.signalStatus} (${r.executionStatus})`,
    ]);
    if (kind === 'csv') downloadCsvTable('intraday-recommendations.csv', headers, rows);
    else if (kind === 'excel')
      downloadExcelTable('intraday-recommendations.xls', 'Intraday Recommendations', headers, rows);
    else triggerPrintExport();
  };

  const chartLevelLines = useMemo<ChartTradeLevelLine[]>(() => {
    if (!selectedSetup) return [];
    return [
      { label: `${selectedSetup.direction} Entry`, price: selectedSetup.entryPrice, color: '#2563EB', lineStyle: 'solid' },
      { label: 'SL', price: selectedSetup.stopLoss, color: '#DC2626', lineStyle: 'dashed' },
      { label: 'Trail SL', price: selectedSetup.trailingStopLoss, color: '#EA580C', lineStyle: 'dotted' },
      { label: 'T1', price: selectedSetup.target1, color: '#16A34A', lineStyle: 'dashed' },
      { label: 'T2', price: selectedSetup.target2, color: '#059669', lineStyle: 'dotted' },
      { label: 'T3', price: selectedSetup.target3, color: '#047857', lineStyle: 'dotted' },
    ];
  }, [selectedSetup]);

  const replayBar =
    selectedSetup && selectedSetup.intradayCandles.length > 0
      ? selectedSetup.intradayCandles[Math.min(replayIndex, selectedSetup.intradayCandles.length - 1)]
      : null;

  return (
    <div className="space-y-6">
      {/* Header + Emergency Kill Switch + Auto-Scan */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-normal tracking-[-0.015em] text-[#17191C] dark:text-[#E7E7E7]">
            Intraday Algorithmic Trading &amp; Regime Engine
          </h1>
          <p className="text-xs text-[#777B86] dark:text-[#898989] mt-1">
            Dual Bullish/Bearish Scoring · 10 Strategies (ORB, VWAP, EMA, CPR, Gap, Structure) · 7 Timeframes (1m–1D) · Paper Default
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setKillSwitchEngaged((k) => !k)}
            className={`px-3.5 py-2 rounded-full text-xs font-medium inline-flex items-center gap-1.5 border ${
              killSwitchEngaged
                ? 'bg-red-600 text-white border-red-600'
                : 'border-red-300 dark:border-red-500/40 text-red-700 dark:text-red-300 hover:bg-red-500/10'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>{killSwitchEngaged ? 'KILL SWITCH ACTIVE' : 'Emergency Kill Switch'}</span>
          </button>
          <button
            type="button"
            onClick={() => setAutoScanEnabled((v) => !v)}
            className={`steep-pill-ghost px-3 py-2 text-xs ${autoScanEnabled ? 'ring-1 ring-emerald-500/50' : ''}`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Auto-Scan: {autoScanEnabled ? 'ON (60s)' : 'OFF'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className="steep-pill-ghost px-3 py-2 text-xs"
          >
            <Filter className="w-3.5 h-3.5" />
            <span>Screener Rules</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void loadMarketOverview();
              void runScan(0);
            }}
            disabled={scanning || killSwitchEngaged}
            className="steep-pill-primary px-4 py-2 text-xs font-medium disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
            <span>{scanning ? 'Scanning...' : 'Run Intraday Scan'}</span>
          </button>
        </div>
      </div>

      {toastMsg && (
        <div className="p-3.5 rounded-[16px] border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-950/20 text-xs text-emerald-700 dark:text-emerald-400">
          {toastMsg}
        </div>
      )}

      {/* Market Regime, Sectors, Breadth, Schedule & Broker Status Strip */}
      {overview && (
        <div className="steep-panel p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="px-3 py-1 rounded-full text-xs font-medium bg-[#17191C] text-white dark:bg-white dark:text-black">
                Regime: {overview.marketRegime.label}
              </span>
              <span className="text-xs text-[#777B86] dark:text-[#A0A0A0]">{overview.marketRegime.reason}</span>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono-tabular text-[#777B86] dark:text-[#898989]">
              <Clock className="w-3.5 h-3.5" />
              <span>{overview.schedule.istNow}</span>
              <span className="px-2 py-0.5 rounded-full bg-[#17191C]/5 dark:bg-white/[0.06]">
                {overview.schedule.activeMilestone}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 text-xs">
            <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Nifty 50</div><div className="font-mono-tabular font-medium mt-0.5">{overview.nifty50.price ?? '—'} ({overview.nifty50.changePct ?? '—'}%)</div></div>
            <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Nifty Bank</div><div className="font-mono-tabular font-medium mt-0.5">{overview.niftyBank.price ?? '—'} ({overview.niftyBank.changePct ?? '—'}%)</div></div>
            <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Nifty 500</div><div className="font-mono-tabular font-medium mt-0.5">{overview.nifty500.price ?? '—'} ({overview.nifty500.changePct ?? '—'}%)</div></div>
            <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">India VIX</div><div className="font-mono-tabular font-medium mt-0.5">{overview.indiaVix.value ?? '—'} · {overview.indiaVix.regime}</div></div>
            <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Breadth (A/D)</div><div className="font-mono-tabular font-medium mt-0.5">{overview.marketBreadth.advances}/{overview.marketBreadth.declines} (R {overview.marketBreadth.adRatio ?? '—'})</div></div>
            <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Strongest Sector</div><div className="font-medium text-emerald-600 dark:text-emerald-400 truncate mt-0.5">{overview.strongestSector ?? '—'}</div></div>
            <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Weakest Sector</div><div className="font-medium text-red-600 dark:text-red-400 truncate mt-0.5">{overview.weakestSector ?? '—'}</div></div>
            <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Angel SmartAPI</div><div className="font-medium truncate mt-0.5">{angelFeedMode}</div></div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-2 border-t border-[#E7E8EA] dark:border-white/[0.06]">
            <div className="flex flex-wrap gap-1.5">
              {overview.schedule.milestones.map((m) => (
                <span
                  key={m.slot}
                  className={`px-2 py-0.5 rounded-full font-mono-tabular ${
                    m.status === 'ACTIVE'
                      ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-medium'
                      : m.status === 'DONE'
                        ? 'bg-[#17191C]/5 text-[#777B86] dark:bg-white/[0.05] dark:text-[#888]'
                        : 'border border-[#E7E8EA] dark:border-white/[0.08] text-[#777B86]'
                  }`}
                >
                  {m.slot} {m.title}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Strategy Quick Scanners (§22) */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            ['ALL', 'All Strategies'],
            ['ORB', `ORB (${config.orbWindowMinutes}m)`],
            ['VWAP_PULLBACK', 'VWAP Pullback'],
            ['EMA_PULLBACK', 'EMA Pullback'],
            ['SR_BREAKOUT', 'S/R & PDH Breakout'],
            ['GAP_STRATEGY', 'Gap-Up / Gap-Down'],
            ['CPR_PIVOT', 'CPR & Pivot'],
            ['BOLLINGER_STRATEGY', 'Bollinger Squeeze'],
            ['MOMENTUM', 'Momentum'],
            ['REVERSAL', 'Reversal'],
            ['LIQUIDITY_STRUCTURE', 'Structure & FVG'],
            ['HIGH_RVOL', 'Volume Breakout (2x+)'],
          ] as Array<['ALL' | 'HIGH_RVOL' | IntradayStrategyId, string]>
        ).map(([id, label]) => {
          const active =
            id === 'HIGH_RVOL'
              ? config.minRvol >= 2 && config.strategyFilter === 'ALL'
              : config.strategyFilter === id && !(id === 'ALL' && config.minRvol >= 2);
          return (
            <button
              key={id}
              type="button"
              onClick={() => applyQuickScanner(id)}
              className={`px-3 py-1.5 rounded-full text-xs transition-colors ${
                active
                  ? 'bg-[#17191C] text-white dark:bg-white dark:text-black font-medium'
                  : 'border border-[#E7E8EA] dark:border-white/[0.08] text-[#777B86] dark:text-[#A0A0A0] hover:text-[#17191C] dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Configurable Primary Screener Panel (§3 & §15) */}
      {showFilters && (
        <div className="steep-panel p-5 space-y-4 text-xs">
          <div className="flex justify-between items-center">
            <span className="font-medium text-sm">Intraday Screener &amp; Schedule Cutoffs</span>
            <button
              type="button"
              onClick={() => {
                setConfig(DEFAULT_INTRADAY_SCREENER_CONFIG);
                setWeights(DEFAULT_INTRADAY_WEIGHTS);
              }}
              className="steep-pill-ghost px-3 py-1"
            >
              Reset Defaults
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            <label className="space-y-1">
              <span className="text-[#777B86]">Min Price (₹)</span>
              <input type="number" value={config.minPrice} onChange={(e) => setConfig({ ...config, minPrice: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" />
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86]">Min MCap (₹ Cr)</span>
              <input type="number" value={config.minMarketCapCr} onChange={(e) => setConfig({ ...config, minMarketCapCr: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" />
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86]">Min ADTV (₹ Cr)</span>
              <input type="number" value={config.minAvgDailyTradedValueCr} onChange={(e) => setConfig({ ...config, minAvgDailyTradedValueCr: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" />
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86]">Min RVOL (x)</span>
              <input type="number" step="0.1" value={config.minRvol} onChange={(e) => setConfig({ ...config, minRvol: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" />
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86]">Min Intraday Score</span>
              <input type="number" value={config.minScore} onChange={(e) => setConfig({ ...config, minScore: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" />
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86]">ORB Window</span>
              <select value={config.orbWindowMinutes} onChange={(e) => setConfig({ ...config, orbWindowMinutes: Number(e.target.value) as 5 | 15 | 30 })} className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08]">
                <option value={5}>5 Minutes</option>
                <option value={15}>15 Minutes</option>
                <option value={30}>30 Minutes</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86]">Max Spread (%)</span>
              <input type="number" step="0.01" value={config.maxSpreadPct} onChange={(e) => setConfig({ ...config, maxSpreadPct: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" />
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86]">Min R:R (1:X)</span>
              <input type="number" step="0.1" value={config.minRewardToRisk} onChange={(e) => setConfig({ ...config, minRewardToRisk: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" />
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86]">Trailing Method</span>
              <select value={config.trailingMethod} onChange={(e) => setConfig({ ...config, trailingMethod: e.target.value as IntradayTrailingMethod })} className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08]">
                <option value="VWAP_TRAIL">VWAP Trail</option>
                <option value="EMA_TRAIL">EMA 9 Trail</option>
                <option value="ATR_TRAIL">ATR Trail</option>
                <option value="SWING_HL">Swing H/L Trail</option>
                <option value="FIXED_PCT">Fixed % Trail</option>
                <option value="BREAKEVEN">Breakeven Adjust</option>
                <option value="R_MULTIPLE">R-Multiple Step</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86]">Entry Cutoff (IST)</span>
              <input type="text" value={config.brokerEntryCutoffIst} onChange={(e) => setConfig({ ...config, brokerEntryCutoffIst: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" />
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86]">Square-Off (IST)</span>
              <input type="text" value={config.brokerSquareOffDeadlineIst} onChange={(e) => setConfig({ ...config, brokerSquareOffDeadlineIst: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" />
            </label>
            <label className="space-y-1">
              <span className="text-[#777B86]">Direction Filter</span>
              <select value={config.directionFilter} onChange={(e) => setConfig({ ...config, directionFilter: e.target.value as 'ALL' | 'BUY' | 'SELL' })} className="w-full px-2.5 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08]">
                <option value="ALL">BUY + SELL</option>
                <option value="BUY">Bullish BUY Only</option>
                <option value="SELL">Bearish SELL Only</option>
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E7E8EA] dark:border-white/[0.06]">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={simulateStale} onChange={(e) => setSimulateStale(e.target.checked)} />
              <span>Test Stale-Data Rejection Gate</span>
            </label>
            <button type="button" onClick={() => void runScan(0)} className="steep-pill-primary px-4 py-1.5">
              Apply &amp; Re-Scan
            </button>
          </div>
        </div>
      )}

      {/* Top 5 Bullish & Top 5 Bearish Cards (§22) */}
      {scanResult && (scanResult.topBullish.length > 0 || scanResult.topBearish.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="steep-panel p-4 space-y-2.5">
            <div className="text-xs font-medium flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
              <TrendingUp className="w-3.5 h-3.5" /> Top Bullish Opportunities ({scanResult.topBullish.length})
            </div>
            {scanResult.topBullish.length === 0 ? (
              <div className="text-xs text-[#777B86]">No bullish setup cleared score/gate threshold.</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {scanResult.topBullish.map((row) => (
                  <button key={row.symbol} type="button" onClick={() => onSelectSymbol(row.symbol)} className="steep-surface p-3 text-left text-xs">
                    <div className="flex justify-between font-medium"><span>{row.ticker}</span><span className="font-mono-tabular text-emerald-500">{row.intradayScore}/100</span></div>
                    <div className="text-[11px] text-[#777B86] truncate">{row.strategyLabel}</div>
                    <div className="font-mono-tabular text-[11px] mt-1">₹{row.cmp} → T2 ₹{row.target2} (1:{row.rewardToRisk})</div>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="steep-panel p-4 space-y-2.5">
            <div className="text-xs font-medium flex items-center gap-1.5 text-red-600 dark:text-red-400">
              <TrendingDown className="w-3.5 h-3.5" /> Top Bearish Opportunities ({scanResult.topBearish.length})
            </div>
            {scanResult.topBearish.length === 0 ? (
              <div className="text-xs text-[#777B86]">No bearish setup cleared score/gate threshold.</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {scanResult.topBearish.map((row) => (
                  <button key={row.symbol} type="button" onClick={() => onSelectSymbol(row.symbol)} className="steep-surface p-3 text-left text-xs">
                    <div className="flex justify-between font-medium"><span>{row.ticker}</span><span className="font-mono-tabular text-red-500">{row.intradayScore}/100</span></div>
                    <div className="text-[11px] text-[#777B86] truncate">{row.strategyLabel}</div>
                    <div className="font-mono-tabular text-[11px] mt-1">₹{row.cmp} → T2 ₹{row.target2} (1:{row.rewardToRisk})</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 17-Column Recommendation Output Table (§23) */}
      <div className="steep-panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl text-[#17191C] dark:text-[#E7E7E7]">
              Intraday Ranked Trade Recommendations
            </h2>
            <p className="text-[11px] text-[#777B86] dark:text-[#898989] mt-0.5">
              {scanResult
                ? `Scanned ${scanResult.totalScanned} equities · ${scanResult.qualifiedCount} qualified · ${scanResult.rejectedCount} rejected · Updated ${scanResult.evaluatedAtIst} (Paper Signal Mode)`
                : 'Scanning intraday universe...'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => handleExport('csv')} className="steep-pill-ghost px-3 py-1.5 text-[11px]"><Download className="w-3 h-3" /> CSV</button>
            <button type="button" onClick={() => handleExport('excel')} className="steep-pill-ghost px-3 py-1.5 text-[11px]"><Download className="w-3 h-3" /> Excel</button>
            <button type="button" onClick={() => handleExport('pdf')} className="steep-pill-ghost px-3 py-1.5 text-[11px]"><Download className="w-3 h-3" /> PDF</button>
            {scanResult && (
              <button type="button" onClick={() => void runScan(scanResult.nextOffset)} disabled={scanning} className="steep-pill-ghost px-3 py-1.5 text-[11px]">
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
              No qualified intraday trade setup found.
            </div>
            <p className="text-xs text-[#777B86] dark:text-[#898989]">
              Hard compliance gates (score &ge; {config.minScore}, RVOL &ge; {config.minRvol}x, R:R &ge; 1:{config.minRewardToRisk}, spread &le; {config.maxSpreadPct}%) blocked unconfirmed setups. Inspect any symbol below or examine filtered audit reasons.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E7E8EA] dark:border-white/[0.08] text-[11px] text-[#777B86] dark:text-[#898989]">
                  <th className="py-2 pr-2">Rank</th>
                  <th className="py-2 pr-2">Stock</th>
                  <th className="py-2 pr-2">Direction</th>
                  <th className="py-2 pr-2">Strategy</th>
                  <th className="py-2 pr-2 text-right">CMP</th>
                  <th className="py-2 pr-2 text-right">Entry</th>
                  <th className="py-2 pr-2 text-right">T1</th>
                  <th className="py-2 pr-2 text-right">T2</th>
                  <th className="py-2 pr-2 text-right">T3</th>
                  <th className="py-2 pr-2 text-right">SL</th>
                  <th className="py-2 pr-2 text-right">R:R</th>
                  <th className="py-2 pr-2 text-right">RVOL</th>
                  <th className="py-2 pr-2 text-right">RSI</th>
                  <th className="py-2 pr-2 text-right">ADX</th>
                  <th className="py-2 pr-2 text-right">Score</th>
                  <th className="py-2 pr-2">Risk</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7E8EA] dark:divide-white/[0.05] font-mono-tabular">
                {(scanResult?.items ?? []).map((row: IntradayScanRow) => (
                  <tr
                    key={row.symbol}
                    onClick={() => onSelectSymbol(row.symbol)}
                    className={`cursor-pointer hover:bg-[#17191C]/[0.03] dark:hover:bg-white/[0.03] ${
                      selectedSetup?.symbol === row.symbol ? 'bg-[#17191C]/[0.05] dark:bg-white/[0.05]' : ''
                    }`}
                  >
                    <td className="py-2 pr-2">#{row.rank}</td>
                    <td className="py-2 pr-2 font-sans font-medium">{row.ticker}</td>
                    <td className="py-2 pr-2 font-sans">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${row.direction === 'BUY' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-red-500/15 text-red-700 dark:text-red-300'}`}>
                        {row.direction}
                      </span>
                    </td>
                    <td className="py-2 pr-2 font-sans text-[11px]">{row.strategyLabel}</td>
                    <td className="py-2 pr-2 text-right">₹{row.cmp}</td>
                    <td className="py-2 pr-2 text-right">₹{row.entryPrice}</td>
                    <td className="py-2 pr-2 text-right text-emerald-500">₹{row.target1}</td>
                    <td className="py-2 pr-2 text-right text-emerald-500">₹{row.target2}</td>
                    <td className="py-2 pr-2 text-right text-emerald-500">₹{row.target3}</td>
                    <td className="py-2 pr-2 text-right text-red-500">₹{row.stopLoss}</td>
                    <td className="py-2 pr-2 text-right">1:{row.rewardToRisk}</td>
                    <td className="py-2 pr-2 text-right">{row.rvol ?? '—'}x</td>
                    <td className="py-2 pr-2 text-right">{row.rsi14 ?? '—'}</td>
                    <td className="py-2 pr-2 text-right">{row.adx14 ?? '—'}</td>
                    <td className="py-2 pr-2 text-right font-semibold">{row.intradayScore}</td>
                    <td className="py-2 pr-2 font-sans">{row.riskTier}</td>
                    <td className="py-2 font-sans text-[10px]">{row.signalStatus}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {scanResult && scanResult.rejectedSummary.length > 0 && (
          <div className="pt-2 border-t border-[#E7E8EA] dark:border-white/[0.06]">
            <button type="button" onClick={() => setShowRejected((v) => !v)} className="text-xs text-[#777B86] hover:text-[#17191C] dark:hover:text-white">
              {showRejected ? '▼ Hide' : '▶ View'} Excluded Stocks Audit ({scanResult.rejectedSummary.length})
            </button>
            {showRejected && (
              <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                {scanResult.rejectedSummary.map((r) => (
                  <button key={r.symbol} type="button" onClick={() => onSelectSymbol(r.symbol)} className="steep-surface p-3 text-left">
                    <div className="flex justify-between font-medium">
                      <span>{r.ticker} ({r.direction})</span>
                      <span className="font-mono-tabular text-[#777B86]">Score {r.score}/100</span>
                    </div>
                    <div className="text-[11px] text-red-600 dark:text-red-400 mt-1">{r.reasons[0]}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Selected Stock Deep 7-Tab Workstation */}
      {analyzeError && (
        <div className="p-4 rounded-[16px] border border-red-200 dark:border-red-500/30 text-xs text-red-700 dark:text-red-400">
          {analyzeError}
        </div>
      )}

      {analyzing && !selectedSetup && (
        <div className="steep-panel p-8 text-center text-xs text-[#777B86]">
          Evaluating 7 timeframes, 10 strategies, 26 patterns, Volume Profile &amp; dual scoring for {activeSymbol}...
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
                <span className={`px-3 py-1 rounded-full text-xs font-medium ${selectedSetup.direction === 'BUY' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : selectedSetup.direction === 'SELL' ? 'bg-red-500/15 text-red-700 dark:text-red-300' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'}`}>
                  {selectedSetup.direction} · {selectedSetup.primaryStrategyLabel} · {selectedSetup.intradayScore}/100 ({selectedSetup.classification})
                </span>
              </div>
              <p className="text-[11px] font-mono-tabular text-[#777B86] dark:text-[#898989] mt-1">
                CMP ₹{selectedSetup.cmp} · Signal: {selectedSetup.signalGeneratedAtIst} · Expires: {selectedSetup.signalExpiresAtIst} · Execution: {selectedSetup.executionStatus}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => onOpenChart(selectedSetup.symbol)} className="steep-pill-ghost px-3.5 py-2 text-xs">
                <BarChart2 className="w-3.5 h-3.5" /> Full Chart
              </button>
              <button type="button" onClick={() => void openPaperOrder(selectedSetup)} className="steep-pill-primary px-4 py-2 text-xs font-medium">
                <Target className="w-3.5 h-3.5" /> Execute Paper Trade
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['overview', 'Overview & 7-Method Trailing SL'],
                ['chart_tf_patterns', 'Chart, 7-Timeframe & 26 Patterns'],
                ['indicators_flow_fno', '21 Indicators, Volume Profile, Depth & F&O'],
                ['ai_explain', 'AI Explainability'],
                ['risk_exits_alerts', 'Capital Manager, Exits & Alerts'],
                ['replay_paper_journal', 'Market Replay, Paper Sim & Journal'],
                ['backtester', 'Intraday Backtester'],
              ] as Array<[IntradayTabId, string]>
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
            <div className="space-y-5 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 font-mono-tabular">
                <div className="steep-surface p-3"><div className="font-sans text-[10px] text-[#777B86]">Entry Range</div><div className="font-semibold">₹{selectedSetup.entryRange.low}–₹{selectedSetup.entryRange.high}</div></div>
                <div className="steep-surface p-3"><div className="font-sans text-[10px] text-[#777B86]">Target 1</div><div className="font-semibold text-emerald-500">₹{selectedSetup.target1}</div></div>
                <div className="steep-surface p-3"><div className="font-sans text-[10px] text-[#777B86]">Target 2</div><div className="font-semibold text-emerald-500">₹{selectedSetup.target2}</div></div>
                <div className="steep-surface p-3"><div className="font-sans text-[10px] text-[#777B86]">Target 3</div><div className="font-semibold text-emerald-500">₹{selectedSetup.target3}</div></div>
                <div className="steep-surface p-3"><div className="font-sans text-[10px] text-[#777B86]">Stop-Loss</div><div className="font-semibold text-red-500">₹{selectedSetup.stopLoss}</div></div>
                <div className="steep-surface p-3"><div className="font-sans text-[10px] text-[#777B86]">Trail SL ({selectedSetup.trailingMethod})</div><div className="font-semibold text-amber-500">₹{selectedSetup.trailingStopLoss}</div></div>
                <div className="steep-surface p-3"><div className="font-sans text-[10px] text-[#777B86]">Net Return (T2)</div><div className="font-semibold text-emerald-500">{selectedSetup.expectedNetReturnPct}% (Costs {selectedSetup.estimatedChargesPct}%)</div></div>
                <div className="steep-surface p-3"><div className="font-sans text-[10px] text-[#777B86]">R:R Ratio</div><div className="font-semibold">1:{selectedSetup.rewardToRisk}</div></div>
              </div>

              {selectedSetup.exclusionReasons.length > 0 && (
                <div className="p-3.5 rounded-[14px] border border-red-200 dark:border-red-500/30 bg-red-50/50 dark:bg-red-950/20 space-y-1">
                  <div className="font-medium text-red-700 dark:text-red-300">Screener &amp; Hard Risk Gates Triggered</div>
                  <ul className="list-disc pl-5 text-red-700 dark:text-red-400">
                    {selectedSetup.exclusionReasons.map((r, i) => <li key={i}>{r}</li>)}
                  </ul>
                </div>
              )}

              {/* 10-Category Bull vs Bear Breakdown */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-2.5">
                {selectedSetup.categoryBreakdown.map((cat) => (
                  <div key={cat.key} className="steep-surface p-3 space-y-1">
                    <div className="font-medium text-[#17191C] dark:text-[#E7E7E7]">{cat.label}</div>
                    <div className="font-mono-tabular text-[11px] flex justify-between">
                      <span className="text-emerald-500">Bull {cat.bullishPoints}</span>
                      <span className="text-red-500">Bear {cat.bearishPoints}</span>
                      <span className="text-[#777B86]">/{cat.effectiveWeight}</span>
                    </div>
                    <div className="text-[10px] text-[#777B86]">{cat.evidence}</div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="steep-surface p-4 space-y-1.5">
                  <div className="font-medium">Detailed Quantitative Reasoning</div>
                  <ul className="list-disc pl-4 text-[#777B86] space-y-1">
                    {selectedSetup.detailedReasoning.map((r, i) => <li key={i}>{r}</li>)}
                  </ul>
                </div>
                <div className="steep-surface p-4 space-y-1.5">
                  <div className="font-medium text-amber-600 dark:text-amber-400">Conflicting Indicators &amp; Limitations</div>
                  <ul className="list-disc pl-4 text-[#777B86] space-y-1">
                    {selectedSetup.conflictingIndicators.length === 0 ? <li>No major conflicts flagged.</li> : selectedSetup.conflictingIndicators.map((c, i) => <li key={i}>{c}</li>)}
                  </ul>
                </div>
                <div className="steep-surface p-4 space-y-1.5">
                  <div className="font-medium text-red-600 dark:text-red-400">Invalidation &amp; Square-Off Rules</div>
                  <ul className="list-disc pl-4 text-[#777B86] space-y-1">
                    {selectedSetup.invalidationConditions.map((c, i) => <li key={i}>{c}</li>)}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'chart_tf_patterns' && (
            <div className="space-y-5 text-xs">
              <ComprehensiveChart symbol={selectedSetup.symbol} height={460} tradeLevelLines={chartLevelLines} />
              <div>
                <div className="font-medium text-sm mb-2">7-Timeframe Alignment (1D → 1m)</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {selectedSetup.multiTimeframe.map((tf) => (
                    <div key={tf.timeframe} className="steep-surface p-3 space-y-1">
                      <div className="flex justify-between font-mono-tabular">
                        <span className="font-semibold uppercase">{tf.timeframe}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#17191C]/5 dark:bg-white/[0.06]">{tf.candleStatus}</span>
                      </div>
                      <div className="font-medium">{tf.trend} · {tf.role}</div>
                      <div className="text-[11px] text-[#777B86]">{tf.summary}</div>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <div className="font-medium text-sm mb-2">Recognized Candlestick &amp; Chart Patterns ({selectedSetup.patterns.length})</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {selectedSetup.patterns.map((p, idx) => (
                    <div key={`${p.id}-${idx}`} className="steep-surface p-3 space-y-1">
                      <div className="flex justify-between font-medium">
                        <span>{p.name} ({p.bias})</span>
                        <span className="font-mono-tabular">Score {p.confidenceScore}/100</span>
                      </div>
                      <div className="text-[11px] text-[#777B86]">{p.definition}</div>
                      <div className="font-mono-tabular text-[11px]">Invalidation ₹{p.invalidationLevel ?? '—'} · Vol Confirmed: {p.volumeConfirmed ? 'Yes' : 'No'}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'indicators_flow_fno' && (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 font-mono-tabular">
                <div className="steep-surface p-4 space-y-1.5">
                  <div className="font-sans font-medium text-sm mb-1.5">Moving Averages &amp; VWAP</div>
                  <div className="flex justify-between"><span>EMA 5 / 9 / 13</span><span>{selectedSetup.technicals.ema.ema5} / {selectedSetup.technicals.ema.ema9} / {selectedSetup.technicals.ema.ema13}</span></div>
                  <div className="flex justify-between"><span>EMA 20 / 50 / 200</span><span>{selectedSetup.technicals.ema.ema20} / {selectedSetup.technicals.ema.ema50} / {selectedSetup.technicals.ema.ema200 ?? 'N/A'}</span></div>
                  <div className="flex justify-between"><span>Session / Anchored VWAP</span><span>₹{selectedSetup.technicals.sessionVwap ?? '—'} / ₹{selectedSetup.technicals.anchoredVwap ?? '—'}</span></div>
                  <div className="flex justify-between"><span>Supertrend (10,3)</span><span>{selectedSetup.technicals.supertrend.direction} · ₹{selectedSetup.technicals.supertrend.value}</span></div>
                </div>
                <div className="steep-surface p-4 space-y-1.5">
                  <div className="font-sans font-medium text-sm mb-1.5">Oscillators &amp; Trend Strength</div>
                  <div className="flex justify-between"><span>RSI(14) / StochRSI K</span><span>{selectedSetup.technicals.rsi14} / {selectedSetup.technicals.stochRsi.k ?? '—'}</span></div>
                  <div className="flex justify-between"><span>ADX(14) (+DI/-DI)</span><span>{selectedSetup.technicals.adx14} (+{selectedSetup.technicals.plusDI}/-{selectedSetup.technicals.minusDI})</span></div>
                  <div className="flex justify-between"><span>ROC(14) / CCI(20)</span><span>{selectedSetup.technicals.roc14 ?? '—'}% / {selectedSetup.technicals.cci20 ?? '—'}</span></div>
                  <div className="flex justify-between"><span>MFI(14) / CMF(20)</span><span>{selectedSetup.technicals.mfi14 ?? '—'} / {selectedSetup.technicals.cmf20 ?? '—'}</span></div>
                </div>
                <div className="steep-surface p-4 space-y-1.5">
                  <div className="font-sans font-medium text-sm mb-1.5">Volume Profile &amp; Fibonacci</div>
                  <div className="flex justify-between"><span>POC / VAH / VAL</span><span>{selectedSetup.volumeProfile.poc ?? '—'} / {selectedSetup.volumeProfile.vah ?? '—'} / {selectedSetup.volumeProfile.val ?? '—'}</span></div>
                  <div className="text-[10px] font-sans text-[#777B86]">{selectedSetup.volumeProfile.note}</div>
                  {selectedSetup.technicals.fibonacci && (
                    <div className="flex justify-between pt-1"><span>Fib 50% / 61.8% / 1.618x</span><span>{selectedSetup.technicals.fibonacci.ret500} / {selectedSetup.technicals.fibonacci.ret618} / {selectedSetup.technicals.fibonacci.ext1618Bull}</span></div>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="steep-surface p-4 space-y-1.5">
                  <div className="font-medium">Order Flow &amp; Market Depth Imbalance</div>
                  <div className="font-mono-tabular">Imbalance: {selectedSetup.orderFlow.orderBookImbalance ?? 'Unavailable'} · Spread: {selectedSetup.orderFlow.spreadPct ?? '—'}%</div>
                  <div className="text-[11px] text-[#777B86]">{selectedSetup.orderFlow.note}</div>
                </div>
                <div className="steep-surface p-4 space-y-1.5">
                  <div className="font-medium">F&amp;O Open Interest &amp; Verification Status</div>
                  <div className="text-[11px] text-amber-600 dark:text-amber-400">{selectedSetup.fnoConfirmation.note}</div>
                </div>
              </div>
              <MarketDepthPanel depth={selectedSetup.marketDepth} symbol={selectedSetup.symbol} onOpenAngelGuide={onOpenAngelGuide} />
            </div>
          )}

          {activeTab === 'ai_explain' && (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap justify-between items-center gap-3">
                <span className="text-[#777B86]">Grounded explainability across computed technicals, conflicting signals, and verified news.</span>
                <button type="button" onClick={() => void handleRunAiExplain()} disabled={aiLoading} className="steep-pill-primary px-4 py-2 font-medium">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{aiLoading ? 'Synthesizing...' : isAuthenticated ? 'Generate Intraday Explanation' : 'Sign In for AI Explainability'}</span>
                </button>
              </div>
              {aiError && <div className="text-red-500">{aiError}</div>}
              {aiExplain && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {(
                    [
                      ['Why Selected / Rejected', aiExplain.whySelectedOrRejected],
                      ['Direction & Strategy Thesis', aiExplain.directionAndStrategyThesis],
                      ['Higher Timeframe & VWAP Context', aiExplain.higherTimeframeAndVwapContext],
                      ['Conflicting Indicators & Risks', aiExplain.conflictingIndicatorsAndRisks],
                      ['Entry & Target Conditions', aiExplain.entryAndTargetConditions],
                      ['Invalidation & MIS Square-Off Plan', aiExplain.invalidationAndSquareOffPlan],
                    ] as Array<[string, string]>
                  ).map(([t, b]) => (
                    <div key={t} className="steep-surface p-4 space-y-1">
                      <div className="font-medium">{t}</div>
                      <p className="text-[#777B86] dark:text-[#A0A0A0]">{b}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'risk_exits_alerts' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
              <div className="steep-surface p-4 space-y-3">
                <div className="font-medium text-sm">Interactive Capital Manager &amp; Cooldown Controls</div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <label className="space-y-1"><span className="text-[#777B86]">Capital (₹)</span><input type="number" value={capitalInr} onChange={(e) => setCapitalInr(Number(e.target.value))} className="w-full px-2 py-1 rounded bg-white dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" /></label>
                  <label className="space-y-1"><span className="text-[#777B86]">Avail Margin (₹)</span><input type="number" value={availableMarginInr} onChange={(e) => setAvailableMarginInr(Number(e.target.value))} className="w-full px-2 py-1 rounded bg-white dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" /></label>
                  <label className="space-y-1"><span className="text-[#777B86]">Risk/Trade (%)</span><input type="number" step="0.1" value={riskPerTradePct} onChange={(e) => setRiskPerTradePct(Number(e.target.value))} className="w-full px-2 py-1 rounded bg-white dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" /></label>
                  <label className="space-y-1"><span className="text-[#777B86]">Max Daily Loss (%)</span><input type="number" step="0.5" value={maxDailyLossPct} onChange={(e) => setMaxDailyLossPct(Number(e.target.value))} className="w-full px-2 py-1 rounded bg-white dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" /></label>
                  <label className="space-y-1"><span className="text-[#777B86]">Max Daily Trades</span><input type="number" value={maxDailyTrades} onChange={(e) => setMaxDailyTrades(Number(e.target.value))} className="w-full px-2 py-1 rounded bg-white dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" /></label>
                  <label className="space-y-1"><span className="text-[#777B86]">Leverage (1x Default)</span><input type="number" min={1} max={5} value={maxLeverage} onChange={(e) => setMaxLeverage(Number(e.target.value))} className="w-full px-2 py-1 rounded bg-white dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08] font-mono-tabular" /></label>
                </div>
                {riskResult && (
                  <div className="space-y-1 pt-2 border-t border-[#E7E8EA] dark:border-white/[0.06] font-mono-tabular">
                    <div className="flex justify-between"><span>Allowed / Qty</span><span className="font-semibold">{riskResult.allowed ? 'ALLOWED' : 'BLOCKED'} · {riskResult.recommendedQuantity} shares</span></div>
                    <div className="flex justify-between"><span>Risk Budget / Max Risk</span><span>₹{riskResult.riskBudgetInr} / ₹{riskResult.maxRiskLossInr}</span></div>
                    <div className="flex justify-between"><span>MIS Charges + Slippage</span><span>₹{riskResult.totalFrictionInr}</span></div>
                    <div className="flex justify-between text-emerald-500"><span>Projected Net T2 Profit</span><span>₹{riskResult.projectedNetTargetInr} (1:{riskResult.rewardToRiskNet})</span></div>
                    {riskResult.blockedReasons.map((b, i) => <div key={i} className="text-red-500 font-sans">• {b}</div>)}
                  </div>
                )}
              </div>

              <div className="steep-surface p-4 space-y-3">
                <div className="flex justify-between items-center">
                  <span className="font-medium text-sm">Active Exits &amp; Duplicate-Protected Alerts</span>
                  <button
                    type="button"
                    onClick={() => {
                      if (!browserAlertsEnabled && 'Notification' in window) {
                        void Notification.requestPermission();
                      }
                      setBrowserAlertsEnabled((v) => !v);
                    }}
                    className="steep-pill-ghost px-2.5 py-1 text-[11px]"
                  >
                    <Bell className="w-3 h-3" /> Browser Alerts: {browserAlertsEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>
                {exitSignals.map((ex) => (
                  <div key={ex.id} className="p-2.5 rounded-lg bg-white dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.06]">
                    <div className="flex justify-between font-medium"><span>{ex.ticker} ({ex.action})</span><span>Trail SL ₹{ex.updatedTrailingStop}</span></div>
                    <div className="text-[11px] text-[#777B86]">{ex.reason}</div>
                  </div>
                ))}
                <div className="max-h-36 overflow-y-auto space-y-1 pt-2 border-t border-[#E7E8EA] dark:border-white/[0.06]">
                  {alerts.slice(0, 8).map((a) => (
                    <div key={a.dedupeKey} className="text-[11px] text-[#777B86]">[{a.istTime}] {a.message}</div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'replay_paper_journal' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
              <div className="steep-surface p-4 space-y-3">
                <div className="flex justify-between items-center">
                  <div className="font-medium text-sm">Market Replay (Zero Look-Ahead)</div>
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={() => setReplayPlaying((p) => !p)} className="steep-pill-primary px-3 py-1 text-[11px]">
                      {replayPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                      {replayPlaying ? 'Pause' : 'Play'}
                    </button>
                    <button type="button" onClick={() => setReplayIndex((i) => Math.min(selectedSetup.intradayCandles.length - 1, i + 1))} className="steep-pill-ghost px-2.5 py-1 text-[11px]">
                      <SkipForward className="w-3 h-3" /> Step
                    </button>
                    <select value={replaySpeedMs} onChange={(e) => setReplaySpeedMs(Number(e.target.value))} className="px-2 py-1 rounded bg-white dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08]">
                      <option value={1200}>1x</option>
                      <option value={600}>2x</option>
                      <option value={250}>5x</option>
                    </select>
                  </div>
                </div>
                {replayBar ? (
                  <div className="p-3 rounded-lg bg-white dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.06] font-mono-tabular space-y-1">
                    <div>Bar {replayIndex + 1} / {selectedSetup.intradayCandles.length} · {new Date(replayBar.timestamp).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</div>
                    <div>O ₹{replayBar.open} · H ₹{replayBar.high} · L ₹{replayBar.low} · C ₹{replayBar.close} · Vol {replayBar.volume.toLocaleString('en-IN')}</div>
                  </div>
                ) : (
                  <div className="text-[#777B86]">Intraday bars unavailable for replay.</div>
                )}

                <div className="font-medium text-sm pt-2">Paper Trading Simulator ({paperTrades.length})</div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {paperTrades.map((pt) => (
                    <div key={pt.id} className="p-2.5 rounded-lg bg-white dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.06] flex justify-between items-center">
                      <div>
                        <span className="font-medium">{pt.direction} {pt.ticker}</span> × {pt.quantity} @ ₹{pt.entryPrice} ({pt.status})
                      </div>
                      {pt.status === 'OPEN' ? (
                        <button type="button" onClick={() => closePaperOrder(pt.id, selectedSetup.symbol === pt.symbol ? selectedSetup.cmp : pt.entryPrice)} className="steep-pill-ghost px-2.5 py-0.5 text-[10px]">
                          Square Off
                        </button>
                      ) : (
                        <span className={`font-mono-tabular ${(pt.realizedPnlInr ?? 0) >= 0 ? 'text-emerald-500' : 'text-red-500'}`}>
                          {(pt.realizedPnlInr ?? 0) >= 0 ? '+' : ''}₹{pt.realizedPnlInr}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="steep-surface p-4 space-y-3">
                <div className="font-medium text-sm flex items-center gap-1.5"><BookOpen className="w-3.5 h-3.5" /> Daily Trading Journal</div>
                <div className="flex gap-2">
                  <input type="text" placeholder="Execution note, emotion, slippage observation..." value={journalNote} onChange={(e) => setJournalNote(e.target.value)} className="flex-1 px-3 py-1.5 rounded-lg bg-white dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08]" />
                  <button
                    type="button"
                    onClick={() => {
                      if (!journalNote.trim()) return;
                      setJournal((j) => [
                        {
                          id: `jr-${Date.now()}`,
                          dateIst: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
                          symbol: selectedSetup.ticker,
                          strategy: selectedSetup.primaryStrategyLabel,
                          direction: selectedSetup.direction,
                          notes: journalNote.trim(),
                          pnlInr: null,
                        },
                        ...j,
                      ]);
                      setJournalNote('');
                    }}
                    className="steep-pill-primary px-3.5 py-1.5"
                  >
                    Log
                  </button>
                </div>
                <div className="space-y-1.5 max-h-56 overflow-y-auto">
                  {journal.map((j) => (
                    <div key={j.id} className="p-2.5 rounded-lg bg-white dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.06]">
                      <div className="text-[10px] text-[#777B86]">{j.dateIst} · {j.symbol} ({j.direction} / {j.strategy})</div>
                      <div className="mt-0.5">{j.notes}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'backtester' && (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center gap-2.5">
                <select value={btStrategy} onChange={(e) => setBtStrategy(e.target.value as IntradayBacktestRequest['strategy'])} className="px-3 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08]">
                  <option value="ALL">All Strategies Combined</option>
                  <option value="ORB">Strategy A: ORB</option>
                  <option value="VWAP_PULLBACK">Strategy B: VWAP Pullback</option>
                  <option value="EMA_PULLBACK">Strategy C: EMA Pullback</option>
                  <option value="SR_BREAKOUT">Strategy D: S/R Breakout</option>
                  <option value="GAP_STRATEGY">Strategy E: Gap</option>
                  <option value="CPR_PIVOT">Strategy F: CPR &amp; Pivot</option>
                  <option value="BOLLINGER_STRATEGY">Strategy G: Bollinger</option>
                  <option value="MOMENTUM">Strategy H: Momentum</option>
                  <option value="REVERSAL">Strategy I: Reversal</option>
                  <option value="LIQUIDITY_STRUCTURE">Strategy J: Structure</option>
                </select>
                <select value={btInterval} onChange={(e) => setBtInterval(e.target.value as IntradayBacktestRequest['interval'])} className="px-3 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08]">
                  <option value="15m">15m Candles</option>
                  <option value="5m">5m Candles</option>
                  <option value="30m">30m Candles</option>
                  <option value="1h">1h Candles (1y)</option>
                  <option value="1d">1D Candles (3y–5y)</option>
                </select>
                <select value={btRange} onChange={(e) => setBtRange(e.target.value as IntradayBacktestRequest['range'])} className="px-3 py-1.5 rounded-lg bg-[#FAFAFB] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.08]">
                  <option value="1mo">1 Month Intraday</option>
                  <option value="1y">1 Year (Hourly)</option>
                  <option value="3y">3 Years (Daily)</option>
                  <option value="5y">5 Years (Daily)</option>
                </select>
                <button type="button" onClick={() => void handleRunBacktest()} disabled={btLoading} className="steep-pill-primary px-4 py-1.5 font-medium">
                  <Flame className="w-3.5 h-3.5" />
                  <span>{btLoading ? 'Backtesting...' : `Backtest ${selectedSetup.ticker}`}</span>
                </button>
              </div>
              {btError && <div className="text-red-500">{btError}</div>}
              {btResult && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 font-mono-tabular">
                    <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Trades (IS/OOS)</div><div className="font-semibold">{btResult.totalTrades} ({btResult.inSampleTrades}/{btResult.outOfSampleTrades})</div></div>
                    <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Win Rate</div><div className="font-semibold">{btResult.winRatePct}%</div></div>
                    <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Net Profit</div><div className="font-semibold">₹{btResult.netProfitInr.toLocaleString('en-IN')}</div></div>
                    <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Max DD</div><div className="font-semibold text-red-500">{btResult.maxDrawdownPct}%</div></div>
                    <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Sharpe / Sortino</div><div className="font-semibold">{btResult.sharpeRatio} / {btResult.sortinoRatio}</div></div>
                    <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Profit Factor</div><div className="font-semibold">{btResult.profitFactor}</div></div>
                    <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Long / Short WR</div><div className="font-semibold">{btResult.longVsShort.longWinRatePct}% / {btResult.longVsShort.shortWinRatePct}%</div></div>
                    <div className="steep-surface p-3"><div className="text-[10px] text-[#777B86]">Costs % Gross</div><div className="font-semibold">{btResult.costsPctOfGrossProfit ?? '—'}%</div></div>
                  </div>
                  <div className="text-[11px] text-[#777B86]">{btResult.disclaimer}</div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
