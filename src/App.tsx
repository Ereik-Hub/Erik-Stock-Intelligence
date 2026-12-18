import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  BarChart3,
  BookOpen,
  Briefcase,
  Calculator,
  Clock,
  Compass,
  FileSearch,
  Filter,
  History,
  Landmark,
  Layers,
  Menu,
  Moon,
  Newspaper,
  Radio,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  TrendingUp,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { AngelOneConnectionPanel } from './components/AngelOnePanels.tsx';
import type { HorizonScannerFilters } from './components/HorizonScannerPanel.tsx';
import { QuickChartDrawer } from './components/QuickChartDrawer.tsx';
import { auth, logOut, signInWithGoogle } from './lib/firebase.ts';
import {
  addPortfolioPosition,
  ensureUserProfile,
  listResearchReports,
  saveResearchReport,
  type StoredResearchReport,
  type StoredUserProfile,
} from './lib/firestoreStore.ts';
import type {
  AngelOneStatusSummary,
  Candle,
  FundamentalMetrics,
  HorizonId,
  HorizonResearchReport,
  HorizonScanResponse,
  HorizonScanSetupRow,
  IndexSnapshot,
  MarketDepthSnapshot,
  QuoteSnapshot,
  SectorRotationRow,
  StockUniverseItem,
  TechnicalSummary,
  UserRole,
} from './shared/types.ts';
import { normalizeIndianSymbol } from './shared/universe.ts';
import {
  AiResearchAssistantView,
  FundamentalAnalysisView,
  HorizonEngineView,
  StockScreenerView,
  TechnicalAnalysisView,
} from './views/DeepAnalysisViews.tsx';
import {
  InstitutionalTrackerView,
  LiveMarketDashboardView,
  SectorRotationView,
  VerifiedNewsView,
} from './views/MarketPulseViews.tsx';
import {
  BacktestingView,
  GovernanceAndDocsView,
  PerformanceTrackerView,
  RiskSizingView,
  WatchlistPortfolioAlertsView,
} from './views/QuantAndTrackingViews.tsx';

type ModuleId =
  | 'live_market'
  | 'intraday'
  | 'btst'
  | 'swing'
  | 'short_term'
  | 'long_term'
  | 'multibagger'
  | 'technicals'
  | 'fundamentals'
  | 'sector_rotation'
  | 'fii_dii'
  | 'news'
  | 'screener'
  | 'ai_assistant'
  | 'backtesting'
  | 'risk_sizing'
  | 'portfolio'
  | 'track_record'
  | 'governance'
  | 'angel_one';

const NAV_GROUPS: Array<{
  group: string;
  items: Array<{ id: ModuleId; label: string; icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    group: 'Market Pulse',
    items: [
      { id: 'live_market', label: 'Live Market', icon: Activity },
      { id: 'angel_one', label: 'Angel One Live API', icon: Radio },
      { id: 'sector_rotation', label: 'Sector Rotation', icon: Compass },
      { id: 'fii_dii', label: 'FII / DII Flows', icon: Landmark },
      { id: 'news', label: 'Verified News', icon: Newspaper },
    ],
  },
  {
    group: 'Horizon Engines',
    items: [
      { id: 'intraday', label: 'Intraday Engine', icon: Clock },
      { id: 'btst', label: 'BTST Engine', icon: TrendingUp },
      { id: 'swing', label: 'Swing Trading', icon: BarChart3 },
      { id: 'short_term', label: 'Short-Term', icon: Layers },
      { id: 'long_term', label: 'Long-Term', icon: BookOpen },
      { id: 'multibagger', label: 'Multibagger Finder', icon: Sparkles },
    ],
  },
  {
    group: 'Deep Analysis',
    items: [
      { id: 'technicals', label: 'Technical Analysis', icon: Activity },
      { id: 'fundamentals', label: 'Fundamentals', icon: FileSearch },
      { id: 'screener', label: 'Stock Screener', icon: Filter },
      { id: 'ai_assistant', label: 'AI Research Assistant', icon: Sparkles },
    ],
  },
  {
    group: 'Quant & Tracking',
    items: [
      { id: 'backtesting', label: 'Walk-Forward Backtest', icon: History },
      { id: 'risk_sizing', label: 'Risk & Position Sizing', icon: Calculator },
      { id: 'portfolio', label: 'Portfolio & Alerts', icon: Briefcase },
      { id: 'track_record', label: 'Track Record', icon: History },
      { id: 'governance', label: 'Governance & API', icon: ShieldCheck },
    ],
  },
];

const HORIZON_MODULES: HorizonId[] = [
  'intraday',
  'btst',
  'swing',
  'short_term',
  'long_term',
  'multibagger',
];

function AppShell() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem('erik_theme');
    return saved ? saved === 'dark' : true;
  });

  const [activeModule, setActiveModule] = useState<ModuleId>('live_market');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Auth & Profile
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<StoredUserProfile | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  // Active Equity State
  const [symbolInput, setSymbolInput] = useState('RELIANCE');
  const [exchangePref, setExchangePref] = useState<'NSE' | 'BSE'>('NSE');
  const [activeSymbol, setActiveSymbol] = useState('RELIANCE.NS');
  const [bundleLoading, setBundleLoading] = useState(false);
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [activeQuote, setActiveQuote] = useState<QuoteSnapshot | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [intradayCandles, setIntradayCandles] = useState<Candle[]>([]);
  const [technicals, setTechnicals] = useState<TechnicalSummary | null>(null);
  const [fundamentals, setFundamentals] = useState<FundamentalMetrics | null>(null);
  const [marketDepth, setMarketDepth] = useState<MarketDepthSnapshot | null>(null);

  // Universal NSE/BSE Search State
  const [searchResults, setSearchResults] = useState<StockUniverseItem[]>([]);
  const [searchIndexedTotal, setSearchIndexedTotal] = useState<number>(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  // Real-Time Polling & Live Chart Drawer Control
  const [liveSyncEnabled, setLiveSyncEnabled] = useState(true);
  const [chartDrawerSymbol, setChartDrawerSymbol] = useState<string | null>(null);
  const liveTickInFlightRef = useRef(false);
  const overviewInFlightRef = useRef(false);

  // Angel One SmartAPI Gateway State
  const [angelStatus, setAngelStatus] = useState<AngelOneStatusSummary | null>(null);
  const [angelLoading, setAngelLoading] = useState(false);

  // Market Overview
  const [overview, setOverview] = useState<{
    indices: IndexSnapshot[];
    sectors: SectorRotationRow[];
    universeStats?: { totalIndexed: number; nseCount: number; bseCount: number };
    fetchedAt: string;
  } | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  // Horizon Engine Report & Full-Universe Scanner
  const [horizonReport, setHorizonReport] = useState<HorizonResearchReport | null>(null);
  const [horizonLoading, setHorizonLoading] = useState(false);
  const [horizonError, setHorizonError] = useState<string | null>(null);
  const [simulateStale, setSimulateStale] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishedMsg, setPublishedMsg] = useState<string | null>(null);

  const [horizonScans, setHorizonScans] = useState<Partial<Record<HorizonId, HorizonScanResponse>>>({});
  const [scanFilters, setScanFilters] = useState<HorizonScannerFilters>({
    query: '',
    exchange: 'ALL',
    sector: 'ALL',
    minScore: '58',
    minRewardToRisk: '1.5',
    approvedOnly: true,
  });
  const [horizonScanning, setHorizonScanning] = useState(false);
  const [scanningNextBatch, setScanningNextBatch] = useState(false);
  const [horizonScanError, setHorizonScanError] = useState<string | null>(null);

  // Risk prefill
  const [riskPrefill, setRiskPrefill] = useState<{
    entry?: number;
    stop?: number;
    target?: number;
  }>({});

  // Track Record
  const [trackReports, setTrackReports] = useState<StoredResearchReport[]>([]);

  // Apply Dark/Light theme class cleanly on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem('erik_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  // Auth subscription
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setAuthUser(u);
      if (u) {
        try {
          const prof = await ensureUserProfile(u);
          setProfile(prof);
        } catch (err) {
          console.error(err);
        }
      } else {
        setProfile(null);
      }
    });
    return unsub;
  }, []);

  const handleResyncProfile = useCallback(async () => {
    if (!authUser) return;
    try {
      const prof = await ensureUserProfile(authUser);
      setProfile(prof);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to re-sync user profile.');
    }
  }, [authUser]);

  const effectiveRole: UserRole =
    profile?.role ??
    (authUser?.emailVerified && authUser.email?.trim().toLowerCase() === 'jollycharacter4@gmail.com'
      ? 'admin'
      : 'viewer');

  const loadMarketOverview = useCallback(async (quiet = false) => {
    if (overviewInFlightRef.current) return;
    overviewInFlightRef.current = true;
    if (!quiet) {
      setOverviewLoading(true);
      setOverviewError(null);
    }
    try {
      const res = await fetch('/api/market/overview');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to fetch market overview.');
      setOverview(json);
    } catch (err) {
      if (!quiet) {
        setOverviewError(err instanceof Error ? err.message : 'Market feed unavailable.');
      }
    } finally {
      overviewInFlightRef.current = false;
      if (!quiet) setOverviewLoading(false);
    }
  }, []);

  const loadAngelStatus = async () => {
    setAngelLoading(true);
    try {
      const res = await fetch('/api/angel/status');
      const json = await res.json();
      if (res.ok) setAngelStatus(json as AngelOneStatusSummary);
    } catch {
      // Keep previous status cleanly if transient error occurs
    } finally {
      setAngelLoading(false);
    }
  };

  const loadStockBundle = async (sym: string) => {
    setBundleLoading(true);
    setBundleError(null);
    try {
      const res = await fetch(`/api/stocks/${encodeURIComponent(sym)}/bundle`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `Failed to load ${sym}`);
      setActiveSymbol(json.quote.symbol);
      setSymbolInput(json.quote.ticker);
      setExchangePref(json.quote.exchange);
      setActiveQuote(json.quote);
      setCandles(json.candles ?? []);
      setIntradayCandles(json.intradayCandles ?? []);
      setTechnicals(json.technicals);
      setFundamentals(json.fundamentals);
      setMarketDepth(json.marketDepth ?? null);
    } catch (err) {
      setBundleError(err instanceof Error ? err.message : 'Unable to fetch stock data.');
    } finally {
      setBundleLoading(false);
    }
  };

  const pollLiveEquityTick = useCallback(async (sym: string) => {
    if (liveTickInFlightRef.current || document.hidden) return;
    liveTickInFlightRef.current = true;
    try {
      const res = await fetch(`/api/stocks/${encodeURIComponent(sym)}/live`);
      if (!res.ok) return;
      const json = (await res.json()) as {
        quote?: QuoteSnapshot;
        latestCandle?: Candle | null;
        marketDepth?: MarketDepthSnapshot | null;
      };
      if (json.quote) {
        const liveQuote = json.quote;
        setActiveQuote((prev) => (prev && prev.symbol !== liveQuote.symbol ? prev : liveQuote));
        setCandles((prev) => {
          if (prev.length === 0) return prev;
          const next = [...prev];
          const tail = next[next.length - 1];
          next[next.length - 1] = {
            ...tail,
            close: liveQuote.price,
            adjClose: liveQuote.price,
            high: Math.max(tail.high, liveQuote.dayHigh || liveQuote.price),
            low: Math.min(tail.low, liveQuote.dayLow || liveQuote.price),
            volume: Math.max(tail.volume, liveQuote.volume || tail.volume),
          };
          return next;
        });
        if (json.latestCandle) {
          const tickBar = json.latestCandle;
          setIntradayCandles((prev) => {
            if (prev.length === 0) return prev;
            const next = [...prev];
            const tail = next[next.length - 1];
            next[next.length - 1] = {
              ...tail,
              close: tickBar.close,
              adjClose: tickBar.adjClose,
              high: Math.max(tail.high, tickBar.high),
              low: Math.min(tail.low, tickBar.low),
              volume: Math.max(tail.volume, tickBar.volume),
            };
            return next;
          });
        }
      }
      if (json.marketDepth !== undefined) {
        setMarketDepth(json.marketDepth);
      }
    } catch {
      // Keep last known live snapshot on transient poll drop
    } finally {
      liveTickInFlightRef.current = false;
    }
  }, []);

  const loadHorizonAnalysis = async (sym: string, horizon: HorizonId, forceStale = simulateStale) => {
    setHorizonLoading(true);
    setHorizonError(null);
    setPublishedMsg(null);
    try {
      const res = await fetch('/api/analysis/horizon', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: sym, horizon, simulateStaleReject: forceStale }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Horizon evaluation failed.');
      setHorizonReport(json.report);
      setActiveQuote(json.quote);
      setTechnicals(json.technicals);
      setFundamentals(json.fundamentals);
      setMarketDepth(json.marketDepth ?? null);
    } catch (err) {
      setHorizonError(err instanceof Error ? err.message : 'Unable to evaluate horizon.');
    } finally {
      setHorizonLoading(false);
    }
  };

  const runHorizonScan = async (
    horizon: HorizonId,
    options: { appendNextBatch?: boolean; overrideFilters?: HorizonScannerFilters } = {},
  ) => {
    const activeFilters = options.overrideFilters ?? scanFilters;
    const prev = horizonScans[horizon];
    const append = Boolean(options.appendNextBatch && prev && prev.nextOffset !== null);
    const offset = append && prev?.nextOffset != null ? prev.nextOffset : 0;

    setHorizonScanning(true);
    setScanningNextBatch(append);
    setHorizonScanError(null);
    try {
      const res = await fetch('/api/horizons/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          horizon,
          query: activeFilters.query,
          exchange: activeFilters.exchange,
          sector: activeFilters.sector,
          minScore: activeFilters.minScore === '' ? 58 : Number(activeFilters.minScore),
          minRewardToRisk:
            activeFilters.minRewardToRisk === '' ? 1.5 : Number(activeFilters.minRewardToRisk),
          approvedOnly: activeFilters.approvedOnly,
          offset,
          limit: 20,
        }),
      });
      const json = (await res.json()) as HorizonScanResponse & { error?: string };
      if (!res.ok) throw new Error(json.error || 'Horizon universe scan failed.');

      setHorizonScans((curr) => {
        const existing = curr[horizon];
        if (!append || !existing) {
          return { ...curr, [horizon]: json };
        }
        const bySym = new Map<string, HorizonScanSetupRow>();
        for (const r of existing.items) bySym.set(r.symbol, r);
        for (const r of json.items) bySym.set(r.symbol, r);
        const merged = Array.from(bySym.values()).sort((a, b) => {
          const aApp = a.gateStatus === 'APPROVED' ? 1 : 0;
          const bApp = b.gateStatus === 'APPROVED' ? 1 : 0;
          if (bApp !== aApp) return bApp - aApp;
          if (b.researchScore !== a.researchScore) return b.researchScore - a.researchScore;
          return b.rewardToRisk - a.rewardToRisk;
        });
        return {
          ...curr,
          [horizon]: {
            ...json,
            scannedCount: existing.scannedCount + json.scannedCount,
            qualifiedCount: merged.length,
            items: merged,
          },
        };
      });
    } catch (err) {
      setHorizonScanError(err instanceof Error ? err.message : 'Unable to scan universe.');
    } finally {
      setHorizonScanning(false);
      setScanningNextBatch(false);
    }
  };

  const loadTrackRecord = () => {
    listResearchReports()
      .then(setTrackReports)
      .catch(() => {});
  };

  useEffect(() => {
    loadMarketOverview();
    loadAngelStatus();
    loadStockBundle('RELIANCE.NS');
    loadTrackRecord();
  }, [loadMarketOverview]);

  // Debounced search across all indexed NSE & BSE stocks
  useEffect(() => {
    const q = symbolInput.trim();
    if (!searchOpen && q.length === 0) return;

    const timer = window.setTimeout(async () => {
      setSearchLoading(true);
      try {
        const res = await fetch(`/api/stocks/search?q=${encodeURIComponent(q)}&exchange=ALL`);
        if (!res.ok) return;
        const json = (await res.json()) as { items?: StockUniverseItem[]; totalIndexed?: number };
        setSearchResults(json.items ?? []);
        if (typeof json.totalIndexed === 'number') setSearchIndexedTotal(json.totalIndexed);
      } catch {
        // Ignore transient autocomplete network errors
      } finally {
        setSearchLoading(false);
      }
    }, 180);

    return () => window.clearTimeout(timer);
  }, [symbolInput, searchOpen]);

  // Close search autocomplete dropdown on outside click
  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, []);

  // Fast 3-second real-time equity LTP & order depth polling
  useEffect(() => {
    if (!liveSyncEnabled || !activeSymbol) return;
    const id = window.setInterval(() => {
      pollLiveEquityTick(activeSymbol);
    }, 3_000);
    return () => window.clearInterval(id);
  }, [liveSyncEnabled, activeSymbol, pollLiveEquityTick]);

  // 15-second benchmark indices & sector rotation refresh
  useEffect(() => {
    if (!liveSyncEnabled) return;
    if (activeModule !== 'live_market' && activeModule !== 'sector_rotation') return;
    const id = window.setInterval(() => {
      if (!document.hidden) loadMarketOverview(true);
    }, 15_000);
    return () => window.clearInterval(id);
  }, [liveSyncEnabled, activeModule, loadMarketOverview]);

  useEffect(() => {
    if (HORIZON_MODULES.includes(activeModule as HorizonId)) {
      const h = activeModule as HorizonId;
      loadHorizonAnalysis(activeSymbol, h, simulateStale);
    }
  }, [activeModule, activeSymbol, simulateStale]);

  useEffect(() => {
    if (HORIZON_MODULES.includes(activeModule as HorizonId)) {
      const h = activeModule as HorizonId;
      if (!horizonScans[h]) {
        runHorizonScan(h);
      }
    }
  }, [activeModule]);

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
    }
  };

  const handleSymbolSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSearchOpen(false);
    const cleaned = symbolInput.trim().toUpperCase();
    const sym = /^\d{5,7}$/.test(cleaned) ? cleaned : normalizeIndianSymbol(cleaned, exchangePref);
    loadStockBundle(sym);
  };

  const handleSelectSymbolFromChild = (sym: string) => {
    setSearchOpen(false);
    setSymbolInput(sym.replace(/\.(NS|BO)$/i, ''));
    setExchangePref(sym.endsWith('.BO') ? 'BSE' : 'NSE');
    loadStockBundle(sym);
  };

  const openQuickChart = useCallback((sym: string) => {
    setSearchOpen(false);
    setChartDrawerSymbol(sym);
  }, []);

  const handlePublishReport = async () => {
    if (!authUser) {
      handleSignIn();
      return;
    }
    if (!horizonReport) return;
    setPublishing(true);
    try {
      await saveResearchReport(authUser.uid, horizonReport);
      setPublishedMsg('Research thesis published to immutable Historical Track Record.');
      loadTrackRecord();
    } finally {
      setPublishing(false);
    }
  };

  const handleOpenPaperTradeFromReport = async () => {
    if (!authUser) {
      handleSignIn();
      return;
    }
    if (!horizonReport) return;
    await addPortfolioPosition(authUser.uid, {
      symbol: horizonReport.symbol,
      exchange: horizonReport.exchange,
      quantity: 10,
      avgEntryPrice: horizonReport.entryPrice,
      stopLoss: horizonReport.stopLoss,
      targetPrice: horizonReport.targetScenarios.base,
      horizon: horizonReport.horizon,
    });
    setPublishedMsg(`Logged 10 ${horizonReport.ticker} paper position to Portfolio.`);
  };

  const handleOpenPaperTradeRow = async (row: HorizonScanSetupRow) => {
    if (!authUser) {
      handleSignIn();
      return;
    }
    await addPortfolioPosition(authUser.uid, {
      symbol: row.symbol,
      exchange: row.exchange,
      quantity: 10,
      avgEntryPrice: row.entryPrice,
      stopLoss: row.stopLoss,
      targetPrice: row.targetBase,
      horizon: row.horizon,
    });
    setPublishedMsg(`Logged 10 ${row.ticker} paper position to Portfolio.`);
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-white dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="lg:hidden p-1.5 rounded-md border border-slate-200 dark:border-slate-800"
            aria-label="Toggle module navigation"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveModule('live_market');
            }}
            className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
          >
            ERIK Stock Intelligence
          </a>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
          <button
            type="button"
            onClick={() => setActiveModule('live_market')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Market
          </button>
          <button
            type="button"
            onClick={() => setActiveModule('swing')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Horizons
          </button>
          <button
            type="button"
            onClick={() => setActiveModule('backtesting')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Quant Lab
          </button>
          <button
            type="button"
            onClick={() => setActiveModule('track_record')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Track Record
          </button>
        </nav>

        <div className="shrink-0">
          {authUser ? (
            <button
              type="button"
              onClick={() => logOut()}
              className="px-3.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              {profile?.displayName ?? authUser.email?.split('@')[0]} · Sign Out
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSignIn}
              className="px-4 py-2 text-xs font-medium bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              Sign In
            </button>
          )}
        </div>
      </header>

      {/* Main Layout: Sidebar + Content */}
      <div className="flex-1 flex relative">
        {/* Sidebar Navigation (250px) */}
        <aside
          className={`${
            mobileMenuOpen ? 'block fixed inset-y-14 left-0 z-20 w-64 shadow-xl' : 'hidden'
          } lg:block lg:w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-y-auto`}
        >
          <div className="p-4 space-y-5">
            {NAV_GROUPS.map((g) => (
              <div key={g.group}>
                <div className="px-2.5 pb-1.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                  {g.group}
                </div>
                <div className="space-y-0.5">
                  {g.items.map((item) => {
                    const Icon = item.icon;
                    const active = activeModule === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveModule(item.id);
                          setMobileMenuOpen(false);
                        }}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-xs font-medium rounded-md transition-colors text-left ${
                          active
                            ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-400'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </aside>

        {/* Main Viewport */}
        <main className="flex-1 min-w-0 flex flex-col">
          {/* Workspace Control Toolbar */}
          <div className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-4">
            <form onSubmit={handleSymbolSubmit} className="flex flex-wrap items-center gap-2">
              <div className="relative" ref={searchBoxRef}>
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={symbolInput}
                  onFocus={() => setSearchOpen(true)}
                  onChange={(e) => {
                    setSymbolInput(e.target.value);
                    setSearchOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setSearchOpen(false);
                  }}
                  placeholder="Search all NSE/BSE stocks or BSE code..."
                  aria-label="Search NSE or BSE listed stocks"
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 font-mono-tabular w-64 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                {searchOpen && (
                  <div className="absolute left-0 top-full mt-1.5 w-80 sm:w-96 max-h-80 overflow-y-auto bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl z-40">
                    <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
                      <span>
                        {searchLoading
                          ? 'Searching all exchanges...'
                          : `${searchResults.length} matches${
                              searchIndexedTotal > 0 ? ` · ${searchIndexedTotal.toLocaleString('en-IN')} NSE/BSE indexed` : ''
                            }`}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSearchOpen(false)}
                        className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        Close
                      </button>
                    </div>
                    {searchResults.length === 0 ? (
                      <div className="p-4 text-xs text-slate-500">
                        {searchLoading ? 'Querying NSE & BSE master catalogs...' : 'No exact local match; press Enter to query exchange directly.'}
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {searchResults.map((item) => (
                          <div
                            key={item.symbol}
                            className="w-full px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-900 flex items-center justify-between gap-2 text-xs"
                          >
                            <button
                              type="button"
                              onClick={() => handleSelectSymbolFromChild(item.symbol)}
                              className="flex-1 min-w-0 text-left"
                            >
                              <div className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 truncate">
                                {item.ticker}
                                <span className="ml-1.5 font-normal text-slate-400">
                                  · {item.exchange}
                                  {item.scripCode ? ` #${item.scripCode}` : ''}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {item.companyName} · {item.sector}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => openQuickChart(item.symbol)}
                              className="px-2 py-1 text-[11px] font-medium bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-400 rounded hover:bg-blue-100 dark:hover:bg-blue-900/50 whitespace-nowrap shrink-0"
                            >
                              Chart
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
              <div className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md text-xs">
                {(['NSE', 'BSE'] as const).map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => setExchangePref(ex)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                      exchangePref === ex
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    {ex}
                  </button>
                ))}
              </div>
              <button
                type="submit"
                disabled={bundleLoading}
                className="px-3 py-1.5 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 rounded-md hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
              >
                {bundleLoading ? 'Loading...' : 'Load Equity'}
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              {activeQuote && (
                <div className="flex items-center gap-2 font-mono-tabular text-slate-600 dark:text-slate-300">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {activeQuote.symbol}
                  </span>
                  <span>₹{activeQuote.price.toFixed(2)}</span>
                  <span
                    className={
                      activeQuote.change >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-red-700 dark:text-red-400'
                    }
                  >
                    ({activeQuote.change >= 0 ? '+' : ''}
                    {activeQuote.changePct.toFixed(2)}%)
                  </span>
                </div>
              )}

              <button
                type="button"
                onClick={() => openQuickChart(activeSymbol)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white rounded-md font-medium whitespace-nowrap"
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>Live Chart</span>
              </button>

              <button
                type="button"
                onClick={() => setLiveSyncEnabled((v) => !v)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    liveSyncEnabled ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                  }`}
                />
                <span>{liveSyncEnabled ? 'Live 3s: On' : 'Live 3s: Paused'}</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveModule('angel_one')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Radio
                  className={`w-3.5 h-3.5 ${
                    angelStatus?.connected ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                  }`}
                />
                <span>{angelStatus?.connected ? 'Angel One Live' : 'Connect Angel One'}</span>
              </button>

              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                aria-label="Toggle dark and light theme"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                <span>{darkMode ? 'Light' : 'Dark'}</span>
              </button>
            </div>
          </div>

          {/* Alerts / Errors */}
          {(bundleError || authError) && (
            <div className="mx-4 sm:mx-6 mt-4 p-3 border border-red-200 dark:border-red-900 rounded-md bg-red-50/70 dark:bg-red-950/20 text-xs text-red-700 dark:text-red-400">
              {bundleError || authError}
            </div>
          )}

          {/* Active Module Content */}
          <div className="flex-1 p-4 sm:p-6 max-w-[1360px] w-full mx-auto">
            {activeModule === 'live_market' && (
              <LiveMarketDashboardView
                overview={overview}
                overviewLoading={overviewLoading}
                overviewError={overviewError}
                onRefreshOverview={() => loadMarketOverview(false)}
                activeQuote={activeQuote}
                marketDepth={marketDepth}
                angelConnected={Boolean(angelStatus?.connected)}
                onSelectSymbol={handleSelectSymbolFromChild}
                onOpenChart={openQuickChart}
                onNavigateModule={(m) => setActiveModule(m as ModuleId)}
              />
            )}

            {activeModule === 'angel_one' && (
              <AngelOneConnectionPanel
                status={angelStatus}
                loading={angelLoading}
                userRole={effectiveRole}
                userEmail={authUser?.email ?? profile?.email ?? null}
                isSignedIn={Boolean(authUser)}
                onSignIn={handleSignIn}
                onResyncProfile={handleResyncProfile}
                onStatusUpdated={setAngelStatus}
                onRefreshStatus={loadAngelStatus}
                onRefreshActiveStock={() => loadStockBundle(activeSymbol)}
              />
            )}

            {HORIZON_MODULES.includes(activeModule as HorizonId) && (
              <HorizonEngineView
                horizon={activeModule as HorizonId}
                activeSymbol={activeSymbol}
                report={horizonReport}
                loading={horizonLoading}
                error={horizonError}
                simulateStale={simulateStale}
                onToggleSimulateStale={setSimulateStale}
                onRerun={() => loadHorizonAnalysis(activeSymbol, activeModule as HorizonId, simulateStale)}
                onPublishToTracker={handlePublishReport}
                onSendToRiskSizer={() => {
                  if (horizonReport) {
                    setRiskPrefill({
                      entry: horizonReport.entryPrice,
                      stop: horizonReport.stopLoss,
                      target: horizonReport.targetScenarios.base,
                    });
                    setActiveModule('risk_sizing');
                  }
                }}
                onOpenPaperTrade={handleOpenPaperTradeFromReport}
                publishing={publishing}
                publishedMessage={publishedMsg}
                scanResult={horizonScans[activeModule as HorizonId] ?? null}
                scanning={horizonScanning}
                scanningNextBatch={scanningNextBatch}
                scanError={horizonScanError}
                scanFilters={scanFilters}
                onChangeScanFilters={setScanFilters}
                onRunScan={(appendNextBatch) =>
                  runHorizonScan(activeModule as HorizonId, { appendNextBatch })
                }
                onResetScanFiltersAndRun={() => {
                  const relaxed: HorizonScannerFilters = {
                    ...scanFilters,
                    minScore: '0',
                    minRewardToRisk: '0',
                    approvedOnly: false,
                  };
                  setScanFilters(relaxed);
                  runHorizonScan(activeModule as HorizonId, { overrideFilters: relaxed });
                }}
                onSelectSymbol={handleSelectSymbolFromChild}
                onOpenChart={openQuickChart}
                onSendRowToRiskSizer={(row) => {
                  handleSelectSymbolFromChild(row.symbol);
                  setRiskPrefill({
                    entry: row.entryPrice,
                    stop: row.stopLoss,
                    target: row.targetBase,
                  });
                  setActiveModule('risk_sizing');
                }}
                onOpenPaperTradeRow={handleOpenPaperTradeRow}
              />
            )}

            {activeModule === 'technicals' && (
              <TechnicalAnalysisView
                quote={activeQuote}
                candles={candles}
                intradayCandles={intradayCandles}
                technicals={technicals}
                marketDepth={marketDepth}
                liveSyncEnabled={liveSyncEnabled}
                onToggleLiveSync={() => setLiveSyncEnabled((v) => !v)}
                onOpenAngelGuide={() => setActiveModule('angel_one')}
              />
            )}

            {activeModule === 'fundamentals' && (
              <FundamentalAnalysisView quote={activeQuote} fundamentals={fundamentals} />
            )}

            {activeModule === 'sector_rotation' && (
              <SectorRotationView
                sectors={overview?.sectors ?? []}
                loading={overviewLoading}
                onRefresh={loadMarketOverview}
              />
            )}

            {activeModule === 'fii_dii' && <InstitutionalTrackerView />}

            {activeModule === 'news' && <VerifiedNewsView activeTicker={activeQuote?.ticker} />}

            {activeModule === 'screener' && (
              <StockScreenerView
                onSelectSymbol={(sym) => {
                  handleSelectSymbolFromChild(sym);
                  setActiveModule('swing');
                }}
                onOpenChart={openQuickChart}
              />
            )}

            {activeModule === 'ai_assistant' && (
              <AiResearchAssistantView
                activeSymbol={activeSymbol}
                activeHorizon="swing"
                isSignedIn={Boolean(authUser)}
                onSignIn={handleSignIn}
              />
            )}

            {activeModule === 'backtesting' && (
              <BacktestingView activeSymbol={activeSymbol} userUid={authUser?.uid ?? null} />
            )}

            {activeModule === 'risk_sizing' && (
              <RiskSizingView
                quote={activeQuote}
                technicals={technicals}
                prefillEntry={riskPrefill.entry}
                prefillStop={riskPrefill.stop}
                prefillTarget={riskPrefill.target}
              />
            )}

            {activeModule === 'portfolio' && (
              <WatchlistPortfolioAlertsView
                userUid={authUser?.uid ?? null}
                activeQuote={activeQuote}
                onSignIn={handleSignIn}
                onSelectSymbol={(sym) => {
                  handleSelectSymbolFromChild(sym);
                  setActiveModule('technicals');
                }}
                onOpenChart={openQuickChart}
              />
            )}

            {activeModule === 'track_record' && (
              <PerformanceTrackerView
                reports={trackReports}
                userUid={authUser?.uid ?? null}
                onRefresh={loadTrackRecord}
                onOpenChart={openQuickChart}
              />
            )}

            {activeModule === 'governance' && (
              <GovernanceAndDocsView
                userUid={authUser?.uid ?? null}
                userRole={effectiveRole}
              />
            )}
          </div>

          <QuickChartDrawer
            open={chartDrawerSymbol !== null}
            symbol={chartDrawerSymbol ?? activeSymbol}
            initialQuote={activeQuote}
            initialDepth={marketDepth}
            liveSyncEnabled={liveSyncEnabled}
            onToggleLiveSync={() => setLiveSyncEnabled((v) => !v)}
            onClose={() => setChartDrawerSymbol(null)}
            onExpandFullTerminal={(sym) => {
              handleSelectSymbolFromChild(sym);
              setActiveModule('technicals');
            }}
            onOpenAngelGuide={() => setActiveModule('angel_one')}
          />

          <footer className="border-t border-slate-200 dark:border-slate-800 px-6 py-4 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-4">
            <span>ERIK Stock Intelligence · Quantitative NSE & BSE Research Platform</span>
            <span>Research scores are uncalibrated composite metrics, not investment advice or guaranteed return probabilities.</span>
          </footer>
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  );
}
