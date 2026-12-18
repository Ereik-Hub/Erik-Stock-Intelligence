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
    <section className="steep-panel overflow-hidden">
      <div className="px-6 py-4 border-b border-[#E7E8EA] dark:border-white/[0.05] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <SlidersHorizontal className="w-4 h-4 text-[#17191C] dark:text-[#E7E7E7] shrink-0" />
          <div>
            <h2 className="font-display text-lg font-normal text-[#17191C] dark:text-[#E7E7E7]">
              Full-Universe {HORIZON_LABEL[horizon]} Trade Setup Scanner
            </h2>
            <p className="text-xs text-[#777B86] dark:text-[#898989]">
              Searches all NSE &amp; BSE equities and filters setups with validated Entry, Target Exit, and Stop-Loss bounds
            </p>
          </div>
        </div>
        <div className="text-xs font-mono-tabular text-[#777B86] dark:text-[#898989]">
          {totalIndexed > 0
            ? `${totalIndexed.toLocaleString('en-IN')} NSE/BSE stocks indexed`
            : 'Full NSE/BSE catalog'}
        </div>
      </div>

      <form
        onSubmit={handleSubmit}
        className="p-5 border-b border-[#E7E8EA] dark:border-white/[0.05] bg-white/60 dark:bg-[#121212]/60 space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 text-xs">
          <div className="lg:col-span-4">
            <label className="block text-[#777B86] dark:text-[#898989] mb-1.5">
              Ticker / BSE Code / Company
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#777B86] dark:text-[#898989] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={filters.query}
                onChange={(e) => onChangeFilters({ ...filters, query: e.target.value })}
                placeholder="Search all 7,800+ NSE/BSE stocks, BSE code, or sector..."
                className="w-full h-9 pl-8 pr-3 border border-[#E7E8EA] dark:border-white/[0.08] rounded-full bg-white dark:bg-[#1A1A1A] text-[#17191C] dark:text-[#E7E7E7] font-mono-tabular focus:outline-none"
              />
            </div>
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[#777B86] dark:text-[#898989] mb-1.5">Exchange</label>
            <div className="grid grid-cols-3 h-9 p-0.5 bg-[#F2F2F3] dark:bg-[#121212] border border-[#E7E8EA] dark:border-white/[0.06] rounded-full">
              {(['ALL', 'NSE', 'BSE'] as const).map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => onChangeFilters({ ...filters, exchange: ex })}
                  className={`text-[11px] font-medium rounded-full transition-colors ${
                    filters.exchange === ex
                      ? 'bg-[#17191C] text-white dark:bg-white dark:text-black'
                      : 'text-[#777B86] dark:text-[#898989] hover:text-[#17191C] dark:hover:text-[#E7E7E7]'
                  }`}
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[#777B86] dark:text-[#898989] mb-1.5">Sector</label>
            <select
              value={filters.sector}
              onChange={(e) => onChangeFilters({ ...filters, sector: e.target.value })}
              className="w-full h-9 px-3 border border-[#E7E8EA] dark:border-white/[0.08] rounded-full bg-white dark:bg-[#1A1A1A] text-[#17191C] dark:text-[#E7E7E7] focus:outline-none"
            >
              {SECTOR_OPTIONS.map((sec) => (
                <option key={sec} value={sec}>
                  {sec === 'ALL' ? 'All Sectors' : sec}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[#777B86] dark:text-[#898989] mb-1.5">Min Score (0–100)</label>
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              value={filters.minScore}
              onChange={(e) => onChangeFilters({ ...filters, minScore: e.target.value })}
              className="w-full h-9 px-3 border border-[#E7E8EA] dark:border-white/[0.08] rounded-full bg-white dark:bg-[#1A1A1A] text-[#17191C] dark:text-[#E7E7E7] font-mono-tabular focus:outline-none"
            />
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[#777B86] dark:text-[#898989] mb-1.5">Min R:R (Multiple)</label>
            <input
              type="number"
              min={0}
              max={20}
              step={0.1}
              value={filters.minRewardToRisk}
              onChange={(e) => onChangeFilters({ ...filters, minRewardToRisk: e.target.value })}
              className="w-full h-9 px-3 border border-[#E7E8EA] dark:border-white/[0.08] rounded-full bg-white dark:bg-[#1A1A1A] text-[#17191C] dark:text-[#E7E7E7] font-mono-tabular focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-[#777B86] dark:text-[#A0A0A0] cursor-pointer">
            <input
              type="checkbox"
              checked={filters.approvedOnly}
              onChange={(e) => onChangeFilters({ ...filters, approvedOnly: e.target.checked })}
              className="rounded border-[#E7E8EA] dark:border-white/20"
            />
            <span>Approved &amp; Valid Levels Only (Entry &gt; Stop &gt; 0, Target &gt; Entry)</span>
          </label>

          <div className="flex flex-wrap items-center gap-2.5">
            {hasNextBatch && (
              <button
                type="button"
                disabled={scanning}
                onClick={() => onRunScan(true)}
                className="steep-pill-ghost h-9 px-4 text-xs font-medium disabled:opacity-50"
              >
                {scanningNextBatch ? 'Scanning Next Batch...' : 'Scan Next Batch'}
              </button>
            )}
            <button
              type="submit"
              disabled={scanning}
              className="steep-pill-primary h-9 px-5 text-xs font-medium disabled:opacity-50"
            >
              <Play className="w-3 h-3" />
              <span>{scanning && !scanningNextBatch ? 'Scanning Live Universe...' : 'Scan Universe'}</span>
            </button>
          </div>
        </div>
      </form>

      {error && (
        <div className="px-6 py-3 border-b border-red-200 dark:border-red-900/50 bg-red-50/70 dark:bg-red-950/20 text-xs text-red-700 dark:text-red-400">
          {error}
        </div>
      )}

      <div className="px-6 py-3 border-b border-[#E7E8EA] dark:border-white/[0.05] flex flex-wrap items-center justify-between gap-2 text-xs text-[#777B86] dark:text-[#898989]">
        <div>
          <span className="font-medium text-[#17191C] dark:text-[#E7E7E7]">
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

      {scanning && items.length === 0 ? (
        <div className="p-6 space-y-2.5">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-10 rounded-[16px] bg-[#F2F2F3] dark:bg-white/[0.04]"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="p-8 text-center space-y-3">
          <p className="text-sm text-[#777B86] dark:text-[#A0A0A0]">
            {scanResult
              ? `No setups matched Score ≥ ${filters.minScore || '58'}, R:R ≥ ${filters.minRewardToRisk || '1.5'}x${filters.approvedOnly ? ', and Approved Gate' : ''} in this cohort.`
              : 'Click Scan Universe to filter live NSE & BSE equities with Entry, Target Exit, and Stop-Loss levels.'}
          </p>
          {scanResult && (
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={onResetFiltersAndScan}
                className="steep-pill-ghost h-9 px-4 text-xs font-medium"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Show Sub-Threshold / Blocked</span>
              </button>
              {hasNextBatch && (
                <button
                  type="button"
                  onClick={() => onRunScan(true)}
                  className="steep-pill-primary h-9 px-4 text-xs font-medium"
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
              <tr className="border-b border-[#E7E8EA] dark:border-white/[0.05] text-[#777B86] dark:text-[#898989]">
                <th className="text-left py-3 px-6 font-medium">Stock</th>
                <th className="text-right py-3 px-3 font-medium">Score</th>
                <th className="text-right py-3 px-3 font-medium">Entry (₹)</th>
                <th className="text-right py-3 px-3 font-medium">Target Exit (₹)</th>
                <th className="text-right py-3 px-3 font-medium">Stop-Loss (₹)</th>
                <th className="text-right py-3 px-3 font-medium">R:R</th>
                <th className="text-center py-3 px-3 font-medium">Gate</th>
                <th className="text-right py-3 px-6 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7E8EA] dark:divide-white/[0.05]">
              {items.map((row) => {
                const isSelected = row.symbol === activeSymbol;
                const isApproved = row.gateStatus === 'APPROVED';
                return (
                  <tr
                    key={row.symbol}
                    onClick={() => onSelectSymbol(row.symbol)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#17191C]/[0.04] dark:bg-white/[0.06]'
                        : 'hover:bg-[#FAFAFB] dark:hover:bg-white/[0.03]'
                    }`}
                  >
                    <td className="py-3 px-6 max-w-[240px]">
                      <div className="font-mono-tabular font-semibold text-[#17191C] dark:text-[#E7E7E7] truncate">
                        {row.ticker}
                        <span className="ml-1.5 font-normal text-[#777B86] dark:text-[#898989]">
                          · {row.exchange}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#777B86] dark:text-[#898989] truncate">
                        {row.companyName} · {row.sector}
                      </div>
                    </td>

                    <td className="py-3 px-3 text-right font-mono-tabular whitespace-nowrap">
                      <span className="font-semibold text-[#17191C] dark:text-[#E7E7E7]">
                        {row.researchScore}/100
                      </span>
                      <div className="text-[10px] text-[#777B86] dark:text-[#898989]">{row.scoreBand}</div>
                    </td>

                    <td className="py-3 px-3 text-right font-mono-tabular font-medium text-[#17191C] dark:text-[#E7E7E7] whitespace-nowrap">
                      ₹{row.entryPrice.toFixed(2)}
                    </td>

                    <td className="py-3 px-3 text-right font-mono-tabular whitespace-nowrap">
                      <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                        ₹{row.targetBase.toFixed(2)}
                      </div>
                      <div className="text-[10px] text-[#777B86] dark:text-[#898989]">
                        ₹{row.targetConservative.toFixed(1)} · ₹{row.targetStretch.toFixed(1)}
                      </div>
                    </td>

                    <td className="py-3 px-3 text-right font-mono-tabular whitespace-nowrap">
                      <div className="font-semibold text-red-700 dark:text-red-400">
                        ₹{row.stopLoss.toFixed(2)}
                      </div>
                      <div className="text-[10px] text-[#777B86] dark:text-[#898989]">
                        -{row.stopLossPct.toFixed(2)}%
                      </div>
                    </td>

                    <td className="py-3 px-3 text-right font-mono-tabular font-semibold text-[#17191C] dark:text-[#E7E7E7] whitespace-nowrap">
                      {row.rewardToRisk.toFixed(2)}R
                    </td>

                    <td className="py-3 px-3 text-center whitespace-nowrap">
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
                      className="py-3 px-6 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenChart(row.symbol)}
                          className="steep-pill-primary h-7 px-3 text-[11px] font-medium"
                        >
                          <BarChart2 className="w-3 h-3" />
                          <span>Chart</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectSymbol(row.symbol)}
                          className="steep-pill-ghost h-7 px-2.5 text-[11px] font-medium"
                        >
                          Load
                        </button>
                        <button
                          type="button"
                          onClick={() => onSendRowToRiskSizer(row)}
                          className="steep-pill-ghost h-7 px-2.5 text-[11px] font-medium"
                        >
                          Size
                        </button>
                        {isApproved && (
                          <button
                            type="button"
                            onClick={() => onOpenPaperTradeRow(row)}
                            className="h-7 px-2.5 text-[11px] font-medium border border-emerald-300 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-400 rounded-full hover:bg-emerald-50 dark:hover:bg-emerald-950/30 whitespace-nowrap"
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
