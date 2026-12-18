import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  BarChart3,
  BookOpen,
  Briefcase,
  Calculator,
  Check,
  ChevronDown,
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
import { BtstEngineView } from './components/BtstEngineView.tsx';
import type { HorizonScannerFilters } from './components/HorizonScannerPanel.tsx';
import { IntradayEngineView } from './components/IntradayEngineView.tsx';
import { QuickChartDrawer } from './components/QuickChartDrawer.tsx';
import { SwingEngineView } from './components/SwingEngineView.tsx';
import {
  SteepBrandSymbol,
  SteepEditorialClosingAndDirectory,
  SteepEditorialOpening,
} from './components/SteepArtwork.tsx';
import { parseJsonResponse } from './lib/apiClient.ts';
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
  const [openDropdownGroup, setOpenDropdownGroup] = useState<string | null>(null);
  const headerNavRef = useRef<HTMLElement | null>(null);
  const dropdownCloseTimerRef = useRef<number | null>(null);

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
  const workspaceRef = useRef<HTMLDivElement | null>(null);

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
      const json = await parseJsonResponse<{
        indices: IndexSnapshot[];
        sectors: SectorRotationRow[];
        universeStats?: { totalIndexed: number; nseCount: number; bseCount: number };
        fetchedAt: string;
        error?: string;
      }>(res);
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
      const json = await parseJsonResponse<AngelOneStatusSummary>(res);
      if (res.ok) setAngelStatus(json);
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
      const json = await parseJsonResponse<{
        quote: QuoteSnapshot;
        candles?: Candle[];
        intradayCandles?: Candle[];
        technicals: TechnicalSummary;
        fundamentals: FundamentalMetrics;
        marketDepth?: MarketDepthSnapshot | null;
        error?: string;
      }>(res);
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
      const json = await parseJsonResponse<{
        quote?: QuoteSnapshot;
        latestCandle?: Candle | null;
        marketDepth?: MarketDepthSnapshot | null;
      }>(res);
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
      const json = await parseJsonResponse<{
        report: HorizonResearchReport;
        quote: QuoteSnapshot;
        technicals: TechnicalSummary;
        fundamentals: FundamentalMetrics;
        marketDepth?: MarketDepthSnapshot | null;
        error?: string;
      }>(res);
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
      const json = await parseJsonResponse<HorizonScanResponse & { error?: string }>(res);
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
        const json = await parseJsonResponse<{ items?: StockUniverseItem[]; totalIndexed?: number }>(res);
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

  const clearDropdownTimer = useCallback(() => {
    if (dropdownCloseTimerRef.current !== null) {
      window.clearTimeout(dropdownCloseTimerRef.current);
      dropdownCloseTimerRef.current = null;
    }
  }, []);

  const openGroupMenu = useCallback(
    (group: string) => {
      clearDropdownTimer();
      setOpenDropdownGroup(group);
    },
    [clearDropdownTimer],
  );

  const scheduleCloseGroupMenu = useCallback(() => {
    clearDropdownTimer();
    dropdownCloseTimerRef.current = window.setTimeout(() => {
      setOpenDropdownGroup(null);
    }, 140);
  }, [clearDropdownTimer]);

  // Close search autocomplete, top-bar dropdowns, and mobile drawer on outside click or Escape
  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
      if (headerNavRef.current && !headerNavRef.current.contains(e.target as Node)) {
        setOpenDropdownGroup(null);
      }
    };
    const onDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setOpenDropdownGroup(null);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('keydown', onDocKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('keydown', onDocKeyDown);
      clearDropdownTimer();
    };
  }, [clearDropdownTimer]);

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
    if (
      HORIZON_MODULES.includes(activeModule as HorizonId) &&
      activeModule !== 'btst' &&
      activeModule !== 'intraday' &&
      activeModule !== 'swing'
    ) {
      const h = activeModule as HorizonId;
      loadHorizonAnalysis(activeSymbol, h, simulateStale);
    }
  }, [activeModule, activeSymbol, simulateStale]);

  useEffect(() => {
    if (
      HORIZON_MODULES.includes(activeModule as HorizonId) &&
      activeModule !== 'btst' &&
      activeModule !== 'intraday' &&
      activeModule !== 'swing'
    ) {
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

  const navigateWorkspaceModule = useCallback(
    (mod: ModuleId, scrollToWorkspace = false) => {
      setActiveModule(mod);
      setOpenDropdownGroup(null);
      setMobileMenuOpen(false);
      if (scrollToWorkspace) {
        workspaceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [],
  );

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
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#121212] text-[#17191C] dark:text-[#E7E7E7] overflow-x-clip">
      {/* Steep Fixed 64px Frosted Navigation Bar with 4 Section Dropdowns */}
      <header className="fixed top-0 left-0 right-0 z-40 h-16 px-4 sm:px-6 bg-white/85 dark:bg-[#222222]/85 backdrop-blur-[15.6px] border-b border-[#E7E8EA] dark:border-white/[0.05] transition-all duration-500">
        <div className="max-w-[1380px] h-full mx-auto flex items-center justify-between gap-4 lg:gap-6">
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden w-8 h-8 inline-flex items-center justify-center rounded-full border border-[#E7E8EA] dark:border-white/[0.08] bg-white/60 dark:bg-[#1E1E1E]"
              aria-label="Toggle module navigation"
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
            <a
              href="#top"
              onClick={(e) => {
                e.preventDefault();
                setActiveModule('live_market');
                setOpenDropdownGroup(null);
                setMobileMenuOpen(false);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="inline-flex items-center gap-2.5 text-[#17191C] dark:text-[#E7E7E7] whitespace-nowrap shrink-0"
            >
              <SteepBrandSymbol className="w-5 h-5" />
              <span className="font-display text-lg font-normal tracking-tight">
                ERIK Stock Intelligence
              </span>
            </a>
          </div>

          <nav
            ref={headerNavRef}
            aria-label="Workspace sections"
            className="hidden lg:flex items-center gap-1.5 text-[14px] font-normal text-[#777B86] dark:text-[#A0A0A0]"
          >
            {NAV_GROUPS.map((group) => {
              const isOpen = openDropdownGroup === group.group;
              const hasActiveChild = group.items.some((item) => item.id === activeModule);
              return (
                <div
                  key={group.group}
                  className="relative"
                  onMouseEnter={() => openGroupMenu(group.group)}
                  onMouseLeave={scheduleCloseGroupMenu}
                >
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={isOpen}
                    onClick={() => {
                      clearDropdownTimer();
                      setOpenDropdownGroup((prev) => (prev === group.group ? null : group.group));
                    }}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full transition-colors whitespace-nowrap shrink-0 ${
                      hasActiveChild || isOpen
                        ? 'bg-[#17191C]/[0.07] dark:bg-white/[0.09] text-[#17191C] dark:text-[#E7E7E7]'
                        : 'hover:text-[#17191C] dark:hover:text-white'
                    }`}
                  >
                    <span>{group.group}</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 opacity-70 transition-transform duration-150 ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {isOpen && (
                    <div
                      className="absolute left-0 top-full pt-2 z-50"
                      onMouseEnter={() => openGroupMenu(group.group)}
                      onMouseLeave={scheduleCloseGroupMenu}
                    >
                      <div
                        role="menu"
                        aria-label={group.group}
                        className="w-60 p-1.5 rounded-[16px] bg-white dark:bg-[#1A1A1A] border border-[#E7E8EA] dark:border-white/[0.08] shadow-2xl"
                      >
                        <div className="px-3 py-1.5 text-[11px] font-medium text-[#777B86] dark:text-[#898989]">
                          {group.group}
                        </div>
                        <div className="space-y-0.5">
                          {group.items.map((item) => {
                            const Icon = item.icon;
                            const isActive = activeModule === item.id;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                role="menuitem"
                                onClick={() => navigateWorkspaceModule(item.id, true)}
                                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 text-xs font-medium rounded-full transition-colors text-left whitespace-nowrap ${
                                  isActive
                                    ? 'bg-[#17191C] text-white dark:bg-white dark:text-black'
                                    : 'text-[#777B86] dark:text-[#A0A0A0] hover:bg-[#17191C]/[0.05] dark:hover:bg-white/[0.06] hover:text-[#17191C] dark:hover:text-[#E7E7E7]'
                                }`}
                              >
                                <span className="inline-flex items-center gap-2.5 min-w-0">
                                  <Icon className="w-3.5 h-3.5 shrink-0" />
                                  <span className="truncate">{item.label}</span>
                                </span>
                                {isActive && <Check className="w-3.5 h-3.5 shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </nav>

          <div className="shrink-0">
            {authUser ? (
              <button
                type="button"
                onClick={() => logOut()}
                className="steep-pill-ghost h-8 px-3.5 text-[14px] whitespace-nowrap shrink-0"
              >
                {profile?.displayName ?? authUser.email?.split('@')[0]} · Sign Out
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                className="steep-pill-primary h-8 px-4 text-[14px] font-normal whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Collapsible Grouped Mobile & Tablet Navigation Drawer */}
      {mobileMenuOpen && (
        <>
          <div
            aria-hidden="true"
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 top-16 z-30 bg-black/45 backdrop-blur-[2px] lg:hidden"
          />
          <nav
            aria-label="Mobile grouped workspace menu"
            className="fixed top-16 left-0 right-0 z-40 max-h-[calc(100vh-4rem)] overflow-y-auto bg-[#FAFAFB] dark:bg-[#1A1A1A] border-b border-[#E7E8EA] dark:border-white/[0.08] shadow-2xl lg:hidden"
          >
            <div className="max-w-[960px] mx-auto p-5 grid grid-cols-1 sm:grid-cols-2 gap-6">
              {NAV_GROUPS.map((group) => (
                <div key={group.group} className="space-y-1.5">
                  <div className="px-3 pb-1 text-[11px] font-medium text-[#777B86] dark:text-[#898989] border-b border-[#E7E8EA] dark:border-white/[0.05]">
                    {group.group}
                  </div>
                  <div className="space-y-0.5 pt-1">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeModule === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => navigateWorkspaceModule(item.id, true)}
                          className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 text-xs font-medium rounded-full transition-colors text-left ${
                            isActive
                              ? 'bg-[#17191C] text-white dark:bg-white dark:text-black'
                              : 'text-[#777B86] dark:text-[#A0A0A0] hover:bg-[#17191C]/[0.05] dark:hover:bg-white/[0.06] hover:text-[#17191C] dark:hover:text-[#E7E7E7]'
                          }`}
                        >
                          <span className="inline-flex items-center gap-2.5 min-w-0">
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{item.label}</span>
                          </span>
                          {isActive && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </nav>
        </>
      )}

      {/* Fixed Header Offset + Steep Opening Editorial Stage */}
      <div className="pt-16">
        <SteepEditorialOpening
          indexedTotal={overview?.universeStats?.totalIndexed ?? searchIndexedTotal}
          onExploreWorkspace={() =>
            workspaceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }
        />
      </div>

      {/* Main Live Trading Workspace (Full-Width Viewport Without Left Sidebar) */}
      <div id="live-workspace" ref={workspaceRef} className="flex-1 flex flex-col relative scroll-mt-16 overflow-x-clip">
        {/* Main Viewport */}
        <main className="flex-1 min-w-0 flex flex-col overflow-x-hidden">
          {/* Steep Workspace Control Toolbar */}
          <div className="border-b border-[#E7E8EA] dark:border-white/[0.05] bg-[#FAFAFB] dark:bg-[#1A1A1A]">
            <div className="max-w-[1380px] mx-auto w-full px-4 sm:px-8 py-3 flex flex-wrap items-center justify-between gap-4">
              <form onSubmit={handleSymbolSubmit} className="flex flex-wrap items-center gap-2">
              <div className="relative" ref={searchBoxRef}>
                <Search className="w-3.5 h-3.5 text-[#777B86] dark:text-[#898989] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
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
                  className="h-8 pl-8 pr-3 text-xs border border-[#E7E8EA] dark:border-white/[0.08] rounded-full bg-white dark:bg-[#121212] text-[#17191C] dark:text-[#E7E7E7] font-mono-tabular w-64 focus:outline-none focus:ring-1 focus:ring-[#17191C] dark:focus:ring-white/40"
                />
                {searchOpen && (
                  <div className="absolute left-0 top-full mt-2 w-80 sm:w-96 max-h-80 overflow-y-auto bg-white dark:bg-[#1A1A1A] border border-[#E7E8EA] dark:border-white/[0.08] rounded-[16px] shadow-2xl z-40">
                    <div className="px-3.5 py-2 border-b border-[#E7E8EA] dark:border-white/[0.05] flex items-center justify-between text-[11px] text-[#777B86] dark:text-[#898989]">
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
                        className="text-[#777B86] dark:text-[#898989] hover:text-[#17191C] dark:hover:text-[#E7E7E7]"
                      >
                        Close
                      </button>
                    </div>
                    {searchResults.length === 0 ? (
                      <div className="p-4 text-xs text-[#777B86] dark:text-[#898989]">
                        {searchLoading ? 'Querying NSE & BSE master catalogs...' : 'No exact local match; press Enter to query exchange directly.'}
                      </div>
                    ) : (
                      <div className="divide-y divide-[#E7E8EA] dark:divide-white/[0.05]">
                        {searchResults.map((item) => (
                          <div
                            key={item.symbol}
                            className="w-full px-3.5 py-2.5 hover:bg-[#FAFAFB] dark:hover:bg-white/[0.04] flex items-center justify-between gap-2 text-xs"
                          >
                            <button
                              type="button"
                              onClick={() => handleSelectSymbolFromChild(item.symbol)}
                              className="flex-1 min-w-0 text-left"
                            >
                              <div className="font-mono-tabular font-semibold text-[#17191C] dark:text-[#E7E7E7] truncate">
                                {item.ticker}
                                <span className="ml-1.5 font-normal text-[#777B86] dark:text-[#898989]">
                                  · {item.exchange}
                                  {item.scripCode ? ` #${item.scripCode}` : ''}
                                </span>
                              </div>
                              <div className="text-[11px] text-[#777B86] dark:text-[#898989] truncate">
                                {item.companyName} · {item.sector}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => openQuickChart(item.symbol)}
                              className="steep-pill-ghost h-7 px-3 text-[11px] font-medium shrink-0"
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
              <div className="flex items-center p-0.5 bg-[#F2F2F3] dark:bg-[#121212] rounded-full text-xs">
                {(['NSE', 'BSE'] as const).map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => setExchangePref(ex)}
                    className={`px-3 py-1 rounded-full text-[11px] font-medium transition-colors ${
                      exchangePref === ex
                        ? 'bg-[#17191C] text-white dark:bg-white dark:text-black'
                        : 'text-[#777B86] dark:text-[#898989]'
                    }`}
                  >
                    {ex}
                  </button>
                ))}
              </div>
              <button
                type="submit"
                disabled={bundleLoading}
                className="steep-pill-ghost h-8 px-3.5 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
              >
                {bundleLoading ? 'Loading...' : 'Load Equity'}
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              {activeQuote && (
                <div className="flex items-center gap-2 font-mono-tabular text-[#777B86] dark:text-[#A0A0A0] mr-1">
                  <span className="font-semibold text-[#17191C] dark:text-[#E7E7E7]">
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
                className="steep-pill-primary h-8 px-3.5 text-xs font-medium whitespace-nowrap"
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>Live Chart</span>
              </button>

              <button
                type="button"
                onClick={() => setLiveSyncEnabled((v) => !v)}
                className={`steep-pill-ghost h-8 px-3.5 text-xs whitespace-nowrap ${
                  liveSyncEnabled ? 'text-emerald-700 dark:text-emerald-400' : ''
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                <span>{liveSyncEnabled ? 'Live 3s: On' : 'Live 3s: Paused'}</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveModule('angel_one')}
                className="steep-pill-ghost h-8 px-3.5 text-xs whitespace-nowrap"
              >
                <Radio
                  className={`w-3.5 h-3.5 ${
                    angelStatus?.connected ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#777B86] dark:text-[#898989]'
                  }`}
                />
                <span>{angelStatus?.connected ? 'Angel One Live' : 'Connect Angel One'}</span>
              </button>

              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                aria-label="Toggle dark and light theme"
                className="steep-pill-ghost h-8 px-3.5 text-xs whitespace-nowrap"
              >
                {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                <span>{darkMode ? 'Light' : 'Dark'}</span>
              </button>
            </div>
            </div>
          </div>

          {/* Alerts / Errors */}
          {(bundleError || authError) && (
            <div className="mx-auto max-w-[1380px] w-full px-4 sm:px-8 mt-4">
              <div className="p-3.5 border border-red-200 dark:border-red-900/60 rounded-[16px] bg-red-50/70 dark:bg-red-950/20 text-xs text-red-700 dark:text-red-400">
                {bundleError || authError}
              </div>
            </div>
          )}

          {/* Active Module Content */}
          <div className="flex-1 p-4 sm:p-8 max-w-[1380px] w-full mx-auto">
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

            {activeModule === 'btst' && (
              <BtstEngineView
                activeSymbol={activeSymbol}
                isAuthenticated={Boolean(authUser)}
                onSignIn={handleSignIn}
                onSelectSymbol={handleSelectSymbolFromChild}
                onOpenChart={openQuickChart}
                onOpenAngelGuide={() => setActiveModule('angel_one')}
                onAddToPortfolio={async (setup) => {
                  if (!authUser) return;
                  await addPortfolioPosition(authUser.uid, {
                    symbol: setup.symbol,
                    exchange: setup.exchange,
                    quantity: 10,
                    avgEntryPrice: setup.entryRange.ideal,
                    stopLoss: setup.stopLoss,
                    targetPrice: setup.target1,
                    horizon: 'btst',
                  });
                }}
                onSaveThesisReport={async (setup) => {
                  if (!authUser) {
                    handleSignIn();
                    return;
                  }
                  await saveResearchReport(authUser.uid, {
                    symbol: setup.symbol,
                    ticker: setup.ticker,
                    exchange: setup.exchange,
                    companyName: setup.companyName,
                    horizon: 'btst',
                    modelVersion: 'btst-v2.0',
                    researchScore: setup.btstScore,
                    isCalibratedProbability: false,
                    scoreBand:
                      setup.btstScore >= 85
                        ? 'Strong'
                        : setup.btstScore >= 70
                          ? 'Constructive'
                          : setup.btstScore >= 50
                            ? 'Neutral'
                            : 'Weak',
                    gateStatus: setup.eligible ? 'APPROVED' : 'REJECTED_RISK',
                    gateReasons: setup.exclusionReasons,
                    entryCondition: `Buy ₹${setup.entryRange.low}–₹${setup.entryRange.high} (ideal ₹${setup.entryRange.ideal})`,
                    entryPrice: setup.entryRange.ideal,
                    targetScenarios: {
                      conservative: setup.target1,
                      base: setup.target2,
                      stretch: setup.target3,
                    },
                    stopLoss: setup.stopLoss,
                    invalidationLevel: setup.invalidationLevel,
                    holdingPeriod: '1 trading session (BTST T+1)',
                    supportLevels: setup.supportLevels,
                    resistanceLevels: setup.resistanceLevels,
                    rewardToRisk: setup.rewardToRisk,
                    factorBreakdown: setup.categoryBreakdown.map((c) => ({
                      factor: c.label,
                      weightPct: c.effectiveWeight,
                      rawValue: `${c.netScore}/${c.effectiveWeight}`,
                      subscore: c.effectiveWeight > 0 ? Math.round((c.netScore / c.effectiveWeight) * 100) : 0,
                      stance: c.netScore >= c.effectiveWeight * 0.65 ? 'Positive' : c.netScore >= c.effectiveWeight * 0.4 ? 'Neutral' : 'Negative',
                    })),
                    supportingEvidence: setup.setupReasoning,
                    contradictoryEvidence: [...setup.overnightRiskAssessment, ...setup.exclusionReasons],
                    citations: setup.newsAndEvents.items.slice(0, 5).map((n) => ({
                      title: n.headline,
                      url: n.url,
                      source: n.sourceName,
                      publishedAt: n.publishedDate,
                    })),
                    dataTimestamp: setup.dataTimestamp,
                    disclaimer: 'Quantitative BTST research signal only; non-calibrated score.',
                  });
                  listResearchReports().then(setTrackReports).catch(() => {});
                }}
              />
            )}

            {activeModule === 'intraday' && (
              <IntradayEngineView
                activeSymbol={activeSymbol}
                isAuthenticated={Boolean(authUser)}
                onSignIn={handleSignIn}
                onSelectSymbol={handleSelectSymbolFromChild}
                onOpenChart={openQuickChart}
                onOpenAngelGuide={() => setActiveModule('angel_one')}
                onAddToPortfolio={async (setup) => {
                  if (!authUser) return;
                  await addPortfolioPosition(authUser.uid, {
                    symbol: setup.symbol,
                    exchange: setup.exchange,
                    quantity: Math.max(1, setup.recommendedQuantity || 10),
                    avgEntryPrice: setup.entryPrice,
                    stopLoss: setup.stopLoss,
                    targetPrice: setup.target2,
                    horizon: 'intraday',
                  });
                }}
              />
            )}

            {activeModule === 'swing' && (
              <SwingEngineView
                activeSymbol={activeSymbol}
                isAuthenticated={Boolean(authUser)}
                onSignIn={handleSignIn}
                onSelectSymbol={handleSelectSymbolFromChild}
                onOpenChart={openQuickChart}
                onOpenAngelGuide={() => setActiveModule('angel_one')}
                onAddToPortfolio={async (setup, shares) => {
                  if (!authUser) {
                    handleSignIn();
                    return;
                  }
                  await addPortfolioPosition(authUser.uid, {
                    symbol: setup.symbol,
                    exchange: setup.exchange,
                    quantity: Math.max(1, shares || 10),
                    avgEntryPrice: setup.entryRange.ideal,
                    stopLoss: setup.stopLoss,
                    targetPrice: setup.target2,
                    horizon: 'swing',
                  });
                }}
                onSaveThesisReport={async (setup) => {
                  if (!authUser) {
                    handleSignIn();
                    return;
                  }
                  await saveResearchReport(authUser.uid, {
                    symbol: setup.symbol,
                    ticker: setup.ticker,
                    exchange: setup.exchange,
                    companyName: setup.companyName,
                    horizon: 'swing',
                    modelVersion: 'swing-v2.0',
                    researchScore: setup.swingScore,
                    isCalibratedProbability: false,
                    scoreBand:
                      setup.swingScore >= 85
                        ? 'Strong'
                        : setup.swingScore >= 70
                          ? 'Constructive'
                          : setup.swingScore >= 50
                            ? 'Neutral'
                            : 'Weak',
                    gateStatus: setup.eligible ? 'APPROVED' : 'REJECTED_RISK',
                    gateReasons: setup.hardGatesTriggered.length > 0 ? setup.hardGatesTriggered : setup.exclusionReasons,
                    entryCondition: `Buy ₹${setup.entryRange.low}–₹${setup.entryRange.high} (limit ₹${setup.entryModes.limitOrderPrice})`,
                    entryPrice: setup.entryRange.ideal,
                    targetScenarios: {
                      conservative: setup.target1,
                      base: setup.target2,
                      stretch: setup.target3,
                    },
                    stopLoss: setup.stopLoss,
                    invalidationLevel: setup.invalidationLevel,
                    holdingPeriod: setup.holdingBucketLabel,
                    supportLevels: setup.supportLevels,
                    resistanceLevels: setup.resistanceLevels,
                    rewardToRisk: setup.rewardToRisk,
                    factorBreakdown: setup.categoryBreakdown.map((c) => ({
                      factor: c.label,
                      weightPct: c.effectiveWeight,
                      rawValue: c.available ? `${c.netScore}/${c.effectiveWeight}` : 'Unavailable',
                      subscore: c.effectiveWeight > 0 ? Math.round((c.netScore / c.effectiveWeight) * 100) : 0,
                      stance:
                        c.netScore >= c.effectiveWeight * 0.65
                          ? 'Positive'
                          : c.netScore >= c.effectiveWeight * 0.4
                            ? 'Neutral'
                            : 'Negative',
                    })),
                    supportingEvidence: setup.tradeReasoning,
                    contradictoryEvidence: [...setup.conflictingEvidence, ...setup.exclusionReasons],
                    citations: setup.newsItems.slice(0, 5).map((n) => ({
                      title: n.headline,
                      url: n.url,
                      source: n.sourceName,
                      publishedAt: n.publishedDate,
                    })),
                    dataTimestamp: setup.dataTimestamp,
                    disclaimer: setup.disclaimer,
                  });
                  listResearchReports().then(setTrackReports).catch(() => {});
                }}
              />
            )}

            {HORIZON_MODULES.includes(activeModule as HorizonId) &&
              activeModule !== 'btst' &&
              activeModule !== 'intraday' &&
              activeModule !== 'swing' && (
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

          <SteepEditorialClosingAndDirectory
            onNavigateModule={(mod) => navigateWorkspaceModule(mod as ModuleId, true)}
            onOpenChart={() => openQuickChart(activeSymbol)}
          />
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
