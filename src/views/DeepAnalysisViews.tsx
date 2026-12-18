import { BarChart2, ExternalLink, Filter, Send, Sparkles } from 'lucide-react';
import React, { useState } from 'react';
import { ComprehensiveChart } from '../components/ComprehensiveChart.tsx';
import { MarketDepthPanel } from '../components/AngelOnePanels.tsx';
import { HorizonScannerPanel, type HorizonScannerFilters } from '../components/HorizonScannerPanel.tsx';
import { ResearchReportPanel } from '../components/ResearchReportPanel.tsx';
import { parseJsonResponse } from '../lib/apiClient.ts';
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
  onOpenChart: (symbol: string) => void;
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
  onOpenChart,
  onSendRowToRiskSizer,
  onOpenPaperTradeRow,
}) => {
  const meta = HORIZON_META[horizon];
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-normal tracking-[-0.015em] text-[#17191C] dark:text-[#E7E7E7]">
            {meta.title}
          </h1>
          <p className="text-xs text-[#777B86] dark:text-[#898989] mt-1">{meta.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-[#777B86] dark:text-[#A0A0A0] cursor-pointer">
            <input
              type="checkbox"
              checked={simulateStale}
              onChange={(e) => onToggleSimulateStale(e.target.checked)}
              className="rounded border-[#E7E8EA] dark:border-white/20"
            />
            <span>Test Stale-Data Rejection Gate</span>
          </label>
          <button
            type="button"
            onClick={onRerun}
            disabled={loading}
            className="steep-pill-primary px-4 py-2 text-xs font-medium disabled:opacity-50"
          >
            {loading ? 'Evaluating...' : 'Evaluate Selected Stock'}
          </button>
        </div>
      </div>

      {publishedMessage && (
        <div className="p-3.5 border border-emerald-200 dark:border-emerald-500/30 rounded-[16px] bg-emerald-50/70 dark:bg-emerald-950/20 text-xs text-emerald-700 dark:text-emerald-400">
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
        onOpenChart={onOpenChart}
        onSendRowToRiskSizer={onSendRowToRiskSizer}
        onOpenPaperTradeRow={onOpenPaperTradeRow}
      />

      {error && (
        <div className="p-4 border border-red-200 dark:border-red-500/30 rounded-[16px] bg-red-50/70 dark:bg-red-950/20 text-sm text-red-700 dark:text-red-400">
          {error}
        </div>
      )}

      {loading && !report && (
        <div className="h-64 steep-panel p-6 flex items-center justify-center text-xs text-[#777B86] dark:text-[#898989]">
          Computing {meta.title} report for {activeSymbol}...
        </div>
      )}

      {report && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#777B86] dark:text-[#898989]">
            <span className="font-medium text-[#17191C] dark:text-[#E7E7E7]">
              Detailed Research Report — {report.ticker} ({report.exchange}) · {report.companyName}
            </span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => onOpenChart(report.symbol)}
                className="steep-pill-primary px-3.5 py-1.5 text-[11px] font-medium"
              >
                <BarChart2 className="w-3 h-3" />
                <span>Open Live Chart</span>
              </button>
              <span className="font-mono-tabular">Click any row above to inspect its full thesis</span>
            </div>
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
  liveSyncEnabled?: boolean;
  onToggleLiveSync?: () => void;
  onOpenAngelGuide: () => void;
}> = ({
  quote,
  candles: _candles,
  intradayCandles: _intradayCandles,
  technicals,
  marketDepth,
  liveSyncEnabled = true,
  onToggleLiveSync,
  onOpenAngelGuide,
}) => {
  if (!quote || !technicals) {
    return (
      <div className="steep-panel p-8 text-sm text-[#777B86] dark:text-[#898989]">
        Select an NSE/BSE equity symbol from the top bar to load technical indicators.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-normal tracking-[-0.015em] text-[#17191C] dark:text-[#E7E7E7]">
            Interactive Chart &amp; Technical Terminal — {quote.ticker} ({quote.exchange})
          </h1>
          <p className="text-xs text-[#777B86] dark:text-[#898989] mt-1">
            Multi-timeframe 1m–1W OHLCV · 25 configurable Angel One-style overlays &amp; oscillators · Synchronized drawing tools
          </p>
        </div>
      </div>

      <ComprehensiveChart
        symbol={quote.symbol}
        liveQuote={quote}
        liveSyncEnabled={liveSyncEnabled}
        onToggleLiveSync={onToggleLiveSync}
        height={600}
      />

      {/* Indicator Matrix */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="steep-surface p-5 space-y-2.5 text-xs">
          <div className="font-medium text-sm text-[#17191C] dark:text-[#E7E7E7]">Trend &amp; Moving Averages</div>
          <div className="flex justify-between text-[#777B86] dark:text-[#A0A0A0]"><span>EMA 9 / EMA 21</span><span className="font-mono-tabular text-[#17191C] dark:text-[#E7E7E7]">₹{technicals.ema9 ?? '—'} / ₹{technicals.ema21 ?? '—'}</span></div>
          <div className="flex justify-between text-[#777B86] dark:text-[#A0A0A0]"><span>SMA 20 / SMA 50</span><span className="font-mono-tabular text-[#17191C] dark:text-[#E7E7E7]">₹{technicals.sma20 ?? '—'} / ₹{technicals.sma50 ?? '—'}</span></div>
          <div className="flex justify-between text-[#777B86] dark:text-[#A0A0A0]"><span>SMA 200</span><span className="font-mono-tabular text-[#17191C] dark:text-[#E7E7E7]">₹{technicals.sma200 ?? '—'}</span></div>
          <div className="flex justify-between text-[#777B86] dark:text-[#A0A0A0]"><span>Supertrend (10,3)</span><span className="font-mono-tabular text-[#17191C] dark:text-[#E7E7E7]">{technicals.supertrend.direction ?? '—'} · ₹{technicals.supertrend.value ?? '—'}</span></div>
          <div className="flex justify-between text-[#777B86] dark:text-[#A0A0A0]"><span>Session VWAP</span><span className="font-mono-tabular text-[#17191C] dark:text-[#E7E7E7]">₹{technicals.vwap ?? '—'}</span></div>
        </div>

        <div className="steep-surface p-5 space-y-2.5 text-xs">
          <div className="font-medium text-sm text-[#17191C] dark:text-[#E7E7E7]">Momentum &amp; Volatility</div>
          <div className="flex justify-between text-[#777B86] dark:text-[#A0A0A0]"><span>Wilder RSI (14)</span><span className="font-mono-tabular text-[#17191C] dark:text-[#E7E7E7]">{technicals.rsi14 ?? '—'}</span></div>
          <div className="flex justify-between text-[#777B86] dark:text-[#A0A0A0]"><span>ADX (14)</span><span className="font-mono-tabular text-[#17191C] dark:text-[#E7E7E7]">{technicals.adx14 ?? '—'} (+DI {technicals.plusDI ?? '—'} / -DI {technicals.minusDI ?? '—'})</span></div>
          <div className="flex justify-between text-[#777B86] dark:text-[#A0A0A0]"><span>ATR (14)</span><span className="font-mono-tabular text-[#17191C] dark:text-[#E7E7E7]">₹{technicals.atr14 ?? '—'} ({technicals.atrPct ?? '—'}%)</span></div>
          <div className="flex justify-between text-[#777B86] dark:text-[#A0A0A0]"><span>Bollinger Width</span><span className="font-mono-tabular text-[#17191C] dark:text-[#E7E7E7]">{technicals.bollinger.bandwidthPct ?? '—'}%</span></div>
          <div className="flex justify-between text-[#777B86] dark:text-[#A0A0A0]"><span>Relative Volume</span><span className="font-mono-tabular text-[#17191C] dark:text-[#E7E7E7]">{technicals.relativeVolume ?? '—'}x</span></div>
        </div>

        <div className="steep-surface p-5 space-y-2.5 text-xs">
          <div className="font-medium text-sm text-[#17191C] dark:text-[#E7E7E7]">CPR Pivots &amp; Fibonacci (60D)</div>
          <div className="flex justify-between text-[#777B86] dark:text-[#A0A0A0]"><span>CPR (BC / P / TC)</span><span className="font-mono-tabular text-[#17191C] dark:text-[#E7E7E7]">{technicals.pivots.bc} / {technicals.pivots.pivot} / {technicals.pivots.tc}</span></div>
          <div className="flex justify-between text-[#777B86] dark:text-[#A0A0A0]"><span>R1 / R2</span><span className="font-mono-tabular text-red-700 dark:text-red-400">₹{technicals.pivots.r1} / ₹{technicals.pivots.r2}</span></div>
          <div className="flex justify-between text-[#777B86] dark:text-[#A0A0A0]"><span>S1 / S2</span><span className="font-mono-tabular text-emerald-700 dark:text-emerald-400">₹{technicals.pivots.s1} / ₹{technicals.pivots.s2}</span></div>
          <div className="flex justify-between text-[#777B86] dark:text-[#A0A0A0]"><span>Fib 38.2% / 50% / 61.8%</span><span className="font-mono-tabular text-[#17191C] dark:text-[#E7E7E7]">{technicals.fibonacci.retracement382} / {technicals.fibonacci.retracement500} / {technicals.fibonacci.retracement618}</span></div>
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
      <div className="steep-panel p-8 text-sm text-[#777B86] dark:text-[#898989]">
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
          <h1 className="font-display text-2xl sm:text-3xl font-normal tracking-[-0.015em] text-[#17191C] dark:text-[#E7E7E7]">
            Fundamental &amp; Valuation Analysis — {quote.companyName}
          </h1>
          <p className="text-xs text-[#777B86] dark:text-[#898989] mt-1">
            ISIN {quote.isin} · {quote.sector} · {fundamentals.sourceName}
          </p>
        </div>
        <div className="text-xs font-mono-tabular text-[#777B86] dark:text-[#898989]">
          As of {new Date(fundamentals.dataTimestamp).toLocaleDateString('en-IN')}
        </div>
      </div>

      {fundamentals.missingFields.length > 0 && (
        <div className="p-4 border border-amber-200 dark:border-amber-500/30 rounded-[16px] bg-amber-50/70 dark:bg-amber-950/20 text-xs text-amber-800 dark:text-amber-300">
          Disclosed missing exchange fields (never fabricated): {fundamentals.missingFields.join(', ')}.
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {metricCards.map((m) => (
          <div key={m.label} className="steep-surface p-5">
            <div className="text-xs text-[#777B86] dark:text-[#898989]">{m.label}</div>
            <div className="mt-2 text-base font-semibold font-mono-tabular text-[#17191C] dark:text-[#E7E7E7]">
              {m.value}
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="steep-panel overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E7E8EA] dark:border-white/[0.05] flex items-center justify-between">
            <h2 className="font-display text-lg font-normal text-[#17191C] dark:text-[#E7E7E7]">
              Piotroski F-Score Quality Checklist
            </h2>
            <span className="text-xs font-mono-tabular font-semibold text-[#17191C] dark:text-[#E7E7E7]">
              {fundamentals.piotroskiFScore.score} / {fundamentals.piotroskiFScore.maxEvaluated} evaluated
            </span>
          </div>
          <div className="divide-y divide-[#E7E8EA] dark:divide-white/[0.05]">
            {fundamentals.piotroskiFScore.criteria.map((c) => (
              <div key={c.label} className="px-6 py-3 flex items-center justify-between text-xs gap-3">
                <span className="text-[#17191C] dark:text-[#E7E7E7]">{c.label}</span>
                <span
                  className={`font-mono-tabular font-medium shrink-0 ${
                    c.passed === true
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : c.passed === false
                        ? 'text-red-700 dark:text-red-400'
                        : 'text-[#777B86] dark:text-[#898989]'
                  }`}
                >
                  {c.passed === true ? 'Pass' : c.passed === false ? 'Fail' : 'N/A'} ({c.detail})
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="steep-panel p-6 space-y-4">
          <h2 className="font-display text-lg font-normal text-[#17191C] dark:text-[#E7E7E7]">
            Financial Health &amp; Cash Flow Summary
          </h2>
          <div className="space-y-3 text-xs">
            <div className="flex justify-between">
              <span className="text-[#777B86] dark:text-[#898989]">Operating Margin</span>
              <span className="font-mono-tabular font-medium text-[#17191C] dark:text-[#E7E7E7]">
                {fundamentals.operatingMarginPct !== null ? `${fundamentals.operatingMarginPct.toFixed(1)}%` : 'Unavailable'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#777B86] dark:text-[#898989]">Net Profit Margin</span>
              <span className="font-mono-tabular font-medium text-[#17191C] dark:text-[#E7E7E7]">
                {fundamentals.netMarginPct !== null ? `${fundamentals.netMarginPct.toFixed(1)}%` : 'Unavailable'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#777B86] dark:text-[#898989]">Free Cash Flow / FCF Yield</span>
              <span className="font-mono-tabular font-medium text-[#17191C] dark:text-[#E7E7E7]">
                {fundamentals.freeCashFlowCr !== null ? `₹${fundamentals.freeCashFlowCr} Cr` : 'Unavailable'} · {fundamentals.fcfYieldPct !== null ? `${fundamentals.fcfYieldPct.toFixed(2)}%` : 'N/A'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#777B86] dark:text-[#898989]">Revenue / Earnings Growth YoY</span>
              <span className="font-mono-tabular font-medium text-[#17191C] dark:text-[#E7E7E7]">
                {fundamentals.revenueGrowthYoYPct !== null ? `${fundamentals.revenueGrowthYoYPct.toFixed(1)}%` : 'N/A'} / {fundamentals.earningsGrowthYoYPct !== null ? `${fundamentals.earningsGrowthYoYPct.toFixed(1)}%` : 'N/A'}
              </span>
            </div>
            <div className="pt-3 border-t border-[#E7E8EA] dark:border-white/[0.05]">
              <div className="font-medium text-[#17191C] dark:text-[#E7E7E7]">
                Altman Z-Score Proxy: {fundamentals.altmanZScore.value ?? 'N/A'} ({fundamentals.altmanZScore.zone})
              </div>
              <p className="mt-1 text-[#777B86] dark:text-[#A0A0A0]">{fundamentals.altmanZScore.note}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const StockScreenerView: React.FC<{
  onSelectSymbol: (sym: string) => void;
  onOpenChart: (sym: string) => void;
}> = ({ onSelectSymbol, onOpenChart }) => {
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
      const json = await parseJsonResponse<{
        items?: ScreenerResultRow[];
        scannedCount?: number;
        totalIndexed?: number;
        error?: string;
      }>(res);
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
          <h1 className="font-display text-2xl sm:text-3xl font-normal tracking-[-0.015em] text-[#17191C] dark:text-[#E7E7E7]">
            Advanced Customizable Stock Screener
          </h1>
          <p className="text-xs text-[#777B86] dark:text-[#898989] mt-1">
            Live NSE &amp; BSE multi-factor quantitative filter across all listed equities, RSI-14, P/E, ROE, and horizon scores
          </p>
        </div>
        <button
          type="button"
          onClick={runScreener}
          disabled={loading}
          className="steep-pill-primary px-5 py-2.5 text-xs font-medium disabled:opacity-50"
        >
          <Filter className="w-3.5 h-3.5" />
          <span>{loading ? 'Scanning Live Feeds...' : 'Run Live Screener'}</span>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="steep-panel p-5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
        <div>
          <label className="block text-[#777B86] dark:text-[#898989] mb-1.5">Ticker / Keyword</label>
          <input
            type="text"
            value={queryFilter}
            onChange={(e) => setQueryFilter(e.target.value)}
            placeholder="e.g. TATA, ZOMATO, 500002"
            className="w-full px-3.5 py-1.5 border border-[#E7E8EA] dark:border-white/[0.08] rounded-full bg-white dark:bg-[#121212] text-[#17191C] dark:text-[#E7E7E7] font-mono-tabular focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[#777B86] dark:text-[#898989] mb-1.5">Exchange</label>
          <select value={exchange} onChange={(e) => setExchange(e.target.value)} className="w-full px-3 py-1.5 border border-[#E7E8EA] dark:border-white/[0.08] rounded-full bg-white dark:bg-[#121212] text-[#17191C] dark:text-[#E7E7E7] focus:outline-none">
            <option value="ALL">All (NSE + BSE)</option>
            <option value="NSE">NSE Only</option>
            <option value="BSE">BSE Only</option>
          </select>
        </div>
        <div>
          <label className="block text-[#777B86] dark:text-[#898989] mb-1.5">Sector</label>
          <select value={sector} onChange={(e) => setSector(e.target.value)} className="w-full px-3 py-1.5 border border-[#E7E8EA] dark:border-white/[0.08] rounded-full bg-white dark:bg-[#121212] text-[#17191C] dark:text-[#E7E7E7] focus:outline-none">
            <option value="ALL">All Sectors</option>
            {['Banking', 'IT', 'Energy', 'Pharma', 'Auto', 'FMCG', 'Metals', 'Defence', 'Consumer'].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[#777B86] dark:text-[#898989] mb-1.5">Min RSI-14</label>
          <input type="number" value={minRsi} onChange={(e) => setMinRsi(e.target.value)} placeholder="e.g. 40" className="w-full px-3.5 py-1.5 border border-[#E7E8EA] dark:border-white/[0.08] rounded-full bg-white dark:bg-[#121212] text-[#17191C] dark:text-[#E7E7E7] font-mono-tabular focus:outline-none" />
        </div>
        <div>
          <label className="block text-[#777B86] dark:text-[#898989] mb-1.5">Max RSI-14</label>
          <input type="number" value={maxRsi} onChange={(e) => setMaxRsi(e.target.value)} placeholder="e.g. 70" className="w-full px-3.5 py-1.5 border border-[#E7E8EA] dark:border-white/[0.08] rounded-full bg-white dark:bg-[#121212] text-[#17191C] dark:text-[#E7E7E7] font-mono-tabular focus:outline-none" />
        </div>
        <div>
          <label className="block text-[#777B86] dark:text-[#898989] mb-1.5">Max Trailing P/E</label>
          <input type="number" value={maxPe} onChange={(e) => setMaxPe(e.target.value)} placeholder="e.g. 35" className="w-full px-3.5 py-1.5 border border-[#E7E8EA] dark:border-white/[0.08] rounded-full bg-white dark:bg-[#121212] text-[#17191C] dark:text-[#E7E7E7] font-mono-tabular focus:outline-none" />
        </div>
        <div>
          <label className="block text-[#777B86] dark:text-[#898989] mb-1.5">Min Swing Score</label>
          <input type="number" value={minSwingScore} onChange={(e) => setMinSwingScore(e.target.value)} placeholder="0-100" className="w-full px-3.5 py-1.5 border border-[#E7E8EA] dark:border-white/[0.08] rounded-full bg-white dark:bg-[#121212] text-[#17191C] dark:text-[#E7E7E7] font-mono-tabular focus:outline-none" />
        </div>
      </div>

      {error && (
        <div className="p-4 border border-red-200 dark:border-red-500/30 rounded-[16px] text-sm text-red-700 dark:text-red-400">
          {error}
        </div>
      )}

      <div className="steep-panel overflow-hidden">
        <div className="px-6 py-3.5 border-b border-[#E7E8EA] dark:border-white/[0.05] text-xs text-[#777B86] dark:text-[#898989] flex flex-wrap justify-between gap-2">
          <span>
            Matched Equities: {results.length}{' '}
            {scannedCount > 0
              ? `(evaluated top ${scannedCount}${totalIndexed > 0 ? ` from ${totalIndexed.toLocaleString('en-IN')} indexed NSE/BSE stocks` : ''})`
              : ''}
          </span>
          <span>Click a row to open live chart</span>
        </div>
        {results.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#777B86] dark:text-[#898989]">
            {loading ? 'Fetching real-time quotes and computing indicators...' : 'Configure filters above and click Run Live Screener.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E7E8EA] dark:border-white/[0.05] text-[#777B86] dark:text-[#898989]">
                  <th className="text-left py-2.5 px-5 font-medium">Ticker</th>
                  <th className="text-left py-2.5 px-3 font-medium">Sector</th>
                  <th className="text-right py-2.5 px-3 font-medium">LTP (₹)</th>
                  <th className="text-right py-2.5 px-3 font-medium">1D %</th>
                  <th className="text-right py-2.5 px-3 font-medium">RSI-14</th>
                  <th className="text-right py-2.5 px-3 font-medium">P/E</th>
                  <th className="text-right py-2.5 px-3 font-medium">Swing</th>
                  <th className="text-right py-2.5 px-3 font-medium">Long-Term</th>
                  <th className="text-center py-2.5 px-3 font-medium">Gate</th>
                  <th className="text-right py-2.5 px-5 font-medium">Chart / Load</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7E8EA] dark:divide-white/[0.05]">
                {results.map((r) => (
                  <tr
                    key={r.symbol}
                    onClick={() => onOpenChart(r.symbol)}
                    className="cursor-pointer hover:bg-[#F7F7F8] dark:hover:bg-white/[0.03] transition-colors"
                  >
                    <td className="py-2.5 px-5 font-medium text-[#17191C] dark:text-[#E7E7E7]">
                      {r.ticker} <span className="text-[#777B86] dark:text-[#898989] font-normal">· {r.exchange}</span>
                    </td>
                    <td className="py-2.5 px-3 text-[#777B86] dark:text-[#A0A0A0]">{r.sector}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular text-[#17191C] dark:text-[#E7E7E7]">₹{r.price.toFixed(2)}</td>
                    <td className={`py-2.5 px-3 text-right font-mono-tabular ${r.changePct >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                      {r.changePct >= 0 ? '+' : ''}{r.changePct.toFixed(2)}%
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular">{r.rsi14?.toFixed(1) ?? '—'}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular">{r.pe?.toFixed(1) ?? '—'}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold">{r.swingScore}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold">{r.longTermScore}</td>
                    <td className={`py-2.5 px-3 text-center font-medium ${r.gateStatus === 'APPROVED' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                      {r.gateStatus}
                    </td>
                    <td className="py-2.5 px-5 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenChart(r.symbol)}
                          className="steep-pill-primary px-3 py-1 text-[11px] font-medium"
                        >
                          <BarChart2 className="w-3 h-3" />
                          <span>Chart</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectSymbol(r.symbol)}
                          className="steep-pill-ghost px-3 py-1 text-[11px] font-medium"
                        >
                          Research
                        </button>
                      </div>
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
      const json = await parseJsonResponse<{
        horizonReport: HorizonResearchReport;
        aiSynthesis: {
          answer: string;
          catalysts: string[];
          keyRisks: string[];
          citations: CitationItem[];
          generatedAt: string;
        };
        error?: string;
      }>(res);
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
        <h1 className="font-display text-2xl sm:text-3xl font-normal tracking-[-0.015em] text-[#17191C] dark:text-[#E7E7E7]">
          AI-Powered Stock Research Assistant — {activeSymbol}
        </h1>
        <p className="text-xs text-[#777B86] dark:text-[#898989] mt-1">
          Constrained strictly to live server-computed quantitative figures and Google Search web citations
        </p>
      </div>

      {!isSignedIn && (
        <div className="steep-surface p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="text-sm text-[#17191C] dark:text-[#E7E7E7]">
            Sign in with Google to run authenticated Search-grounded AI equity synthesis.
          </div>
          <button
            type="button"
            onClick={onSignIn}
            className="steep-pill-primary px-5 py-2 text-xs font-medium"
          >
            Sign In to Continue
          </button>
        </div>
      )}

      <form onSubmit={handleAsk} className="steep-panel p-6 space-y-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="text-xs">
            <label className="block text-[#777B86] dark:text-[#898989] mb-1.5">Research Horizon</label>
            <select
              value={horizon}
              onChange={(e) => setHorizon(e.target.value as HorizonId)}
              className="px-3.5 py-2 border border-[#E7E8EA] dark:border-white/[0.08] rounded-full bg-white dark:bg-[#121212] text-[#17191C] dark:text-[#E7E7E7] focus:outline-none"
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
            <label className="block text-xs text-[#777B86] dark:text-[#898989] mb-1.5">Research Prompt</label>
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              className="w-full px-4 py-2 text-sm border border-[#E7E8EA] dark:border-white/[0.08] rounded-full bg-white dark:bg-[#121212] text-[#17191C] dark:text-[#E7E7E7] focus:outline-none"
            />
          </div>
          <div className="self-end">
            <button
              type="submit"
              disabled={loading}
              className="steep-pill-primary px-5 py-2.5 text-xs font-medium disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{loading ? 'Synthesizing...' : 'Generate Grounded Brief'}</span>
              <Send className="w-3 h-3" />
            </button>
          </div>
        </div>
      </form>

      {error && (
        <div className="p-4 border border-red-200 dark:border-red-500/30 rounded-[16px] text-sm text-red-700 dark:text-red-400">
          {error}
        </div>
      )}

      {response && (
        <div className="space-y-5">
          <div className="steep-panel p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#777B86] dark:text-[#898989]">
              <span>
                Grounded Brief · {response.horizonReport.modelVersion} · Score {response.horizonReport.researchScore}/100 ({response.horizonReport.gateStatus})
              </span>
              <span className="font-mono-tabular">
                Generated {new Date(response.aiSynthesis.generatedAt).toLocaleString('en-IN')}
              </span>
            </div>
            <p className="text-sm text-[#17191C] dark:text-[#E7E7E7] leading-relaxed whitespace-pre-line">
              {response.aiSynthesis.answer}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-[#E7E8EA] dark:border-white/[0.05]">
              <div>
                <h3 className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">Verified Catalysts</h3>
                <ul className="mt-2 list-disc pl-4 space-y-1 text-xs text-[#777B86] dark:text-[#A0A0A0]">
                  {response.aiSynthesis.catalysts.map((c, i) => <li key={i}>{c}</li>)}
                </ul>
              </div>
              <div>
                <h3 className="text-xs font-semibold text-red-700 dark:text-red-400">Key Risks &amp; Counter-Thesis</h3>
                <ul className="mt-2 list-disc pl-4 space-y-1 text-xs text-[#777B86] dark:text-[#A0A0A0]">
                  {response.aiSynthesis.keyRisks.map((r, i) => <li key={i}>{r}</li>)}
                </ul>
              </div>
            </div>
            {response.aiSynthesis.citations.length > 0 && (
              <div className="pt-3 border-t border-[#E7E8EA] dark:border-white/[0.05] flex flex-wrap gap-3 text-xs">
                <span className="text-[#777B86] dark:text-[#898989]">Citations:</span>
                {response.aiSynthesis.citations.map((c, i) => (
                  <a key={i} href={c.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[#17191C] dark:text-[#E7E7E7] hover:underline">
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
