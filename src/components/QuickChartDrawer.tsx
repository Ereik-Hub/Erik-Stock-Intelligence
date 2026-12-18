import { ArrowUpRight, Layers, X } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import type { MarketDepthSnapshot, QuoteSnapshot } from '../shared/types.ts';
import { ComprehensiveChart } from './ComprehensiveChart.tsx';

interface QuickChartDrawerProps {
  open: boolean;
  symbol: string;
  initialQuote?: QuoteSnapshot | null;
  initialDepth?: MarketDepthSnapshot | null;
  liveSyncEnabled: boolean;
  onToggleLiveSync: () => void;
  onClose: () => void;
  onExpandFullTerminal: (symbol: string) => void;
  onOpenAngelGuide: () => void;
}

export const QuickChartDrawer: React.FC<QuickChartDrawerProps> = ({
  open,
  symbol,
  initialQuote,
  initialDepth,
  liveSyncEnabled,
  onToggleLiveSync,
  onClose,
  onExpandFullTerminal,
  onOpenAngelGuide,
}) => {
  const [drawerQuote, setDrawerQuote] = useState<QuoteSnapshot | null>(
    initialQuote?.symbol === symbol ? initialQuote : null,
  );
  const [drawerDepth, setDrawerDepth] = useState<MarketDepthSnapshot | null>(
    initialDepth?.symbol === symbol ? initialDepth : null,
  );
  const [showDepth, setShowDepth] = useState(false);

  useEffect(() => {
    if (initialQuote?.symbol === symbol) setDrawerQuote(initialQuote);
    else setDrawerQuote(null);
    if (initialDepth?.symbol === symbol) setDrawerDepth(initialDepth);
    else setDrawerDepth(null);
  }, [symbol, initialQuote, initialDepth]);

  // Real-time 3s live LTP + Angel One Depth poll while drawer is visible
  useEffect(() => {
    if (!open || !symbol || !liveSyncEnabled) return;
    let active = true;
    const poll = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(`/api/stocks/${encodeURIComponent(symbol)}/live`);
        if (!res.ok || !active) return;
        const json = (await res.json()) as {
          quote?: QuoteSnapshot;
          marketDepth?: MarketDepthSnapshot | null;
        };
        if (json.quote && active) setDrawerQuote(json.quote);
        if (json.marketDepth !== undefined && active) setDrawerDepth(json.marketDepth);
      } catch {
        // Keep last valid quote on transient network drop
      }
    };
    const id = window.setInterval(poll, 3_000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [open, symbol, liveSyncEnabled]);

  if (!open) return null;

  const ticker = drawerQuote?.ticker ?? symbol.replace(/\.(NS|BO)$/i, '');
  const exchange = drawerQuote?.exchange ?? (symbol.endsWith('.BO') ? 'BSE' : 'NSE');

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/60"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        aria-label={`Live interactive chart for ${ticker}`}
        className="w-full max-w-5xl h-full bg-white dark:bg-slate-950 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Drawer Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-950 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 font-mono-tabular whitespace-nowrap">
                {ticker} · {exchange}
              </h2>
              {drawerQuote && (
                <span className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[260px]">
                  {drawerQuote.companyName}
                </span>
              )}
            </div>
            {drawerQuote && (
              <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  LTP ₹{drawerQuote.price.toFixed(2)}
                </span>
                <span
                  className={
                    drawerQuote.change >= 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-red-700 dark:text-red-400'
                  }
                >
                  {drawerQuote.change >= 0 ? '+' : ''}
                  {drawerQuote.change.toFixed(2)} ({drawerQuote.change >= 0 ? '+' : ''}
                  {drawerQuote.changePct.toFixed(2)}%)
                </span>
                <span>
                  H ₹{drawerQuote.dayHigh.toFixed(2)} · L ₹{drawerQuote.dayLow.toFixed(2)}
                </span>
                <span>Vol {drawerQuote.volume.toLocaleString('en-IN')}</span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowDepth((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>{showDepth ? 'Hide Depth' : 'Market Depth'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onExpandFullTerminal(symbol);
                onClose();
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-blue-700 hover:bg-blue-800 text-white rounded whitespace-nowrap"
            >
              <span>Full Terminal</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close live chart drawer"
              className="p-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Drawer Content */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-4">
          <ComprehensiveChart
            symbol={symbol}
            liveQuote={drawerQuote}
            liveSyncEnabled={liveSyncEnabled}
            onToggleLiveSync={onToggleLiveSync}
            height={520}
            compact
            onQuoteSync={(q, d) => {
              setDrawerQuote((prev) => prev ?? q);
              if (d) setDrawerDepth(d);
            }}
          />

          {showDepth && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900">
              {drawerDepth ? (
                <div className="space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Angel One Live 5-Level Depth — {drawerDepth.tradingSymbol}
                    </span>
                    <span className="font-mono-tabular text-slate-500">
                      Spread ₹{drawerDepth.spreadInr?.toFixed(2) ?? '—'} · Total Buy{' '}
                      {drawerDepth.totalBuyQty.toLocaleString('en-IN')} / Sell{' '}
                      {drawerDepth.totalSellQty.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 font-mono-tabular">
                    <div>
                      <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 mb-1">
                        Bids (Buy)
                      </div>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {drawerDepth.bids.map((b, i) => (
                          <div key={i} className="py-1 flex justify-between">
                            <span>₹{b.price.toFixed(2)}</span>
                            <span>{b.quantity.toLocaleString('en-IN')} qty</span>
                            <span className="text-slate-400">{b.orders} ord</span>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] font-medium text-red-700 dark:text-red-400 mb-1">
                        Asks (Sell)
                      </div>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {drawerDepth.asks.map((a, i) => (
                          <div key={i} className="py-1 flex justify-between">
                            <span>₹{a.price.toFixed(2)}</span>
                            <span>{a.quantity.toLocaleString('en-IN')} qty</span>
                            <span className="text-slate-400">{a.orders} ord</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    Connect Angel One SmartAPI live session for 5-level Bid/Ask order book depth.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenAngelGuide();
                    }}
                    className="px-3 py-1.5 font-medium border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200"
                  >
                    Open Angel One Setup
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
