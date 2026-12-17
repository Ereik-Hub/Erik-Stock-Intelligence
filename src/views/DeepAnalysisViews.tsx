import { ExternalLink, Filter, Send, Sparkles } from 'lucide-react';
import React, { useState } from 'react';
import { CandlestickTechnicalChart, OscillatorSubchart } from '../components/Charts.tsx';
import { MarketDepthPanel } from '../components/AngelOnePanels.tsx';
import { HorizonScannerPanel, type HorizonScannerFilters } from '../components/HorizonScannerPanel.tsx';
import { ResearchReportPanel } from '../components/ResearchReportPanel.tsx';
import { authFetch } from '../lib/firebase.ts';
import type {
  Candle,
  CitationItem,
  FundamentalMetrics,
  HorizonId,
  HorizonResearchReport,
  HorizonScanResponse,
  HorizonScanSetupRow,
  MarketDepthSnapshot,
  QuoteSnapshot,
  ScreenerResultRow,
  TechnicalSummary,
} from '../shared/types.ts';

const HORIZON_META: Record<HorizonId, { title: string; subtitle: string }> = {
  intraday: {
    title: 'Intraday Research Engine',
    subtitle: 'VWAP, 9/21 EMA alignment, relative volume surge, and strict 15-minute session freshness gate',
  },
  btst: {
    title: 'BTST Research Engine (Buy Today, Sell Tomorrow)',
    subtitle: 'Closing-range strength, volume expansion, and overnight ATR gap-risk filtering',
  },
  swing: {
    title: 'Swing Trading Engine (5–20 Sessions)',
    subtitle: '20/50/200 DMA stack, ADX-14 trend strength, RSI swing zone, MACD, and Supertrend alignment',
  },
  short_term: {
    title: 'Short-Term Investment Research (1–3 Months)',
    subtitle: '60-session price momentum paired with quarterly earnings growth and valuation guards',
  },
  long_term: {
    title: 'Long-Term Investment Research (1–3+ Years)',
    subtitle: 'ROCE/ROE compounding quality, Debt/Equity safety, Free Cash Flow yield, and Graham margin of safety',
  },
  multibagger: {
    title: 'Multibagger & Hidden-Value Stock Finder',
    subtitle: 'PEG valuation discount, ROCE > 18% capital efficiency, low leverage, and multi-year earnings runway',
  },
};

export const HorizonEngineView: React.FC<{
  horizon: HorizonId;
  activeSymbol: string;
  report: HorizonResearchReport | null;
  loading: boolean;
  error: string | null;
  simulateStale: boolean;
  onToggleSimulateStale: (val: boolean) => void;
  onRerun: () => void;
  onPublishToTracker: () => void;
  onSendToRiskSizer: () => void;
  onOpenPaperTrade: () => void;
  publishing: boolean;
  publishedMessage: string | null;
  scanResult: HorizonScanResponse | null;
  scanning: boolean;
  scanningNextBatch: boolean;
  scanError: string | null;
  scanFilters: HorizonScannerFilters;
  onChangeScanFilters: (next: HorizonScannerFilters) => void;
  onRunScan: (appendNextBatch?: boolean) => void;
  onResetScanFiltersAndRun: () => void;
  onSelectSymbol: (symbol: string) => void;
  onSendRowToRiskSizer: (row: HorizonScanSetupRow) => void;
  onOpenPaperTradeRow: (row: HorizonScanSetupRow) => void;
}> = ({
  horizon,
  activeSymbol,
  report,
  loading,
  error,
  simulateStale,
  onToggleSimulateStale,
  onRerun,
  onPublishToTracker,
  onSendToRiskSizer,
  onOpenPaperTrade,
  publishing,
  publishedMessage,
  scanResult,
  scanning,
  scanningNextBatch,
  scanError,
  scanFilters,
  onChangeScanFilters,
  onRunScan,
  onResetScanFiltersAndRun,
  onSelectSymbol,
  onSendRowToRiskSizer,
  onOpenPaperTradeRow,
}) => {
  const meta = HORIZON_META[horizon];
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">{meta.title}</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{meta.subtitle}</p>
        </div>
        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={simulateStale}
              onChange={(e) => onToggleSimulateStale(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>Test Stale-Data Rejection Gate</span>
          </label>
          <button
            type="button"
            onClick={onRerun}
            disabled={loading}
            className="px-3.5 py-2 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
          >
            {loading ? 'Evaluating...' : 'Evaluate Selected Stock'}
          </button>
        </div>
      </div>

      {publishedMessage && (
        <div className="p-3 border border-emerald-200 dark:border-emerald-900 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/20 text-xs text-emerald-700 dark:text-emerald-400">
          {publishedMessage}
        </div>
      )}

      {/* Full-Universe Filtered Trade Setup Table */}
      <HorizonScannerPanel
        horizon={horizon}
        activeSymbol={activeSymbol}
        scanResult={scanResult}
        scanning={scanning}
        scanningNextBatch={scanningNextBatch}
        error={scanError}
        filters={scanFilters}
        onChangeFilters={onChangeScanFilters}
        onRunScan={onRunScan}
        onResetFiltersAndScan={onResetScanFiltersAndRun}
        onSelectSymbol={onSelectSymbol}
        onSendRowToRiskSizer={onSendRowToRiskSizer}
        onOpenPaperTradeRow={onOpenPaperTradeRow}
      />

      {error && (
        <div className="p-4 border border-red-200 dark:border-red-900 rounded-lg bg-red-50/70 dark:bg-red-950/20 text-sm text-red-700 dark:text-red-400">
          {error}
        </div>
      )}

      {loading && !report && (
        <div className="h-64 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 animate-pulse" />
      )}

      {report && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              Detailed Research Report — {report.ticker} ({report.exchange}) · {report.companyName}
            </span>
            <span className="font-mono-tabular">Click any row above to inspect its full thesis</span>
          </div>
          <ResearchReportPanel
            report={report}
            onPublishToTracker={onPublishToTracker}
            onSendToRiskSizer={onSendToRiskSizer}
            onOpenPaperTrade={onOpenPaperTrade}
            publishing={publishing}
            publishedMessage={publishedMessage}
          />
        </div>
      )}
    </div>
  );
};

export const TechnicalAnalysisView: React.FC<{
  quote: QuoteSnapshot | null;
  candles: Candle[];
  intradayCandles: Candle[];
  technicals: TechnicalSummary | null;
  marketDepth: MarketDepthSnapshot | null;
  onOpenAngelGuide: () => void;
}> = ({ quote, candles, intradayCandles, technicals, marketDepth, onOpenAngelGuide }) => {
  const [timeframe, setTimeframe] = useState<'DAILY' | 'INTRADAY'>('DAILY');
  const [overlays, setOverlays] = useState({
    sma20: true,
    sma50: true,
    ema9: false,
    bollinger: false,
    supertrend: true,
    levels: true,
  });

  if (!quote || !technicals) {
    return (
      <div className="p-6 border border-slate-200 dark:border-slate-800 rounded-lg text-sm text-slate-500">
        Select an NSE/BSE equity symbol from the top bar to load technical indicators.
      </div>
    );
  }

  const activeCandles = timeframe === 'INTRADAY' && intradayCandles.length > 0 ? intradayCandles : candles;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Advanced Technical Analysis — {quote.ticker} ({quote.exchange})
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Corporate-action adjusted OHLCV · Deterministic Wilder RSI, MACD, ADX, Supertrend, CPR & Fibonacci
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-md">
          {(['DAILY', 'INTRADAY'] as const).map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => setTimeframe(tf)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                timeframe === tf
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {tf === 'DAILY' ? 'Daily (Adjusted)' : '15m Intraday'}
            </button>
          ))}
        </div>
      </div>

      {/* Overlay Controls */}
      <div className="flex flex-wrap items-center gap-4 text-xs">
        {(
          [
            ['sma20', 'SMA 20'],
            ['sma50', 'SMA 50'],
            ['ema9', 'EMA 9'],
            ['bollinger', 'Bollinger (20,2)'],
            ['supertrend', 'Supertrend (10,3)'],
            ['levels', 'Support & Resistance'],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={overlays[key]}
              onChange={(e) => setOverlays((prev) => ({ ...prev, [key]: e.target.checked }))}
              className="rounded border-slate-300"
            />
            <span>{label}</span>
          </label>
        ))}
      </div>

      <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900">
        <CandlestickTechnicalChart candles={activeCandles} technicals={technicals} overlays={overlays} />
        <OscillatorSubchart values={technicals.series.rsi14} label={`RSI (14): ${technicals.rsi14 ?? '—'}`} mode="RSI" />
        <OscillatorSubchart
          values={technicals.series.macdHist}
          label={`MACD (12,26,9) Histogram: ${technicals.macd.histogram ?? '—'}`}
          mode="MACD"
        />
      </div>

      {/* Indicator Matrix */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900 space-y-2 text-xs">
          <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">Trend & Moving Averages</div>
          <div className="flex justify-between"><span>EMA 9 / EMA 21</span><span className="font-mono-tabular">₹{technicals.ema9 ?? '—'} / ₹{technicals.ema21 ?? '—'}</span></div>
          <div className="flex justify-between"><span>SMA 20 / SMA 50</span><span className="font-mono-tabular">₹{technicals.sma20 ?? '—'} / ₹{technicals.sma50 ?? '—'}</span></div>
          <div className="flex justify-between"><span>SMA 200</span><span className="font-mono-tabular">₹{technicals.sma200 ?? '—'}</span></div>
          <div className="flex justify-between"><span>Supertrend (10,3)</span><span className="font-mono-tabular">{technicals.supertrend.direction ?? '—'} · ₹{technicals.supertrend.value ?? '—'}</span></div>
          <div className="flex justify-between"><span>Session VWAP</span><span className="font-mono-tabular">₹{technicals.vwap ?? '—'}</span></div>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900 space-y-2 text-xs">
          <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">Momentum & Volatility</div>
          <div className="flex justify-between"><span>Wilder RSI (14)</span><span className="font-mono-tabular">{technicals.rsi14 ?? '—'}</span></div>
          <div className="flex justify-between"><span>ADX (14)</span><span className="font-mono-tabular">{technicals.adx14 ?? '—'} (+DI {technicals.plusDI ?? '—'} / -DI {technicals.minusDI ?? '—'})</span></div>
          <div className="flex justify-between"><span>ATR (14)</span><span className="font-mono-tabular">₹{technicals.atr14 ?? '—'} ({technicals.atrPct ?? '—'}%)</span></div>
          <div className="flex justify-between"><span>Bollinger Width</span><span className="font-mono-tabular">{technicals.bollinger.bandwidthPct ?? '—'}%</span></div>
          <div className="flex justify-between"><span>Relative Volume</span><span className="font-mono-tabular">{technicals.relativeVolume ?? '—'}x</span></div>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900 space-y-2 text-xs">
          <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">CPR Pivots & Fibonacci (60D)</div>
          <div className="flex justify-between"><span>CPR (BC / P / TC)</span><span className="font-mono-tabular">{technicals.pivots.bc} / {technicals.pivots.pivot} / {technicals.pivots.tc}</span></div>
          <div className="flex justify-between"><span>R1 / R2</span><span className="font-mono-tabular text-red-700 dark:text-red-400">₹{technicals.pivots.r1} / ₹{technicals.pivots.r2}</span></div>
          <div className="flex justify-between"><span>S1 / S2</span><span className="font-mono-tabular text-emerald-700 dark:text-emerald-400">₹{technicals.pivots.s1} / ₹{technicals.pivots.s2}</span></div>
          <div className="flex justify-between"><span>Fib 38.2% / 50% / 61.8%</span><span className="font-mono-tabular">{technicals.fibonacci.retracement382} / {technicals.fibonacci.retracement500} / {technicals.fibonacci.retracement618}</span></div>
        </div>
      </div>

      {/* Live Angel One Order-Book Depth */}
      <MarketDepthPanel depth={marketDepth} symbol={quote.symbol} onOpenAngelGuide={onOpenAngelGuide} />
    </div>
  );
};

export const FundamentalAnalysisView: React.FC<{
  quote: QuoteSnapshot | null;
  fundamentals: FundamentalMetrics | null;
}> = ({ quote, fundamentals }) => {
  if (!quote || !fundamentals) {
    return (
      <div className="p-6 border border-slate-200 dark:border-slate-800 rounded-lg text-sm text-slate-500">
        Select an equity symbol to inspect fundamental filings and valuation multiples.
      </div>
    );
  }

  const metricCards = [
    { label: 'Market Cap', value: fundamentals.marketCapCr ? `₹${fundamentals.marketCapCr.toLocaleString('en-IN')} Cr` : 'Unavailable' },
    { label: 'Trailing P/E', value: fundamentals.trailingPE !== null ? `${fundamentals.trailingPE.toFixed(2)}x` : 'Unavailable' },
    { label: 'Price / Book', value: fundamentals.priceToBook !== null ? `${fundamentals.priceToBook.toFixed(2)}x` : 'Unavailable' },
    { label: 'PEG Ratio', value: fundamentals.pegRatio !== null ? `${fundamentals.pegRatio.toFixed(2)}x` : 'Unavailable' },
    { label: 'EV / EBITDA', value: fundamentals.evToEbitda !== null ? `${fundamentals.evToEbitda.toFixed(2)}x` : 'Unavailable' },
    { label: 'ROE / ROCE', value: `${fundamentals.roePct !== null ? fundamentals.roePct.toFixed(1) + '%' : 'N/A'} / ${fundamentals.rocePct !== null ? fundamentals.rocePct.toFixed(1) + '%' : 'N/A'}` },
    { label: 'Debt / Equity', value: fundamentals.debtToEquity !== null ? `${fundamentals.debtToEquity.toFixed(2)}x` : 'Unavailable' },
    { label: 'Graham Number', value: fundamentals.grahamNumber !== null ? `₹${fundamentals.grahamNumber.toFixed(2)}` : 'Unavailable' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Fundamental & Valuation Analysis — {quote.companyName}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            ISIN {quote.isin} · {quote.sector} · {fundamentals.sourceName}
          </p>
        </div>
        <div className="text-xs font-mono-tabular text-slate-500">
          As of {new Date(fundamentals.dataTimestamp).toLocaleDateString('en-IN')}
        </div>
      </div>

      {fundamentals.missingFields.length > 0 && (
        <div className="p-3.5 border border-amber-200 dark:border-amber-900 rounded-lg bg-amber-50/70 dark:bg-amber-950/20 text-xs text-amber-800 dark:text-amber-300">
          Disclosed missing exchange fields (never fabricated): {fundamentals.missingFields.join(', ')}.
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {metricCards.map((m) => (
          <div key={m.label} className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900">
            <div className="text-xs text-slate-500 dark:text-slate-400">{m.label}</div>
            <div className="mt-1.5 text-base font-semibold font-mono-tabular text-slate-900 dark:text-slate-100">
              {m.value}
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Piotroski F-Score Quality Checklist
            </h2>
            <span className="text-xs font-mono-tabular font-semibold text-blue-700 dark:text-blue-400">
              {fundamentals.piotroskiFScore.score} / {fundamentals.piotroskiFScore.maxEvaluated} evaluated
            </span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {fundamentals.piotroskiFScore.criteria.map((c) => (
              <div key={c.label} className="px-5 py-2.5 flex items-center justify-between text-xs gap-3">
                <span className="text-slate-700 dark:text-slate-300">{c.label}</span>
                <span
                  className={`font-mono-tabular font-medium shrink-0 ${
                    c.passed === true
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : c.passed === false
                        ? 'text-red-700 dark:text-red-400'
                        : 'text-slate-400'
                  }`}
                >
                  {c.passed === true ? 'Pass' : c.passed === false ? 'Fail' : 'N/A'} ({c.detail})
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Financial Health & Cash Flow Summary
          </h2>
          <div className="space-y-2.5 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">Operating Margin</span>
              <span className="font-mono-tabular font-medium">{fundamentals.operatingMarginPct !== null ? `${fundamentals.operatingMarginPct.toFixed(1)}%` : 'Unavailable'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Net Profit Margin</span>
              <span className="font-mono-tabular font-medium">{fundamentals.netMarginPct !== null ? `${fundamentals.netMarginPct.toFixed(1)}%` : 'Unavailable'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Free Cash Flow / FCF Yield</span>
              <span className="font-mono-tabular font-medium">
                {fundamentals.freeCashFlowCr !== null ? `₹${fundamentals.freeCashFlowCr} Cr` : 'Unavailable'} · {fundamentals.fcfYieldPct !== null ? `${fundamentals.fcfYieldPct.toFixed(2)}%` : 'N/A'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Revenue / Earnings Growth YoY</span>
              <span className="font-mono-tabular font-medium">
                {fundamentals.revenueGrowthYoYPct !== null ? `${fundamentals.revenueGrowthYoYPct.toFixed(1)}%` : 'N/A'} / {fundamentals.earningsGrowthYoYPct !== null ? `${fundamentals.earningsGrowthYoYPct.toFixed(1)}%` : 'N/A'}
              </span>
            </div>
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
              <div className="font-medium text-slate-900 dark:text-slate-100">
                Altman Z-Score Proxy: {fundamentals.altmanZScore.value ?? 'N/A'} ({fundamentals.altmanZScore.zone})
              </div>
              <p className="mt-1 text-slate-500 dark:text-slate-400">{fundamentals.altmanZScore.note}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const StockScreenerView: React.FC<{
  onSelectSymbol: (sym: string) => void;
}> = ({ onSelectSymbol }) => {
  const [queryFilter, setQueryFilter] = useState('');
  const [sector, setSector] = useState('ALL');
  const [exchange, setExchange] = useState('ALL');
  const [minRsi, setMinRsi] = useState('');
  const [maxRsi, setMaxRsi] = useState('');
  const [maxPe, setMaxPe] = useState('');
  const [minSwingScore, setMinSwingScore] = useState('0');
  const [results, setResults] = useState<ScreenerResultRow[]>([]);
  const [scannedCount, setScannedCount] = useState(0);
  const [totalIndexed, setTotalIndexed] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runScreener = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/screener/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: queryFilter,
          sector,
          exchange,
          minRsi,
          maxRsi,
          maxPe,
          minSwingScore: Number(minSwingScore || 0),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Screener failed.');
      setResults(json.items ?? []);
      setScannedCount(json.scannedCount ?? 0);
      setTotalIndexed(json.totalIndexed ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run screener.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Advanced Customizable Stock Screener
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Live NSE & BSE multi-factor quantitative filter across all listed equities, RSI-14, P/E, ROE, and horizon scores
          </p>
        </div>
        <button
          type="button"
          onClick={runScreener}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
        >
          <Filter className="w-3.5 h-3.5" />
          <span>{loading ? 'Scanning Live Feeds...' : 'Run Live Screener'}</span>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
        <div>
          <label className="block text-slate-500 mb-1">Ticker / Keyword</label>
          <input
            type="text"
            value={queryFilter}
            onChange={(e) => setQueryFilter(e.target.value)}
            placeholder="e.g. TATA, ZOMATO, 500002"
            className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular"
          />
        </div>
        <div>
          <label className="block text-slate-500 mb-1">Exchange</label>
          <select value={exchange} onChange={(e) => setExchange(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
            <option value="ALL">All (NSE + BSE)</option>
            <option value="NSE">NSE Only</option>
            <option value="BSE">BSE Only</option>
          </select>
        </div>
        <div>
          <label className="block text-slate-500 mb-1">Sector</label>
          <select value={sector} onChange={(e) => setSector(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
            <option value="ALL">All Sectors</option>
            {['Banking', 'IT', 'Energy', 'Pharma', 'Auto', 'FMCG', 'Metals', 'Defence', 'Consumer'].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-slate-500 mb-1">Min RSI-14</label>
          <input type="number" value={minRsi} onChange={(e) => setMinRsi(e.target.value)} placeholder="e.g. 40" className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" />
        </div>
        <div>
          <label className="block text-slate-500 mb-1">Max RSI-14</label>
          <input type="number" value={maxRsi} onChange={(e) => setMaxRsi(e.target.value)} placeholder="e.g. 70" className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" />
        </div>
        <div>
          <label className="block text-slate-500 mb-1">Max Trailing P/E</label>
          <input type="number" value={maxPe} onChange={(e) => setMaxPe(e.target.value)} placeholder="e.g. 35" className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" />
        </div>
        <div>
          <label className="block text-slate-500 mb-1">Min Swing Score</label>
          <input type="number" value={minSwingScore} onChange={(e) => setMinSwingScore(e.target.value)} placeholder="0-100" className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" />
        </div>
      </div>

      {error && (
        <div className="p-4 border border-red-200 dark:border-red-900 rounded-lg text-sm text-red-700 dark:text-red-400">
          {error}
        </div>
      )}

      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 flex flex-wrap justify-between gap-2">
          <span>
            Matched Equities: {results.length}{' '}
            {scannedCount > 0
              ? `(evaluated top ${scannedCount}${totalIndexed > 0 ? ` from ${totalIndexed.toLocaleString('en-IN')} indexed NSE/BSE stocks` : ''})`
              : ''}
          </span>
          <span>Click a row to load full research view</span>
        </div>
        {results.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {loading ? 'Fetching real-time quotes and computing indicators...' : 'Configure filters above and click Run Live Screener.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="text-left py-2.5 px-4 font-medium">Ticker</th>
                  <th className="text-left py-2.5 px-3 font-medium">Sector</th>
                  <th className="text-right py-2.5 px-3 font-medium">LTP (₹)</th>
                  <th className="text-right py-2.5 px-3 font-medium">1D %</th>
                  <th className="text-right py-2.5 px-3 font-medium">RSI-14</th>
                  <th className="text-right py-2.5 px-3 font-medium">P/E</th>
                  <th className="text-right py-2.5 px-3 font-medium">Swing</th>
                  <th className="text-right py-2.5 px-3 font-medium">Long-Term</th>
                  <th className="text-right py-2.5 px-4 font-medium">Gate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {results.map((r) => (
                  <tr
                    key={r.symbol}
                    onClick={() => onSelectSymbol(r.symbol)}
                    className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  >
                    <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                      {r.ticker} <span className="text-slate-400 font-normal">· {r.exchange}</span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{r.sector}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular">₹{r.price.toFixed(2)}</td>
                    <td className={`py-2.5 px-3 text-right font-mono-tabular ${r.changePct >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                      {r.changePct >= 0 ? '+' : ''}{r.changePct.toFixed(2)}%
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular">{r.rsi14?.toFixed(1) ?? '—'}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular">{r.pe?.toFixed(1) ?? '—'}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold">{r.swingScore}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold">{r.longTermScore}</td>
                    <td className={`py-2.5 px-4 text-right font-medium ${r.gateStatus === 'APPROVED' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                      {r.gateStatus}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export const AiResearchAssistantView: React.FC<{
  activeSymbol: string;
  activeHorizon: HorizonId;
  isSignedIn: boolean;
  onSignIn: () => void;
}> = ({ activeSymbol, activeHorizon, isSignedIn, onSignIn }) => {
  const [question, setQuestion] = useState(
    'Analyze the risk-reward setup, recent corporate developments, and key invalidation catalysts for this stock.',
  );
  const [horizon, setHorizon] = useState<HorizonId>(activeHorizon);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<{
    horizonReport: HorizonResearchReport;
    aiSynthesis: {
      answer: string;
      catalysts: string[];
      keyRisks: string[];
      citations: CitationItem[];
      generatedAt: string;
    };
  } | null>(null);

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSignedIn) {
      onSignIn();
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/ai/research', {
        method: 'POST',
        body: JSON.stringify({ symbol: activeSymbol, horizon, question }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'AI research query failed.');
      setResponse(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate AI research synthesis.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
          AI-Powered Stock Research Assistant — {activeSymbol}
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Constrained strictly to live server-computed quantitative figures and Google Search web citations
        </p>
      </div>

      {!isSignedIn && (
        <div className="p-4 border border-blue-200 dark:border-blue-900 rounded-lg bg-blue-50/70 dark:bg-blue-950/25 flex flex-wrap items-center justify-between gap-4">
          <div className="text-sm text-slate-700 dark:text-slate-200">
            Sign in with Google to run authenticated Search-grounded AI equity synthesis.
          </div>
          <button
            type="button"
            onClick={onSignIn}
            className="px-4 py-2 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 whitespace-nowrap"
          >
            Sign In to Continue
          </button>
        </div>
      )}

      <form onSubmit={handleAsk} className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900 space-y-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="text-xs">
            <label className="block text-slate-500 mb-1">Research Horizon</label>
            <select
              value={horizon}
              onChange={(e) => setHorizon(e.target.value as HorizonId)}
              className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
            >
              <option value="intraday">Intraday</option>
              <option value="btst">BTST</option>
              <option value="swing">Swing</option>
              <option value="short_term">Short-Term</option>
              <option value="long_term">Long-Term</option>
              <option value="multibagger">Multibagger</option>
            </select>
          </div>
          <div className="flex-1 min-w-[260px]">
            <label className="block text-xs text-slate-500 mb-1">Research Prompt</label>
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              className="w-full px-3 py-1.5 text-sm border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
            />
          </div>
          <div className="self-end">
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{loading ? 'Synthesizing...' : 'Generate Grounded Brief'}</span>
              <Send className="w-3 h-3" />
            </button>
          </div>
        </div>
      </form>

      {error && (
        <div className="p-4 border border-red-200 dark:border-red-900 rounded-lg text-sm text-red-700 dark:text-red-400">
          {error}
        </div>
      )}

      {response && (
        <div className="space-y-5">
          <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span>
                Grounded Brief · {response.horizonReport.modelVersion} · Score {response.horizonReport.researchScore}/100 ({response.horizonReport.gateStatus})
              </span>
              <span className="font-mono-tabular">
                Generated {new Date(response.aiSynthesis.generatedAt).toLocaleString('en-IN')}
              </span>
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
              {response.aiSynthesis.answer}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">Verified Catalysts</h3>
                <ul className="mt-2 list-disc pl-4 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                  {response.aiSynthesis.catalysts.map((c, i) => <li key={i}>{c}</li>)}
                </ul>
              </div>
              <div>
                <h3 className="text-xs font-semibold text-red-700 dark:text-red-400">Key Risks & Counter-Thesis</h3>
                <ul className="mt-2 list-disc pl-4 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                  {response.aiSynthesis.keyRisks.map((r, i) => <li key={i}>{r}</li>)}
                </ul>
              </div>
            </div>
            {response.aiSynthesis.citations.length > 0 && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-3 text-xs">
                <span className="text-slate-500">Citations:</span>
                {response.aiSynthesis.citations.map((c, i) => (
                  <a key={i} href={c.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline">
                    <span>{c.title}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                ))}
              </div>
            )}
          </div>
          <ResearchReportPanel report={response.horizonReport} />
        </div>
      )}
    </div>
  );
};
