import { AlertTriangle, BarChart2, Bell, Bookmark, CheckCircle2, Play, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { EquityCurveChart } from '../components/Charts.tsx';
import {
  addPortfolioPosition,
  closePortfolioPosition,
  createAlert,
  createWatchlist,
  deleteAlert,
  deletePortfolioPosition,
  deleteWatchlist,
  listAlerts,
  listAuditLogs,
  listBacktestRuns,
  listPortfolioPositions,
  listScoringModels,
  listWatchlists,
  saveBacktestRun,
  toggleAlert,
  updateResearchOutcome,
  updateWatchlistSymbols,
  upsertScoringModel,
  type StoredAuditLog,
  type StoredBacktestRun,
  type StoredPortfolioPosition,
  type StoredPriceAlert,
  type StoredResearchReport,
  type StoredWatchlist,
} from '../lib/firestoreStore.ts';
import { DEFAULT_SCORING_MODELS } from '../quant/scoring.ts';
import type {
  BacktestResult,
  BacktestStrategyId,
  HorizonId,
  QuoteSnapshot,
  RiskCalculationResult,
  ScoringModelDefinition,
  TechnicalSummary,
  UserRole,
} from '../shared/types.ts';

export const BacktestingView: React.FC<{
  activeSymbol: string;
  userUid: string | null;
}> = ({ activeSymbol, userUid }) => {
  const [strategy, setStrategy] = useState<BacktestStrategyId>('EMA_CROSSOVER');
  const [range, setRange] = useState<'1y' | '2y' | '5y'>('2y');
  const [mode, setMode] = useState<'DELIVERY' | 'INTRADAY'>('DELIVERY');
  const [initialCapital, setInitialCapital] = useState(500000);
  const [inSamplePct, setInSamplePct] = useState(70);
  const [slippageBps, setSlippageBps] = useState(10);
  const [stopLossPct, setStopLossPct] = useState(5);
  const [takeProfitPct, setTakeProfitPct] = useState(12);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [savedRuns, setSavedRuns] = useState<StoredBacktestRun[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (userUid) {
      listBacktestRuns(userUid).then(setSavedRuns).catch(() => {});
    }
  }, [userUid]);

  const runBacktest = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/backtest/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: activeSymbol,
          strategy,
          range,
          mode,
          initialCapital,
          inSamplePct,
          slippageBps,
          stopLossPct,
          takeProfitPct,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Backtest failed.');
      setResult(json as BacktestResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backtest execution failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!userUid || !result) return;
    setSaving(true);
    try {
      await saveBacktestRun(userUid, result);
      const updated = await listBacktestRuns(userUid);
      setSavedRuns(updated);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Walk-Forward Strategy Backtesting — {activeSymbol}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Next-bar open execution (no look-ahead) · Corporate-action adjusted OHLCV · Indian STT, brokerage, SEBI & stamp duty
          </p>
        </div>
        <div className="flex items-center gap-2">
          {result && userUid && (
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="px-3.5 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {saving ? 'Saving...' : 'Save Run'}
            </button>
          )}
          <button
            type="button"
            onClick={runBacktest}
            disabled={loading}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{loading ? 'Simulating...' : 'Run Walk-Forward Test'}</span>
          </button>
        </div>
      </div>

      {/* Controls */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 text-xs">
        <div className="col-span-2">
          <label className="block text-slate-500 mb-1">Strategy</label>
          <select value={strategy} onChange={(e) => setStrategy(e.target.value as BacktestStrategyId)} className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
            <option value="EMA_CROSSOVER">EMA 9/21 Crossover</option>
            <option value="RSI_MEAN_REVERSION">RSI-14 Mean Reversion</option>
            <option value="MACD_MOMENTUM">MACD Histogram Momentum</option>
            <option value="SUPERTREND_FOLLOW">Supertrend (10,3) Trend</option>
            <option value="BOLLINGER_BREAKOUT">Bollinger Upper Breakout</option>
          </select>
        </div>
        <div>
          <label className="block text-slate-500 mb-1">History</label>
          <select value={range} onChange={(e) => setRange(e.target.value as '1y' | '2y' | '5y')} className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
            <option value="1y">1 Year</option>
            <option value="2y">2 Years</option>
            <option value="5y">5 Years</option>
          </select>
        </div>
        <div>
          <label className="block text-slate-500 mb-1">Tax / STT Mode</label>
          <select value={mode} onChange={(e) => setMode(e.target.value as 'DELIVERY' | 'INTRADAY')} className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
            <option value="DELIVERY">Delivery (0.1% STT)</option>
            <option value="INTRADAY">Intraday (0.025% STT)</option>
          </select>
        </div>
        <div>
          <label className="block text-slate-500 mb-1">Capital (₹)</label>
          <input type="number" value={initialCapital} onChange={(e) => setInitialCapital(Number(e.target.value))} className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" />
        </div>
        <div>
          <label className="block text-slate-500 mb-1">In-Sample %</label>
          <input type="number" min={50} max={85} value={inSamplePct} onChange={(e) => setInSamplePct(Number(e.target.value))} className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" />
        </div>
        <div>
          <label className="block text-slate-500 mb-1">Stop / Target %</label>
          <div className="flex gap-1">
            <input type="number" value={stopLossPct} onChange={(e) => setStopLossPct(Number(e.target.value))} className="w-1/2 px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" title="Stop Loss %" />
            <input type="number" value={takeProfitPct} onChange={(e) => setTakeProfitPct(Number(e.target.value))} className="w-1/2 px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" title="Take Profit %" />
          </div>
        </div>
        <div>
          <label className="block text-slate-500 mb-1">Slippage (bps)</label>
          <input type="number" value={slippageBps} onChange={(e) => setSlippageBps(Number(e.target.value))} className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" />
        </div>
      </div>

      {error && (
        <div className="p-4 border border-red-200 dark:border-red-900 rounded-lg text-sm text-red-700 dark:text-red-400">
          {error}
        </div>
      )}

      {result && (
        <div className="space-y-5">
          <div className="p-4 border border-amber-200 dark:border-amber-900 rounded-lg bg-amber-50/70 dark:bg-amber-950/20 text-xs text-amber-900 dark:text-amber-300 space-y-1">
            {result.biasWarnings.map((w, i) => (
              <div key={i} className="flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{w}</span>
              </div>
            ))}
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 mb-2">
              <span>Equity Curve (Blue) vs Buy & Hold Benchmark (Dashed)</span>
              <span className="font-mono-tabular">
                IS: {result.inSampleRange} · OOS: {result.outOfSampleRange}
              </span>
            </div>
            <EquityCurveChart result={result} />
          </div>

          {/* Walk-Forward Comparison Table */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 overflow-hidden">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="text-left py-2.5 px-4 font-medium">Segment</th>
                  <th className="text-right py-2.5 px-3 font-medium">Return %</th>
                  <th className="text-right py-2.5 px-3 font-medium">CAGR %</th>
                  <th className="text-right py-2.5 px-3 font-medium">Sharpe</th>
                  <th className="text-right py-2.5 px-3 font-medium">Sortino</th>
                  <th className="text-right py-2.5 px-3 font-medium">Max DD %</th>
                  <th className="text-right py-2.5 px-3 font-medium">Win Rate</th>
                  <th className="text-right py-2.5 px-3 font-medium">Trades</th>
                  <th className="text-right py-2.5 px-4 font-medium">Statutory Costs</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono-tabular">
                {[
                  ['In-Sample', result.inSample],
                  ['Out-of-Sample', result.outOfSample],
                  ['Combined Net', result.combined],
                ].map(([label, m]) => {
                  const metrics = m as BacktestResult['combined'];
                  return (
                    <tr key={String(label)}>
                      <td className="py-2.5 px-4 font-sans font-medium text-slate-900 dark:text-slate-100">{String(label)}</td>
                      <td className={`py-2.5 px-3 text-right ${metrics.totalReturnPct >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                        {metrics.totalReturnPct.toFixed(2)}%
                      </td>
                      <td className="py-2.5 px-3 text-right">{metrics.cagrPct.toFixed(2)}%</td>
                      <td className="py-2.5 px-3 text-right">{metrics.sharpeRatio.toFixed(2)}</td>
                      <td className="py-2.5 px-3 text-right">{metrics.sortinoRatio.toFixed(2)}</td>
                      <td className="py-2.5 px-3 text-right text-red-700 dark:text-red-400">{metrics.maxDrawdownPct.toFixed(2)}%</td>
                      <td className="py-2.5 px-3 text-right">{metrics.winRatePct.toFixed(1)}%</td>
                      <td className="py-2.5 px-3 text-right">{metrics.totalTrades}</td>
                      <td className="py-2.5 px-4 text-right">₹{metrics.totalCostsPaidInr.toLocaleString('en-IN')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Trade Ledger */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-900 dark:text-slate-100">
              Executed Simulated Trades ({result.trades.length})
            </div>
            <div className="max-h-64 overflow-y-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="text-left py-2 px-4 font-medium">Entry → Exit</th>
                    <th className="text-left py-2 px-3 font-medium">Segment</th>
                    <th className="text-right py-2 px-3 font-medium">Qty</th>
                    <th className="text-right py-2 px-3 font-medium">Entry ₹</th>
                    <th className="text-right py-2 px-3 font-medium">Exit ₹</th>
                    <th className="text-right py-2 px-3 font-medium">Costs ₹</th>
                    <th className="text-right py-2 px-3 font-medium">Net P&L</th>
                    <th className="text-right py-2 px-4 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono-tabular">
                  {result.trades.map((t, i) => (
                    <tr key={i}>
                      <td className="py-2 px-4">{t.entryDate} → {t.exitDate}</td>
                      <td className="py-2 px-3 font-sans">{t.segment}</td>
                      <td className="py-2 px-3 text-right">{t.shares}</td>
                      <td className="py-2 px-3 text-right">{t.entryPrice.toFixed(2)}</td>
                      <td className="py-2 px-3 text-right">{t.exitPrice.toFixed(2)}</td>
                      <td className="py-2 px-3 text-right">{t.costsInr.toFixed(1)}</td>
                      <td className={`py-2 px-3 text-right ${t.netPnlInr >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                        ₹{t.netPnlInr.toFixed(0)} ({t.returnPct.toFixed(1)}%)
                      </td>
                      <td className="py-2 px-4 text-right font-sans">{t.exitReason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {savedRuns.length > 0 && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900">
          <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-2">Your Saved Walk-Forward Runs</h2>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {savedRuns.map((r) => (
              <div key={r.id} className="py-2 flex flex-wrap justify-between gap-2 font-mono-tabular">
                <span className="font-sans font-medium">{r.symbol} · {r.strategyName}</span>
                <span>IS CAGR {r.inSampleCagr}% · OOS CAGR {r.outOfSampleCagr}% · Sharpe {r.sharpeRatio} · MaxDD {r.maxDrawdownPct}%</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export const RiskSizingView: React.FC<{
  quote: QuoteSnapshot | null;
  technicals: TechnicalSummary | null;
  prefillEntry?: number;
  prefillStop?: number;
  prefillTarget?: number;
}> = ({ quote, technicals, prefillEntry, prefillStop, prefillTarget }) => {
  const defaultEntry = prefillEntry ?? quote?.price ?? 1000;
  const defaultStop = prefillStop ?? Number((defaultEntry * 0.96).toFixed(2));
  const defaultTarget = prefillTarget ?? Number((defaultEntry * 1.1).toFixed(2));

  const [capital, setCapital] = useState(500000);
  const [riskPct, setRiskPct] = useState(1.0);
  const [entryPrice, setEntryPrice] = useState(defaultEntry);
  const [stopLossPrice, setStopLossPrice] = useState(defaultStop);
  const [targetPrice, setTargetPrice] = useState(defaultTarget);
  const [existingRisk, setExistingRisk] = useState(0);
  const [maxHeatPct, setMaxHeatPct] = useState(6);
  const [winRate, setWinRate] = useState(48);
  const [calc, setCalc] = useState<RiskCalculationResult | null>(null);

  useEffect(() => {
    if (prefillEntry) setEntryPrice(prefillEntry);
    if (prefillStop) setStopLossPrice(prefillStop);
    if (prefillTarget) setTargetPrice(prefillTarget);
  }, [prefillEntry, prefillStop, prefillTarget]);

  const computeRisk = async () => {
    const res = await fetch('/api/risk/calculate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountCapitalInr: capital,
        riskPerTradePct: riskPct,
        entryPrice,
        stopLossPrice,
        targetPrice,
        atr14: technicals?.atr14 ?? null,
        existingPortfolioRiskInr: existingRisk,
        maxPortfolioHeatPct: maxHeatPct,
        winRateAssumptionPct: winRate,
      }),
    });
    const json = await res.json();
    setCalc(json as RiskCalculationResult);
  };

  useEffect(() => {
    computeRisk();
  }, [capital, riskPct, entryPrice, stopLossPrice, targetPrice, existingRisk, maxHeatPct, winRate]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
          Risk Management & Position Sizing — {quote?.ticker ?? 'Portfolio'}
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Fixed-fractional sizing, ATR volatility stop, 25% concentration cap, Half-Kelly guide, and portfolio heat gate
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900 space-y-3 text-xs">
          <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">Sizing Parameters</div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-500 mb-1">Account Capital (₹)</label>
              <input type="number" value={capital} onChange={(e) => setCapital(Number(e.target.value))} className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Risk / Trade (%)</label>
              <input type="number" step="0.25" value={riskPct} onChange={(e) => setRiskPct(Number(e.target.value))} className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Entry Price (₹)</label>
              <input type="number" step="0.05" value={entryPrice} onChange={(e) => setEntryPrice(Number(e.target.value))} className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Stop-Loss (₹)</label>
              <input type="number" step="0.05" value={stopLossPrice} onChange={(e) => setStopLossPrice(Number(e.target.value))} className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Target Price (₹)</label>
              <input type="number" step="0.05" value={targetPrice} onChange={(e) => setTargetPrice(Number(e.target.value))} className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Max Heat (%)</label>
              <input type="number" step="0.5" value={maxHeatPct} onChange={(e) => setMaxHeatPct(Number(e.target.value))} className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Existing Open Risk (₹)</label>
              <input type="number" value={existingRisk} onChange={(e) => setExistingRisk(Number(e.target.value))} className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Est. Win Rate % (Kelly)</label>
              <input type="number" value={winRate} onChange={(e) => setWinRate(Number(e.target.value))} className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" />
            </div>
          </div>
        </div>

        {calc && (
          <div className="lg:col-span-2 space-y-4">
            <div
              className={`p-4 border rounded-lg text-xs ${
                calc.riskGateStatus === 'PASS'
                  ? 'bg-emerald-50/60 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
                  : calc.riskGateStatus === 'CAUTION'
                    ? 'bg-amber-50/60 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300'
                    : 'bg-red-50/60 dark:bg-red-950/20 border-red-200 dark:border-red-900 text-red-800 dark:text-red-300'
              }`}
            >
              <div className="font-semibold">Risk Gate: {calc.riskGateStatus}</div>
              <div className="mt-1">{calc.riskGateMessages.join(' ')}</div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900">
                <div className="text-xs text-slate-500">Recommended Quantity</div>
                <div className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-slate-100">
                  {calc.recommendedShares} sh
                </div>
                <div className="text-xs text-slate-500 font-mono-tabular mt-1">
                  Exposure ₹{calc.positionValueInr.toLocaleString('en-IN')} ({calc.positionExposurePct}%)
                </div>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900">
                <div className="text-xs text-slate-500">Max Capital at Risk</div>
                <div className="mt-1 text-2xl font-bold font-mono-tabular text-red-700 dark:text-red-400">
                  ₹{calc.maxLossInr.toLocaleString('en-IN')}
                </div>
                <div className="text-xs text-slate-500 font-mono-tabular mt-1">
                  Risk/sh ₹{calc.riskPerShareInr.toFixed(2)} · Heat {calc.projectedPortfolioHeatPct}%
                </div>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900">
                <div className="text-xs text-slate-500">Reward-to-Risk & Half-Kelly</div>
                <div className="mt-1 text-2xl font-bold font-mono-tabular text-emerald-700 dark:text-emerald-400">
                  {calc.rewardToRisk.toFixed(2)}R
                </div>
                <div className="text-xs text-slate-500 font-mono-tabular mt-1">
                  Half-Kelly {calc.halfKellyPct !== null ? `${calc.halfKellyPct}%` : 'N/A'} · ATR Stop ₹{calc.atrSuggestedStop ?? '—'}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export const WatchlistPortfolioAlertsView: React.FC<{
  userUid: string | null;
  activeQuote: QuoteSnapshot | null;
  onSignIn: () => void;
  onSelectSymbol: (sym: string) => void;
  onOpenChart: (sym: string) => void;
}> = ({ userUid, activeQuote, onSignIn, onSelectSymbol, onOpenChart }) => {
  const [watchlists, setWatchlists] = useState<StoredWatchlist[]>([]);
  const [positions, setPositions] = useState<StoredPortfolioPosition[]>([]);
  const [alerts, setAlerts] = useState<StoredPriceAlert[]>([]);
  const [newWlName, setNewWlName] = useState('Core NSE Focus');
  const [posQty, setPosQty] = useState(10);
  const [posStop, setPosStop] = useState(0);
  const [posTarget, setPosTarget] = useState(0);
  const [alertType, setAlertType] = useState<StoredPriceAlert['conditionType']>('PRICE_ABOVE');
  const [alertVal, setAlertVal] = useState(0);

  const loadAll = async () => {
    if (!userUid) return;
    const [w, p, a] = await Promise.all([
      listWatchlists(userUid),
      listPortfolioPositions(userUid),
      listAlerts(userUid),
    ]);
    setWatchlists(w);
    setPositions(p);
    setAlerts(a);
  };

  useEffect(() => {
    loadAll();
  }, [userUid]);

  useEffect(() => {
    if (activeQuote) {
      setPosStop(Number((activeQuote.price * 0.95).toFixed(2)));
      setPosTarget(Number((activeQuote.price * 1.1).toFixed(2)));
      setAlertVal(Number((activeQuote.price * 1.02).toFixed(2)));
    }
  }, [activeQuote?.symbol]);

  if (!userUid) {
    return (
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-8 bg-white dark:bg-slate-900 text-center space-y-4">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          Watchlists, Paper Portfolio & Smart Alerts
        </h2>
        <p className="text-sm text-slate-500 max-w-md mx-auto">
          Sign in with Google to save custom NSE/BSE watchlists, log paper trades with risk rules, and configure price alerts.
        </p>
        <button
          type="button"
          onClick={onSignIn}
          className="px-4 py-2 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800"
        >
          Sign In with Google
        </button>
      </div>
    );
  }

  const openPositions = positions.filter((p) => p.status === 'OPEN');
  const realizedTotal = positions.reduce((s, p) => s + (p.realizedPnl || 0), 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
          Watchlists, Paper Portfolio Analytics & Smart Alerts
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Realized P&L ₹{realizedTotal.toLocaleString('en-IN')} · {openPositions.length} open paper positions · {alerts.length} configured alerts
        </p>
      </div>

      {/* Watchlists */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Bookmark className="w-4 h-4 text-blue-600" />
            <span>Saved Watchlists</span>
          </h2>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newWlName}
              onChange={(e) => setNewWlName(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
            />
            <button
              type="button"
              onClick={async () => {
                await createWatchlist(userUid, newWlName, activeQuote ? [activeQuote.symbol] : ['RELIANCE.NS', 'TCS.NS']);
                loadAll();
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded hover:bg-blue-800 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create Watchlist</span>
            </button>
          </div>
        </div>

        {watchlists.length === 0 ? (
          <p className="text-xs text-slate-500">No watchlists created yet.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {watchlists.map((w) => (
              <div key={w.id} className="border border-slate-200 dark:border-slate-800 rounded-md p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100">{w.name}</span>
                  <div className="flex items-center gap-2">
                    {activeQuote && !w.symbols.includes(activeQuote.symbol) && (
                      <button
                        type="button"
                        onClick={async () => {
                          await updateWatchlistSymbols(w.id, w.name, [...w.symbols, activeQuote.symbol]);
                          loadAll();
                        }}
                        className="text-xs text-blue-700 dark:text-blue-400 hover:underline"
                      >
                        + Add {activeQuote.ticker}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteWatchlist(w.id);
                        loadAll();
                      }}
                      className="text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {w.symbols.map((sym) => (
                    <div
                      key={sym}
                      className="inline-flex items-center border border-slate-200 dark:border-slate-700 rounded overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenChart(sym)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-mono-tabular hover:bg-blue-50 dark:hover:bg-blue-950/40 text-blue-700 dark:text-blue-400"
                        title={`Open live chart for ${sym}`}
                      >
                        <BarChart2 className="w-3 h-3" />
                        <span>{sym}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectSymbol(sym)}
                        className="px-2 py-1 text-[11px] border-l border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800"
                        title={`Load ${sym} in active workspace`}
                      >
                        Load
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Paper Trading Portfolio */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Paper Trading Portfolio Ledger
          </h2>
          {activeQuote && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono-tabular text-slate-600 dark:text-slate-300">
                {activeQuote.ticker} @ ₹{activeQuote.price.toFixed(2)}
              </span>
              <input type="number" value={posQty} onChange={(e) => setPosQty(Number(e.target.value))} className="w-16 px-2 py-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" title="Quantity" />
              <input type="number" value={posStop} onChange={(e) => setPosStop(Number(e.target.value))} className="w-20 px-2 py-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" title="Stop Loss" />
              <input type="number" value={posTarget} onChange={(e) => setPosTarget(Number(e.target.value))} className="w-20 px-2 py-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular" title="Target" />
              <button
                type="button"
                onClick={async () => {
                  await addPortfolioPosition(userUid, {
                    symbol: activeQuote.symbol,
                    exchange: activeQuote.exchange,
                    quantity: posQty,
                    avgEntryPrice: activeQuote.price,
                    stopLoss: posStop,
                    targetPrice: posTarget,
                    horizon: 'swing',
                  });
                  loadAll();
                }}
                className="px-3 py-1.5 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 rounded font-medium whitespace-nowrap"
              >
                Open Paper Position
              </button>
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="text-left py-2 px-3 font-medium">Symbol</th>
                <th className="text-right py-2 px-3 font-medium">Qty</th>
                <th className="text-right py-2 px-3 font-medium">Entry ₹</th>
                <th className="text-right py-2 px-3 font-medium">Stop / Target</th>
                <th className="text-right py-2 px-3 font-medium">Status</th>
                <th className="text-right py-2 px-3 font-medium">Realized P&L</th>
                <th className="text-right py-2 px-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono-tabular">
              {positions.map((p) => (
                <tr key={p.id}>
                  <td className="py-2 px-3 font-sans font-medium">
                    <button
                      type="button"
                      onClick={() => onOpenChart(p.symbol)}
                      className="hover:text-blue-700 dark:hover:text-blue-400 hover:underline font-mono-tabular"
                    >
                      {p.symbol}
                    </button>
                  </td>
                  <td className="py-2 px-3 text-right">{p.quantity}</td>
                  <td className="py-2 px-3 text-right">₹{p.avgEntryPrice.toFixed(2)}</td>
                  <td className="py-2 px-3 text-right">₹{p.stopLoss} / ₹{p.targetPrice}</td>
                  <td className="py-2 px-3 text-right font-sans">{p.status}</td>
                  <td className={`py-2 px-3 text-right ${p.realizedPnl >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                    ₹{p.realizedPnl.toFixed(2)}
                  </td>
                  <td className="py-2 px-3 text-right font-sans space-x-2">
                    <button
                      type="button"
                      onClick={() => onOpenChart(p.symbol)}
                      className="text-blue-700 dark:text-blue-400 hover:underline"
                    >
                      Chart
                    </button>
                    {p.status === 'OPEN' && (
                      <button
                        type="button"
                        onClick={async () => {
                          const exitPx = activeQuote?.symbol === p.symbol ? activeQuote.price : p.targetPrice;
                          const pnl = (exitPx - p.avgEntryPrice) * p.quantity;
                          await closePortfolioPosition(userUid, p.id, pnl);
                          loadAll();
                        }}
                        className="text-slate-700 dark:text-slate-300 hover:underline"
                      >
                        Close @ Market
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        await deletePortfolioPosition(p.id);
                        loadAll();
                      }}
                      className="text-red-600 hover:underline"
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Smart Alerts */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Bell className="w-4 h-4 text-amber-600" />
            <span>Smart Price & Indicator Alerts</span>
          </h2>
          {activeQuote && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={alertType}
                onChange={(e) => setAlertType(e.target.value as StoredPriceAlert['conditionType'])}
                className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
              >
                <option value="PRICE_ABOVE">Price Above (₹)</option>
                <option value="PRICE_BELOW">Price Below (₹)</option>
                <option value="RSI_OVERSOLD">RSI-14 Below</option>
                <option value="RSI_OVERBOUGHT">RSI-14 Above</option>
              </select>
              <input
                type="number"
                value={alertVal}
                onChange={(e) => setAlertVal(Number(e.target.value))}
                className="w-24 px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono-tabular"
              />
              <button
                type="button"
                onClick={async () => {
                  await createAlert(userUid, {
                    symbol: activeQuote.symbol,
                    conditionType: alertType,
                    thresholdValue: alertVal,
                  });
                  loadAll();
                }}
                className="px-3 py-1.5 bg-blue-700 text-white rounded font-medium whitespace-nowrap"
              >
                Add Alert for {activeQuote.ticker}
              </button>
            </div>
          )}
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
          {alerts.map((a) => (
            <div key={a.id} className="py-2.5 flex items-center justify-between gap-4">
              <div className="font-mono-tabular">
                <span className="font-semibold">{a.symbol}</span> · {a.conditionType} · {a.thresholdValue}
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={async () => {
                    await toggleAlert(a.id, !a.isActive);
                    loadAll();
                  }}
                  className={a.isActive ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}
                >
                  {a.isActive ? 'Active' : 'Paused'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await deleteAlert(a.id);
                    loadAll();
                  }}
                  className="text-red-600 hover:underline"
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export const PerformanceTrackerView: React.FC<{
  reports: StoredResearchReport[];
  userUid: string | null;
  onRefresh: () => void;
  onOpenChart: (sym: string) => void;
}> = ({ reports, userUid, onRefresh, onOpenChart }) => {
  const closed = reports.filter((r) => r.outcomeStatus !== 'OPEN');
  const hits = closed.filter((r) => r.outcomeStatus === 'TARGET_HIT');
  const hitRate = closed.length > 0 ? ((hits.length / closed.length) * 100).toFixed(1) : '—';
  const avgRet =
    closed.length > 0
      ? (closed.reduce((s, r) => s + r.outcomeReturnPct, 0) / closed.length).toFixed(2)
      : '—';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Historical Research Performance Tracker
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Immutable audit-logged ledger of published research theses (zero survivorship pruning)
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="px-3.5 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          Refresh Ledger
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500">Total Logged Theses</div>
          <div className="mt-1 text-2xl font-bold font-mono-tabular">{reports.length}</div>
        </div>
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500">Closed Outcomes</div>
          <div className="mt-1 text-2xl font-bold font-mono-tabular">{closed.length}</div>
        </div>
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500">Target Hit Rate (Closed)</div>
          <div className="mt-1 text-2xl font-bold font-mono-tabular text-emerald-700 dark:text-emerald-400">
            {hitRate}%
          </div>
        </div>
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500">Avg Closed Return</div>
          <div className="mt-1 text-2xl font-bold font-mono-tabular">{avgRet}%</div>
        </div>
      </div>

      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 overflow-hidden">
        {reports.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No research theses have been published yet. Evaluate any horizon and click "Publish to Track Record".
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="text-left py-2.5 px-4 font-medium">Symbol</th>
                  <th className="text-left py-2.5 px-3 font-medium">Model</th>
                  <th className="text-right py-2.5 px-3 font-medium">Score</th>
                  <th className="text-right py-2.5 px-3 font-medium">Entry ₹</th>
                  <th className="text-right py-2.5 px-3 font-medium">Target / Stop</th>
                  <th className="text-right py-2.5 px-3 font-medium">Outcome</th>
                  <th className="text-right py-2.5 px-4 font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono-tabular">
                {reports.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5 px-4 font-sans font-medium">
                      <button
                        type="button"
                        onClick={() => onOpenChart(r.symbol)}
                        className="hover:text-blue-700 dark:hover:text-blue-400 hover:underline font-mono-tabular"
                      >
                        {r.symbol}
                      </button>
                    </td>
                    <td className="py-2.5 px-3 font-sans">{r.modelVersion}</td>
                    <td className="py-2.5 px-3 text-right">{r.researchScore}/100</td>
                    <td className="py-2.5 px-3 text-right">₹{r.entryPrice.toFixed(2)}</td>
                    <td className="py-2.5 px-3 text-right">₹{r.targetPrice.toFixed(1)} / ₹{r.stopLoss.toFixed(1)}</td>
                    <td className="py-2.5 px-3 text-right font-sans">
                      {r.outcomeStatus} ({r.outcomeReturnPct >= 0 ? '+' : ''}{r.outcomeReturnPct.toFixed(1)}%)
                    </td>
                    <td className="py-2.5 px-4 text-right font-sans space-x-2">
                      <button
                        type="button"
                        onClick={() => onOpenChart(r.symbol)}
                        className="text-blue-700 dark:text-blue-400 hover:underline"
                      >
                        Chart
                      </button>
                      {r.outcomeStatus === 'OPEN' && userUid === r.ownerId && (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              const ret = ((r.targetPrice - r.entryPrice) / Math.max(0.01, r.entryPrice)) * 100;
                              await updateResearchOutcome(userUid, r.id, 'TARGET_HIT', ret);
                              onRefresh();
                            }}
                            className="text-emerald-700 dark:text-emerald-400 hover:underline"
                          >
                            Target Hit
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const ret = ((r.stopLoss - r.entryPrice) / Math.max(0.01, r.entryPrice)) * 100;
                              await updateResearchOutcome(userUid, r.id, 'STOPPED_OUT', ret);
                              onRefresh();
                            }}
                            className="text-red-700 dark:text-red-400 hover:underline"
                          >
                            Stopped
                          </button>
                        </>
                      )}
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

export const GovernanceAndDocsView: React.FC<{
  userUid: string | null;
  userRole: UserRole;
}> = ({ userUid, userRole }) => {
  const [models, setModels] = useState<ScoringModelDefinition[]>(DEFAULT_SCORING_MODELS);
  const [logs, setLogs] = useState<StoredAuditLog[]>([]);
  const [docs, setDocs] = useState<Array<{ method: string; path: string; auth: string; description: string }>>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/docs')
      .then((r) => r.json())
      .then((j) => setDocs(j.endpoints ?? []))
      .catch(() => {});

    listScoringModels()
      .then((remote) => {
        if (remote.length > 0) setModels(remote);
      })
      .catch(() => {});

    if (userRole === 'admin') {
      listAuditLogs().then(setLogs).catch(() => {});
    }
  }, [userRole]);

  const seedDefaultModels = async () => {
    if (!userUid || userRole !== 'admin') return;
    for (const m of DEFAULT_SCORING_MODELS) {
      await upsertScoringModel(userUid, m);
    }
    setStatusMsg('All 6 versioned scoring models synced to Firestore governance registry.');
    const refreshed = await listScoringModels();
    if (refreshed.length > 0) setModels(refreshed);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Compliance Gates, Scoring Model Registry & API Docs
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Role-Based Access Control ({userRole}) · Uncalibrated score governance · Source traceability
          </p>
        </div>
        {userRole === 'admin' && (
          <button
            type="button"
            onClick={seedDefaultModels}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 whitespace-nowrap"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Sync Versioned Models</span>
          </button>
        )}
      </div>

      {statusMsg && (
        <div className="p-3 border border-emerald-200 dark:border-emerald-900 rounded-lg text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Versioned Models */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold">
          Horizon Scoring Models (Version-Controlled)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="text-left py-2.5 px-4 font-medium">Horizon</th>
                <th className="text-left py-2.5 px-3 font-medium">Version</th>
                <th className="text-right py-2.5 px-3 font-medium">Max Staleness</th>
                <th className="text-right py-2.5 px-3 font-medium">Min Candles</th>
                <th className="text-right py-2.5 px-4 font-medium">Calibrated Prob.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono-tabular">
              {models.map((m) => (
                <tr key={m.id}>
                  <td className="py-2.5 px-4 font-sans font-medium">{m.horizon}</td>
                  <td className="py-2.5 px-3">v{m.version}</td>
                  <td className="py-2.5 px-3 text-right">{Math.round(m.maxStalenessSec / 60)} min</td>
                  <td className="py-2.5 px-3 text-right">{m.minCandles}</td>
                  <td className="py-2.5 px-4 text-right">{m.isCalibrated ? 'Yes' : 'No (Composite Score)'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* API Specifications */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold">
          REST API Specifications
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
          {docs.map((d) => (
            <div key={d.path} className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="font-mono-tabular">
                <span className="font-semibold text-blue-700 dark:text-blue-400 mr-2">{d.method}</span>
                <span>{d.path}</span>
              </div>
              <div className="text-slate-500">
                {d.description} · <span className="font-medium text-slate-700 dark:text-slate-300">{d.auth}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Admin Audit Logs */}
      {userRole === 'admin' && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold">
            Immutable Security & Research Audit Trail ({logs.length})
          </div>
          <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {logs.map((l) => (
              <div key={l.id} className="px-5 py-2.5 flex flex-wrap justify-between gap-2">
                <span className="font-mono-tabular font-medium">{l.action}</span>
                <span className="text-slate-600 dark:text-slate-300">{l.summary}</span>
                <span className="font-mono-tabular text-slate-400">{l.resourceType}/{l.resourceId}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
