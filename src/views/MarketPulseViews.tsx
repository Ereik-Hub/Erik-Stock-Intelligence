import { ArrowDown, ArrowUp, ArrowUpDown, BarChart2, ExternalLink, RefreshCw, Search } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { SectorRotationChart } from '../components/Charts.tsx';
import { MarketDepthPanel } from '../components/AngelOnePanels.tsx';
import {
  sortAndFilterSectorRows,
  type QuadrantFilter,
  type SectorSortKey,
  type SortDirection,
} from '../quant/sectorMatrix.ts';
import type {
  CitationItem,
  FiiDiiSummary,
  IndexSnapshot,
  MarketDepthSnapshot,
  QuoteSnapshot,
  SectorRotationRow,
  VerifiedNewsItem,
} from '../shared/types.ts';

interface MarketOverviewData {
  indices: IndexSnapshot[];
  sectors: SectorRotationRow[];
  universeStats?: { totalIndexed: number; nseCount: number; bseCount: number };
  fetchedAt: string;
}

export const LiveMarketDashboardView: React.FC<{
  overview: MarketOverviewData | null;
  overviewLoading: boolean;
  overviewError: string | null;
  onRefreshOverview: () => void;
  activeQuote: QuoteSnapshot | null;
  marketDepth: MarketDepthSnapshot | null;
  angelConnected: boolean;
  onSelectSymbol: (sym: string) => void;
  onOpenChart: (sym: string) => void;
  onNavigateModule: (mod: string) => void;
}> = ({
  overview,
  overviewLoading,
  overviewError,
  onRefreshOverview,
  activeQuote,
  marketDepth,
  angelConnected,
  onSelectSymbol,
  onOpenChart,
  onNavigateModule,
}) => {
  const quickTickers = ['RELIANCE.NS', 'TCS.NS', 'HDFCBANK.NS', 'ICICIBANK.NS', 'INFY.NS', 'SBIN.NS', 'LT.NS', 'TATAMOTORS.NS'];
  const stats = overview?.universeStats;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Live Indian Market Pulse
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {stats
              ? `${stats.totalIndexed.toLocaleString('en-IN')} indexed equities (${stats.nseCount.toLocaleString('en-IN')} NSE · ${stats.bseCount.toLocaleString('en-IN')} BSE)`
              : 'All NSE & BSE listed equities'}{' '}
            · Real-time 3s equity / 15s index sync
          </p>
        </div>
        <button
          type="button"
          onClick={onRefreshOverview}
          disabled={overviewLoading}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${overviewLoading ? 'animate-spin' : ''}`} />
          <span>Refresh Market Feed</span>
        </button>
      </div>

      {overviewError && (
        <div className="p-4 border border-red-200 dark:border-red-900 rounded-lg bg-red-50/70 dark:bg-red-950/20 text-sm text-red-700 dark:text-red-400">
          {overviewError}
        </div>
      )}

      {/* Indices Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        {overviewLoading && !overview
          ? Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="h-28 border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900 animate-pulse"
              />
            ))
          : (overview?.indices ?? []).map((idx) => {
              const pos = idx.change >= 0;
              return (
                <div
                  key={idx.symbol}
                  className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900"
                >
                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-medium text-slate-700 dark:text-slate-300">{idx.name}</span>
                    <span>{idx.stale ? 'Delayed' : 'Current'}</span>
                  </div>
                  <div className="mt-2 text-xl font-bold font-mono-tabular text-slate-900 dark:text-slate-100">
                    {idx.price.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </div>
                  <div
                    className={`mt-1 text-xs font-mono-tabular font-medium ${
                      pos ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                    }`}
                  >
                    {pos ? '+' : ''}
                    {idx.change.toFixed(2)} ({pos ? '+' : ''}
                    {idx.changePct.toFixed(2)}%)
                  </div>
                  <div className="mt-2 text-[11px] text-slate-400 font-mono-tabular">
                    H {idx.dayHigh.toFixed(1)} · L {idx.dayLow.toFixed(1)}
                  </div>
                </div>
              );
            })}
      </div>

      {/* Active Equity Focus & Quick Universe Switcher */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Active Equity Workbench
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Click any symbol to load live OHLCV & fundamentals
            </span>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {quickTickers.map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => onSelectSymbol(sym)}
                className={`px-3 py-1.5 text-xs font-mono-tabular rounded-md border transition-colors whitespace-nowrap ${
                  activeQuote?.symbol === sym
                    ? 'bg-blue-700 text-white border-blue-700 dark:bg-blue-600 dark:border-blue-600'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {sym}
              </button>
            ))}
          </div>

          {activeQuote && (
            <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Selected Equity</div>
                  <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {activeQuote.ticker} · {activeQuote.exchange}
                  </div>
                  <div className="text-xs text-slate-500 truncate">{activeQuote.companyName}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Last Traded Price</div>
                  <div className="mt-1 text-lg font-bold font-mono-tabular text-slate-900 dark:text-slate-100">
                    ₹{activeQuote.price.toFixed(2)}
                  </div>
                  <div
                    className={`text-xs font-mono-tabular ${
                      activeQuote.change >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                    }`}
                  >
                    {activeQuote.change >= 0 ? '+' : ''}
                    {activeQuote.changePct.toFixed(2)}%
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Volume / 20D Avg</div>
                  <div className="mt-1 text-sm font-mono-tabular text-slate-900 dark:text-slate-100">
                    {(activeQuote.volume / 1e5).toFixed(2)}L
                  </div>
                  <div className="text-xs text-slate-500 font-mono-tabular">
                    Avg {(activeQuote.avgVolume20d / 1e5).toFixed(2)}L
                  </div>
                </div>
                <div className="flex flex-col justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenChart(activeQuote.symbol)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-md whitespace-nowrap"
                  >
                    <BarChart2 className="w-3.5 h-3.5" />
                    <span>Open Live Chart</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateModule('swing')}
                    className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    Run Horizon Analysis
                  </button>
                </div>
              </div>
              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Source: {activeQuote.sourceName} · Updated {new Date(activeQuote.dataTimestamp).toLocaleTimeString('en-IN')}
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateModule('angel_one')}
                  className="text-blue-700 dark:text-blue-400 hover:underline font-medium"
                >
                  {angelConnected ? 'Manage Angel One Live Session' : 'Connect Angel One SmartAPI Live Feed'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Sector Snapshot */}
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              NIFTY Sector Leaders
            </h2>
            <button
              type="button"
              onClick={() => onNavigateModule('sector_rotation')}
              className="text-xs text-blue-700 dark:text-blue-400 hover:underline"
            >
              Full Rotation
            </button>
          </div>
          <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            {(overview?.sectors ?? []).slice(0, 6).map((s) => (
              <div key={s.sector} className="py-2 flex items-center justify-between text-xs">
                <div>
                  <span className="font-medium text-slate-900 dark:text-slate-100">{s.sector}</span>
                  <span className="text-slate-400 ml-2">· {s.quadrant}</span>
                </div>
                <span
                  className={`font-mono-tabular font-medium ${
                    (s.change1D ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                  }`}
                >
                  {(s.change1D ?? 0) >= 0 ? '+' : ''}
                  {s.change1D?.toFixed(2) ?? '—'}%
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Live 5-Level Order Book Depth (Angel One SmartAPI) */}
      <MarketDepthPanel
        depth={marketDepth}
        symbol={activeQuote?.symbol}
        onOpenAngelGuide={() => onNavigateModule('angel_one')}
      />
    </div>
  );
};

export const SectorRotationView: React.FC<{
  sectors: SectorRotationRow[];
  loading: boolean;
  onRefresh: () => void;
}> = ({ sectors, loading, onRefresh }) => {
  const [sortKey, setSortKey] = useState<SectorSortKey>('relativeStrengthVsNifty');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [quadrantFilter, setQuadrantFilter] = useState<QuadrantFilter>('ALL');

  const sortedSectors = useMemo(
    () =>
      sortAndFilterSectorRows(sectors, {
        sortKey,
        sortDir,
        quadrant: quadrantFilter,
      }),
    [sectors, sortKey, sortDir, quadrantFilter],
  );

  const toggleHeaderSort = (key: SectorSortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'sector' ? 'asc' : 'desc');
    }
  };

  const renderSortIcon = (key: SectorSortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown className="w-3 h-3 text-slate-400 shrink-0" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-blue-700 dark:text-blue-400 shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-blue-700 dark:text-blue-400 shrink-0" />
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Market &amp; Sector Rotation Analysis
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Relative Strength vs NIFTY 50 across 1D, 1W, 1M, and 3M windows
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Recalculate Rotation</span>
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
            Relative Rotation Quadrant (3M RS vs 1M Momentum)
          </h2>
          <SectorRotationChart rows={sectors} />
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              NIFTY Sector Performance Matrix
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                aria-label="Filter by quadrant"
                value={quadrantFilter}
                onChange={(e) => setQuadrantFilter(e.target.value as QuadrantFilter)}
                className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="ALL">All Quadrants</option>
                <option value="Leading">Leading</option>
                <option value="Improving">Improving</option>
                <option value="Weakening">Weakening</option>
                <option value="Lagging">Lagging</option>
              </select>

              <select
                aria-label="Sort matrix column"
                value={sortKey}
                onChange={(e) => setSortKey(e.target.value as SectorSortKey)}
                className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="change1D">Sort: 1D</option>
                <option value="change1W">Sort: 1W</option>
                <option value="change1M">Sort: 1M</option>
                <option value="relativeStrengthVsNifty">Sort: 3M RS</option>
                <option value="sector">Sort: Sector</option>
                <option value="quadrant">Sort: Quadrant</option>
              </select>

              <div className="inline-flex p-0.5 bg-slate-100 dark:bg-slate-800 rounded">
                <button
                  type="button"
                  onClick={() => setSortDir('desc')}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    sortDir === 'desc'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {sortKey === 'sector' ? 'Z → A' : 'High → Low'}
                </button>
                <button
                  type="button"
                  onClick={() => setSortDir('asc')}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    sortDir === 'asc'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {sortKey === 'sector' ? 'A → Z' : 'Low → High'}
                </button>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="text-left py-2.5 px-4 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleHeaderSort('sector')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap"
                    >
                      <span>Sector</span>
                      {renderSortIcon('sector')}
                    </button>
                  </th>
                  {(
                    [
                      ['change1D', '1D'],
                      ['change1W', '1W'],
                      ['change1M', '1M'],
                      ['relativeStrengthVsNifty', '3M RS'],
                    ] as Array<[SectorSortKey, string]>
                  ).map(([colKey, label]) => (
                    <th key={colKey} className="text-right py-2.5 px-3 font-medium">
                      <button
                        type="button"
                        onClick={() => toggleHeaderSort(colKey)}
                        className="inline-flex items-center justify-end gap-1 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap"
                      >
                        <span>{label}</span>
                        {renderSortIcon(colKey)}
                      </button>
                    </th>
                  ))}
                  <th className="text-right py-2.5 px-4 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleHeaderSort('quadrant')}
                      className="inline-flex items-center justify-end gap-1 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap"
                    >
                      <span>Quadrant</span>
                      {renderSortIcon('quadrant')}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {sortedSectors.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 px-4 text-center text-slate-500 dark:text-slate-400">
                      No sectors match the {quadrantFilter} quadrant filter.
                    </td>
                  </tr>
                ) : (
                  sortedSectors.map((s) => (
                    <tr key={s.sector} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">{s.sector}</td>
                      {[s.change1D, s.change1W, s.change1M, s.relativeStrengthVsNifty].map((v, i) => (
                        <td
                          key={i}
                          className={`py-2.5 px-3 text-right font-mono-tabular ${
                            v === null
                              ? 'text-slate-400'
                              : v >= 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {v === null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`}
                        </td>
                      ))}
                      <td className="py-2.5 px-4 text-right font-medium text-slate-700 dark:text-slate-300">
                        {s.quadrant}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};

export const InstitutionalTrackerView: React.FC = () => {
  const [data, setData] = useState<FiiDiiSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadFiiDii = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/fii-dii');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load institutional flow data.');
      setData(json as FiiDiiSummary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch FII/DII data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFiiDii();
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Institutional Investment Activity Tracker (FII / DII)
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Grounded in NSE, NSDL, and SEBI provisional institutional flow disclosures with cited sources
          </p>
        </div>
        <button
          type="button"
          onClick={loadFiiDii}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Fetch Grounded FII/DII</span>
        </button>
      </div>

      {error && (
        <div className="p-4 border border-red-200 dark:border-red-900 rounded-lg bg-red-50/70 dark:bg-red-950/20 text-sm text-red-700 dark:text-red-400">
          {error}
        </div>
      )}

      {loading && !data && (
        <div className="h-44 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 animate-pulse" />
      )}

      {data && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900">
              <div className="text-xs text-slate-500 dark:text-slate-400">Session Reference</div>
              <div className="mt-2 text-lg font-semibold text-slate-900 dark:text-slate-100">
                {data.asOfDate}
              </div>
              <div className="mt-1 text-xs text-slate-400 font-mono-tabular">
                Verified {new Date(data.fetchedAt).toLocaleString('en-IN')}
              </div>
            </div>
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900">
              <div className="text-xs text-slate-500 dark:text-slate-400">FII / FPI Net Cash Activity</div>
              <div className="mt-2 text-lg font-bold font-mono-tabular text-slate-900 dark:text-slate-100">
                {data.fiiNetCashCr}
              </div>
            </div>
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900">
              <div className="text-xs text-slate-500 dark:text-slate-400">DII Net Cash Activity</div>
              <div className="mt-2 text-lg font-bold font-mono-tabular text-slate-900 dark:text-slate-100">
                {data.diiNetCashCr}
              </div>
            </div>
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Institutional Flow Summary & Sector Drivers
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{data.summary}</p>
            {data.drivers.length > 0 && (
              <ul className="list-disc pl-5 space-y-1.5 text-sm text-slate-600 dark:text-slate-300">
                {data.drivers.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            )}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-3 text-xs">
              <span className="text-slate-500">Cited Disclosures:</span>
              {data.citations.map((c, i) => (
                <a
                  key={i}
                  href={c.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline"
                >
                  <span>{c.title}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

function formatNewsDate(raw: string): string {
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return raw;
  return new Date(ts).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const VerifiedNewsView: React.FC<{ activeTicker?: string }> = ({ activeTicker }) => {
  const [topic, setTopic] = useState(
    activeTicker ? `${activeTicker} NSE BSE announcements` : 'NSE BSE RBI SEBI Indian equities',
  );
  const [items, setItems] = useState<VerifiedNewsItem[]>([]);
  const [citations, setCitations] = useState<CitationItem[]>([]);
  const [groundingNote, setGroundingNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runSearch = async (q: string) => {
    setLoading(true);
    setError(null);
    setGroundingNote(null);
    try {
      const res = await fetch(`/api/news?q=${encodeURIComponent(q)}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'News grounding failed.');
      setItems(json.items ?? []);
      setCitations(json.citations ?? []);
      setGroundingNote(typeof json.groundingNote === 'string' ? json.groundingNote : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch verified news.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    runSearch(topic);
  }, []);

  const quickTopics = [
    ...(activeTicker ? [`${activeTicker} NSE BSE announcements`] : []),
    'NSE BSE RBI SEBI Indian equities',
    'RBI Monetary Policy & India Macro',
    'SEBI Circulars & Exchange Filings',
    'FII DII Institutional Flows India',
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
          Verified News &amp; Sentiment Analysis
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Real-time Search &amp; verified Indian financial feed coverage across exchange filings, SEBI, RBI, and business publications
        </p>
      </div>

      <div className="space-y-2.5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            runSearch(topic);
          }}
          className="flex flex-col sm:flex-row gap-3"
        >
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="Search ticker, sector, RBI policy, or SEBI circular..."
              className="w-full pl-9 pr-4 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-2 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
          >
            {loading ? 'Searching Sources...' : 'Search Verified News'}
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500 dark:text-slate-400">Quick topics:</span>
          {quickTopics.map((q) => (
            <button
              key={q}
              type="button"
              disabled={loading}
              onClick={() => {
                setTopic(q);
                runSearch(q);
              }}
              className={`px-2.5 py-1 border rounded-md transition-colors whitespace-nowrap ${
                topic === q
                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-medium'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {q}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="p-4 border border-red-200 dark:border-red-900 rounded-lg bg-red-50/70 dark:bg-red-950/20 text-sm text-red-700 dark:text-red-400">
          {error}
        </div>
      )}

      {groundingNote && (
        <div className="p-3 border border-slate-200 dark:border-slate-800 rounded-lg bg-slate-50 dark:bg-slate-900/60 text-xs text-slate-600 dark:text-slate-300">
          {groundingNote}
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-28 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 animate-pulse"
            />
          ))}
        </div>
      ) : (
        <div className={`space-y-3 ${loading ? 'opacity-60 transition-opacity' : ''}`}>
          {items.map((item, idx) => (
            <div
              key={idx}
              className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  {item.sourceName} · {formatNewsDate(item.publishedDate)} · {item.impactHorizon}
                </span>
                <span
                  className={`font-medium ${
                    item.sentiment === 'Positive'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : item.sentiment === 'Negative'
                        ? 'text-red-700 dark:text-red-400'
                        : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Sentiment: {item.sentiment}
                </span>
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">{item.headline}</h3>
              <p className="text-sm text-slate-600 dark:text-slate-300">{item.summary}</p>
              {item.url && (
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-blue-700 dark:text-blue-400 hover:underline"
                >
                  <span>Verify Source Article</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          ))}
        </div>
      )}

      {citations.length > 0 && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-slate-50 dark:bg-slate-900/60 text-xs space-y-1.5">
          <div className="font-medium text-slate-700 dark:text-slate-300">Verified Source References</div>
          <div className="flex flex-wrap gap-4">
            {citations.map((c, i) => (
              <a
                key={i}
                href={c.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline"
              >
                <span>{c.title}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
