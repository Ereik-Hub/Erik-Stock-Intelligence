import { BarChart2, Play, RotateCcw, Search, SlidersHorizontal } from 'lucide-react';
import React from 'react';
import type { HorizonId, HorizonScanResponse, HorizonScanSetupRow } from '../shared/types.ts';

export interface HorizonScannerFilters {
  query: string;
  exchange: 'ALL' | 'NSE' | 'BSE';
  sector: string;
  minScore: string;
  minRewardToRisk: string;
  approvedOnly: boolean;
}

const SECTOR_OPTIONS = [
  'ALL',
  'Banking',
  'IT',
  'Energy',
  'Pharma',
  'Auto',
  'FMCG',
  'Metals',
  'Defence',
  'Consumer',
  'Financial Services',
  'Infrastructure',
];

const HORIZON_LABEL: Record<HorizonId, string> = {
  intraday: 'Intraday',
  btst: 'BTST',
  swing: 'Swing',
  short_term: 'Short-Term',
  long_term: 'Long-Term',
  multibagger: 'Multibagger',
};

interface Props {
  horizon: HorizonId;
  activeSymbol: string;
  scanResult: HorizonScanResponse | null;
  scanning: boolean;
  scanningNextBatch?: boolean;
  error: string | null;
  filters: HorizonScannerFilters;
  onChangeFilters: (next: HorizonScannerFilters) => void;
  onRunScan: (appendNextBatch?: boolean) => void;
  onResetFiltersAndScan: () => void;
  onSelectSymbol: (symbol: string) => void;
  onOpenChart: (symbol: string) => void;
  onSendRowToRiskSizer: (row: HorizonScanSetupRow) => void;
  onOpenPaperTradeRow: (row: HorizonScanSetupRow) => void;
}

export const HorizonScannerPanel: React.FC<Props> = ({
  horizon,
  activeSymbol,
  scanResult,
  scanning,
  scanningNextBatch = false,
  error,
  filters,
  onChangeFilters,
  onRunScan,
  onResetFiltersAndScan,
  onSelectSymbol,
  onOpenChart,
  onSendRowToRiskSizer,
  onOpenPaperTradeRow,
}) => {
  const items = scanResult?.items ?? [];
  const totalIndexed = scanResult?.totalIndexed ?? 0;
  const matchedCount = scanResult?.matchedUniverseCount ?? 0;
  const scannedCount = scanResult?.scannedCount ?? 0;
  const hasNextBatch = scanResult?.nextOffset !== null && scanResult?.nextOffset !== undefined;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onRunScan(false);
  };

  return (
    <section className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 overflow-hidden">
      {/* Header */}
      <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <SlidersHorizontal className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Full-Universe {HORIZON_LABEL[horizon]} Trade Setup Scanner
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Searches all NSE &amp; BSE equities and filters setups with validated Entry, Target Exit, and Stop-Loss bounds
            </p>
          </div>
        </div>
        <div className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
          {totalIndexed > 0
            ? `${totalIndexed.toLocaleString('en-IN')} NSE/BSE stocks indexed`
            : 'Full NSE/BSE catalog'}
        </div>
      </div>

      {/* Filter Bar */}
      <form
        onSubmit={handleSubmit}
        className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 space-y-3"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 text-xs">
          {/* Search Input */}
          <div className="lg:col-span-4">
            <label className="block text-slate-500 dark:text-slate-400 mb-1">
              Ticker / BSE Code / Company
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={filters.query}
                onChange={(e) => onChangeFilters({ ...filters, query: e.target.value })}
                placeholder="Search all 7,800+ NSE/BSE stocks, BSE code, or sector..."
                className="w-full pl-8 pr-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          {/* Exchange Segmented Toggle */}
          <div className="lg:col-span-2">
            <label className="block text-slate-500 dark:text-slate-400 mb-1">Exchange</label>
            <div className="grid grid-cols-3 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded">
              {(['ALL', 'NSE', 'BSE'] as const).map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => onChangeFilters({ ...filters, exchange: ex })}
                  className={`py-1 text-[11px] font-medium rounded transition-colors ${
                    filters.exchange === ex
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>

          {/* Sector */}
          <div className="lg:col-span-2">
            <label className="block text-slate-500 dark:text-slate-400 mb-1">Sector</label>
            <select
              value={filters.sector}
              onChange={(e) => onChangeFilters({ ...filters, sector: e.target.value })}
              className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              {SECTOR_OPTIONS.map((sec) => (
                <option key={sec} value={sec}>
                  {sec === 'ALL' ? 'All Sectors' : sec}
                </option>
              ))}
            </select>
          </div>

          {/* Min Score */}
          <div className="lg:col-span-2">
            <label className="block text-slate-500 dark:text-slate-400 mb-1">Min Score (0–100)</label>
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              value={filters.minScore}
              onChange={(e) => onChangeFilters({ ...filters, minScore: e.target.value })}
              className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          {/* Min R:R */}
          <div className="lg:col-span-2">
            <label className="block text-slate-500 dark:text-slate-400 mb-1">Min R:R (Multiple)</label>
            <input
              type="number"
              min={0}
              max={20}
              step={0.1}
              value={filters.minRewardToRisk}
              onChange={(e) => onChangeFilters({ ...filters, minRewardToRisk: e.target.value })}
              className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={filters.approvedOnly}
              onChange={(e) => onChangeFilters({ ...filters, approvedOnly: e.target.checked })}
              className="rounded border-slate-300"
            />
            <span>Approved &amp; Valid Levels Only (Entry &gt; Stop &gt; 0, Target &gt; Entry)</span>
          </label>

          <div className="flex flex-wrap items-center gap-2">
            {hasNextBatch && (
              <button
                type="button"
                disabled={scanning}
                onClick={() => onRunScan(true)}
                className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-white dark:hover:bg-slate-900 disabled:opacity-50 whitespace-nowrap"
              >
                {scanningNextBatch ? 'Scanning Next Batch...' : 'Scan Next Batch'}
              </button>
            )}
            <button
              type="submit"
              disabled={scanning}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white rounded-md disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="w-3 h-3" />
              <span>{scanning && !scanningNextBatch ? 'Scanning Live Universe...' : 'Scan Universe'}</span>
            </button>
          </div>
        </div>
      </form>

      {/* Error Notice */}
      {error && (
        <div className="px-5 py-3 border-b border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/20 text-xs text-red-700 dark:text-red-400">
          {error}
        </div>
      )}

      {/* Meta Strip */}
      <div className="px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <div>
          <span className="font-medium text-slate-800 dark:text-slate-200">
            Qualified Setups: {items.length}
          </span>
          {scanResult && (
            <span className="ml-2 font-mono-tabular">
              (evaluated {scannedCount} of {matchedCount.toLocaleString('en-IN')} matched equities)
            </span>
          )}
        </div>
        <div className="font-mono-tabular">
          Sorted by Gate · Score · R:R
          {scanResult?.evaluatedAt
            ? ` · Updated ${new Date(scanResult.evaluatedAt).toLocaleTimeString('en-IN')}`
            : ''}
        </div>
      </div>

      {/* Table / Loading / Empty State */}
      {scanning && items.length === 0 ? (
        <div className="p-5 space-y-2.5">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-10 rounded bg-slate-100 dark:bg-slate-800/70 animate-pulse"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="p-8 text-center space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {scanResult
              ? `No setups matched Score ≥ ${filters.minScore || '58'}, R:R ≥ ${filters.minRewardToRisk || '1.5'}x${filters.approvedOnly ? ', and Approved Gate' : ''} in this cohort.`
              : 'Click Scan Universe to filter live NSE & BSE equities with Entry, Target Exit, and Stop-Loss levels.'}
          </p>
          {scanResult && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={onResetFiltersAndScan}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Show Sub-Threshold / Blocked</span>
              </button>
              {hasNextBatch && (
                <button
                  type="button"
                  onClick={() => onRunScan(true)}
                  className="px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 whitespace-nowrap"
                >
                  Scan Next Batch
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="text-left py-2.5 px-4 font-medium">Stock</th>
                <th className="text-right py-2.5 px-3 font-medium">Score</th>
                <th className="text-right py-2.5 px-3 font-medium">Entry (₹)</th>
                <th className="text-right py-2.5 px-3 font-medium">Target Exit (₹)</th>
                <th className="text-right py-2.5 px-3 font-medium">Stop-Loss (₹)</th>
                <th className="text-right py-2.5 px-3 font-medium">R:R</th>
                <th className="text-center py-2.5 px-3 font-medium">Gate</th>
                <th className="text-right py-2.5 px-4 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {items.map((row) => {
                const isSelected = row.symbol === activeSymbol;
                const isApproved = row.gateStatus === 'APPROVED';
                return (
                  <tr
                    key={row.symbol}
                    onClick={() => onSelectSymbol(row.symbol)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-blue-50/70 dark:bg-blue-950/35'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <td className="py-2.5 px-4 max-w-[240px]">
                      <div className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {row.ticker}
                        <span className="ml-1.5 font-normal text-slate-400">· {row.exchange}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {row.companyName} · {row.sector}
                      </div>
                    </td>

                    <td className="py-2.5 px-3 text-right font-mono-tabular whitespace-nowrap">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {row.researchScore}/100
                      </span>
                      <div className="text-[10px] text-slate-500">{row.scoreBand}</div>
                    </td>

                    <td className="py-2.5 px-3 text-right font-mono-tabular font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      ₹{row.entryPrice.toFixed(2)}
                    </td>

                    <td className="py-2.5 px-3 text-right font-mono-tabular whitespace-nowrap">
                      <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                        ₹{row.targetBase.toFixed(2)}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        ₹{row.targetConservative.toFixed(1)} · ₹{row.targetStretch.toFixed(1)}
                      </div>
                    </td>

                    <td className="py-2.5 px-3 text-right font-mono-tabular whitespace-nowrap">
                      <div className="font-semibold text-red-700 dark:text-red-400">
                        ₹{row.stopLoss.toFixed(2)}
                      </div>
                      <div className="text-[10px] text-slate-500">-{row.stopLossPct.toFixed(2)}%</div>
                    </td>

                    <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {row.rewardToRisk.toFixed(2)}R
                    </td>

                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      <span
                        className={`font-medium ${
                          isApproved
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-700 dark:text-red-400'
                        }`}
                      >
                        {isApproved ? 'APPROVED' : row.gateStatus}
                      </span>
                    </td>

                    <td
                      className="py-2.5 px-4 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenChart(row.symbol)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-400 rounded hover:bg-blue-100 dark:hover:bg-blue-900/50 whitespace-nowrap"
                        >
                          <BarChart2 className="w-3 h-3" />
                          <span>Chart</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectSymbol(row.symbol)}
                          className="px-2 py-1 text-[11px] font-medium border border-slate-200 dark:border-slate-700 rounded hover:bg-white dark:hover:bg-slate-900 whitespace-nowrap"
                        >
                          Load
                        </button>
                        <button
                          type="button"
                          onClick={() => onSendRowToRiskSizer(row)}
                          className="px-2 py-1 text-[11px] font-medium border border-slate-200 dark:border-slate-700 rounded hover:bg-white dark:hover:bg-slate-900 whitespace-nowrap"
                        >
                          Size
                        </button>
                        {isApproved && (
                          <button
                            type="button"
                            onClick={() => onOpenPaperTradeRow(row)}
                            className="px-2 py-1 text-[11px] font-medium border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 rounded hover:bg-emerald-50 dark:hover:bg-emerald-950/40 whitespace-nowrap"
                          >
                            Paper
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
