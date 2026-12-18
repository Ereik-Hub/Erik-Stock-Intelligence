import { computeCLP } from './btstIndicators.js';
import { computeEMA, computeRSI, computeSMA, round2 } from './indicators.js';
/**
 * Dedicated BTST Overnight Backtesting Engine (Spec §19).
 * Uses daily OHLCV bars:
 *  - Evaluates entry trigger at bar t close (CLP >= minClpPct, RVOL >= minRvol, close > EMA9 > EMA20)
 *  - Evaluates next-session (bar t+1) overnight gap at nextOpen, intraday SL/Target bounds, or EOD close
 *  - Models full Indian Delivery statutory costs (0.1% STT each side, txn, stamp, DP ₹15.93) + slippage
 */
export function runBtstHistoricalBacktest(candles, req) {
    if (candles.length < 60) {
        throw new Error('At least 60 daily OHLCV bars are required for BTST overnight backtesting.');
    }
    const closes = candles.map((c) => c.close);
    const vols = candles.map((c) => c.volume);
    const ema9 = computeEMA(closes, 9);
    const ema20 = computeEMA(closes, 20);
    const sma50 = computeSMA(closes, 50);
    const rsi14 = computeRSI(closes, 14);
    const volMa20 = computeSMA(vols, 20);
    let equity = Math.max(10_000, req.initialCapital);
    let peakEquity = equity;
    let maxDrawdownPct = 0;
    const trades = [];
    const equityCurve = [];
    const dailyReturns = [];
    for (let i = 30; i < candles.length - 1; i++) {
        const today = candles[i];
        const next = candles[i + 1];
        const e9 = ema9[i];
        const e20 = ema20[i];
        const s50 = sma50[i];
        const r = rsi14[i];
        const vAvg = volMa20[i] ?? 1;
        const clp = computeCLP(today.close, today.high, today.low) ?? 0;
        const rvol = vAvg > 0 ? today.volume / vAvg : 1;
        const dayMovePct = today.open > 0 ? ((today.close - today.open) / today.open) * 100 : 0;
        const signalTriggered = e9 !== null &&
            e20 !== null &&
            r !== null &&
            today.close > e9 &&
            e9 > e20 &&
            clp >= req.minClpPct &&
            rvol >= req.minRvol &&
            r >= 50 &&
            r <= 74 &&
            dayMovePct >= 0.3;
        if (signalTriggered) {
            const slipMult = req.slippageBps / 10_000;
            const entryPrice = round2(today.close * (1 + slipMult));
            const nextOpen = round2(next.open);
            const overnightGapPct = entryPrice > 0 ? round2(((nextOpen - entryPrice) / entryPrice) * 100) : 0;
            // Regime classification at entry
            const regime = s50 !== null && today.close > s50 * 1.02
                ? 'BULL'
                : Math.abs(overnightGapPct) >= 3
                    ? 'HIGH_VOL'
                    : 'SIDEWAYS';
            const targetPx = entryPrice * (1 + req.targetPct / 100);
            const stopPx = entryPrice * (1 - req.stopLossPct / 100);
            let rawExit = next.close;
            let exitReason = 'EOD_CLOSE';
            if (nextOpen >= targetPx) {
                rawExit = nextOpen;
                exitReason = 'GAP_UP_TARGET';
            }
            else if (nextOpen <= stopPx) {
                rawExit = nextOpen;
                exitReason = 'GAP_DOWN_SL';
            }
            else if (next.low <= stopPx) {
                rawExit = stopPx;
                exitReason = 'NEXT_DAY_SL';
            }
            else if (next.high >= targetPx) {
                rawExit = targetPx;
                exitReason = 'NEXT_DAY_TARGET';
            }
            const exitPrice = round2(Math.max(0.05, rawExit * (1 - slipMult)));
            const alloc = equity * 0.2; // 20% max single-stock BTST sleeve per trade
            const shares = Math.max(1, Math.floor(alloc / entryPrice));
            const buyVal = shares * entryPrice;
            const sellVal = shares * exitPrice;
            const grossPnlInr = round2(sellVal - buyVal);
            const chargesInr = round2((buyVal + sellVal) * 0.001 + // STT 0.1% each side
                (buyVal + sellVal) * 0.000035 + // Exchange + SEBI + GST
                buyVal * 0.00015 + // Stamp duty
                15.93);
            const netPnlInr = round2(grossPnlInr - chargesInr);
            const returnPct = buyVal > 0 ? round2((netPnlInr / buyVal) * 100) : 0;
            const prevEquity = equity;
            equity = Math.max(0, round2(equity + netPnlInr));
            dailyReturns.push(prevEquity > 0 ? netPnlInr / prevEquity : 0);
            peakEquity = Math.max(peakEquity, equity);
            const ddPct = peakEquity > 0 ? round2(((peakEquity - equity) / peakEquity) * 100) : 0;
            if (ddPct > maxDrawdownPct)
                maxDrawdownPct = ddPct;
            trades.push({
                entryDate: today.isoDate,
                exitDate: next.isoDate,
                entryPrice,
                nextOpenPrice: nextOpen,
                exitPrice,
                overnightGapPct,
                shares,
                grossPnlInr,
                chargesInr,
                netPnlInr,
                returnPct,
                exitReason,
                regime,
            });
            equityCurve.push({
                date: next.isoDate,
                equity,
                drawdownPct: ddPct,
            });
        }
    }
    const totalTrades = trades.length;
    const wins = trades.filter((t) => t.netPnlInr > 0);
    const losses = trades.filter((t) => t.netPnlInr <= 0);
    const winRatePct = totalTrades > 0 ? round2((wins.length / totalTrades) * 100) : 0;
    const avgReturnPct = totalTrades > 0 ? round2(trades.reduce((s, t) => s + t.returnPct, 0) / totalTrades) : 0;
    const grossProfit = wins.reduce((s, t) => s + t.netPnlInr, 0);
    const grossLoss = Math.abs(losses.reduce((s, t) => s + t.netPnlInr, 0));
    const profitFactor = grossLoss > 0 ? round2(grossProfit / grossLoss) : grossProfit > 0 ? 9.99 : 0;
    const expectancyInr = totalTrades > 0 ? round2(trades.reduce((s, t) => s + t.netPnlInr, 0) / totalTrades) : 0;
    const gaps = trades.map((t) => t.overnightGapPct);
    const worstOvernightGapPct = gaps.length > 0 ? Math.min(...gaps) : 0;
    const bestOvernightGapPct = gaps.length > 0 ? Math.max(...gaps) : 0;
    const totalChargesPaidInr = round2(trades.reduce((s, t) => s + t.chargesInr, 0));
    const years = Math.max(0.25, candles.length / 252);
    const cagrPct = req.initialCapital > 0 && equity > 0
        ? round2((Math.pow(equity / req.initialCapital, 1 / years) - 1) * 100)
        : 0;
    // Sharpe Ratio across simulated trades (annualized assuming ~60 BTST setups/yr when active)
    const meanR = dailyReturns.length > 0 ? dailyReturns.reduce((s, r) => s + r, 0) / dailyReturns.length : 0;
    const variance = dailyReturns.length > 1
        ? dailyReturns.reduce((s, r) => s + Math.pow(r - meanR, 2), 0) / (dailyReturns.length - 1)
        : 0;
    const stdR = Math.sqrt(variance);
    const sharpeRatio = stdR > 0 ? round2((meanR / stdR) * Math.sqrt(Math.max(12, totalTrades / years))) : 0;
    // Overnight Gap Buckets
    const bucketSpecs = [
        { bucket: '< -2%', test: (g) => g < -2 },
        { bucket: '-2% to 0%', test: (g) => g >= -2 && g < 0 },
        { bucket: '0% to +1%', test: (g) => g >= 0 && g < 1 },
        { bucket: '+1% to +2.5%', test: (g) => g >= 1 && g < 2.5 },
        { bucket: '> +2.5%', test: (g) => g >= 2.5 },
    ];
    const gapBuckets = bucketSpecs.map((b) => {
        const matched = trades.filter((t) => b.test(t.overnightGapPct));
        return {
            bucket: b.bucket,
            count: matched.length,
            avgNetPct: matched.length > 0
                ? round2(matched.reduce((s, t) => s + t.returnPct, 0) / matched.length)
                : 0,
        };
    });
    // Regime breakdown
    const regimeMap = new Map();
    for (const t of trades) {
        const arr = regimeMap.get(t.regime) ?? [];
        arr.push(t);
        regimeMap.set(t.regime, arr);
    }
    const regimeBreakdown = Array.from(regimeMap.entries()).map(([regime, arr]) => ({
        regime,
        trades: arr.length,
        winRatePct: round2((arr.filter((t) => t.netPnlInr > 0).length / arr.length) * 100),
        netPnlInr: round2(arr.reduce((s, t) => s + t.netPnlInr, 0)),
    }));
    // Monthly & Yearly breakdowns
    const byMonth = new Map();
    const byYear = new Map();
    for (const t of trades) {
        const mKey = t.exitDate.slice(0, 7);
        const yKey = t.exitDate.slice(0, 4);
        byMonth.set(mKey, [...(byMonth.get(mKey) ?? []), t]);
        byYear.set(yKey, [...(byYear.get(yKey) ?? []), t]);
    }
    const monthlyReturns = Array.from(byMonth.entries())
        .slice(-18)
        .map(([month, arr]) => ({
        month,
        trades: arr.length,
        returnPct: round2(arr.reduce((s, t) => s + t.returnPct, 0)),
        netPnlInr: round2(arr.reduce((s, t) => s + t.netPnlInr, 0)),
    }));
    const yearlyReturns = Array.from(byYear.entries()).map(([year, arr]) => ({
        year,
        trades: arr.length,
        returnPct: round2(arr.reduce((s, t) => s + t.returnPct, 0)),
        netPnlInr: round2(arr.reduce((s, t) => s + t.netPnlInr, 0)),
    }));
    return {
        symbol: req.symbol,
        windowLabel: `${candles[0].isoDate} → ${candles[candles.length - 1].isoDate}`,
        totalTrades,
        winRatePct,
        avgReturnPct,
        cagrPct,
        maxDrawdownPct: round2(maxDrawdownPct),
        sharpeRatio,
        profitFactor,
        expectancyInr,
        worstOvernightGapPct: round2(worstOvernightGapPct),
        bestOvernightGapPct: round2(bestOvernightGapPct),
        totalChargesPaidInr,
        finalCapitalInr: equity,
        equityCurve,
        gapBuckets,
        regimeBreakdown,
        monthlyReturns,
        yearlyReturns,
        trades: trades.slice(-80),
        biasWarnings: [
            'BTST historical simulation assumes execution near daily closing price and next-session open/high/low/close fills.',
            'Historical OHLCV does not capture intraday last-15-minute spread shocks or T+1 short-delivery auctions.',
            'Past backtest returns do not guarantee future performance.',
        ],
        dataTimestamp: candles[candles.length - 1].isoDate,
    };
}
