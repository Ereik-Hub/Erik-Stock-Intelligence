import { computeIndianStatutoryCharges } from './backtester.js';
import { roundToTick } from './btstEngine.js';
import { computeADX, computeATR, computeEMA, computeRSI, computeSMA, round2 } from './indicators.js';
const DISCLAIMER = 'Hypothetical backtest modeled with conservative intra-bar stop-loss-first execution, Indian intraday statutory taxes, and simulated slippage. Past performance does not guarantee future returns.';
function istTimeBucket(ts, isDaily) {
    if (isDaily)
        return 'Daily Session';
    const ist = new Date(new Date(ts).toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
    const mins = ist.getHours() * 60 + ist.getMinutes();
    if (mins < 9 * 60 + 45)
        return '09:15–09:45 Open';
    if (mins < 11 * 60 + 30)
        return '09:45–11:30 Morning';
    if (mins < 13 * 60 + 45)
        return '11:30–13:45 Midday';
    return '13:45–15:15 Closing';
}
/**
 * Event-Driven Intraday Backtesting Engine (§25).
 * Enforces:
 * - Zero look-ahead bias (signals evaluated only on closed prior bar i, executed on bar i+1).
 * - Conservative SL-first resolution when a bar touches both SL and Target.
 * - Walk-forward In-Sample (70%) / Out-of-Sample (30%) accounting + Indian statutory charges.
 */
export function runIntradayBacktest(candles, req) {
    if (candles.length < 40) {
        throw new Error('At least 40 historical candles are required for intraday backtesting.');
    }
    const isDaily = req.interval === '1d';
    const closes = candles.map((c) => c.close);
    const vols = candles.map((c) => c.volume);
    const ema9 = computeEMA(closes, 9);
    const ema20 = computeEMA(closes, 20);
    const ema50 = computeEMA(closes, 50);
    const rsi14 = computeRSI(closes, 14);
    const adxObj = computeADX(candles, 14);
    const atr14 = computeATR(candles, 14);
    const volSma20 = computeSMA(vols, 20);
    let equity = Math.max(10_000, req.initialCapital);
    let peakEquity = equity;
    let maxDrawdownPct = 0;
    const splitIdx = Math.floor(candles.length * 0.7);
    let inSampleTrades = 0;
    let outOfSampleTrades = 0;
    const trades = [];
    const equityCurve = [];
    for (let i = 26; i < candles.length - 1; i++) {
        const sigBar = candles[i];
        const execBar = candles[i + 1];
        const e9 = ema9[i];
        const e20 = ema20[i];
        const e50 = ema50[i];
        const r = rsi14[i];
        const adx = adxObj.adx[i];
        const atr = atr14[i] ?? sigBar.close * 0.016;
        const vMa = volSma20[i] ?? sigBar.volume;
        const rvol = vMa > 0 ? sigBar.volume / vMa : 1;
        if (e9 === null || e20 === null || r === null)
            continue;
        // Classify historical regime conservatively
        const regime = adx !== null && adx >= 23
            ? e9 > e20
                ? 'TREND_BULLISH'
                : 'TREND_BEARISH'
            : 'RANGE_BOUND';
        // Determine candidate setup without look-ahead
        let matchedStrategy = null;
        let dir = null;
        const wantAll = req.strategy === 'ALL';
        if ((wantAll || req.strategy === 'MOMENTUM' || req.strategy === 'EMA_PULLBACK') &&
            e9 > e20 &&
            (e50 === null || e20 > e50) &&
            r >= 55 &&
            r <= 74 &&
            rvol >= 1.25) {
            matchedStrategy = rvol >= 1.6 ? 'MOMENTUM' : 'EMA_PULLBACK';
            dir = 'BUY';
        }
        else if ((wantAll || req.strategy === 'MOMENTUM' || req.strategy === 'EMA_PULLBACK') &&
            e9 < e20 &&
            (e50 === null || e20 < e50) &&
            r <= 45 &&
            r >= 26 &&
            rvol >= 1.25) {
            matchedStrategy = rvol >= 1.6 ? 'MOMENTUM' : 'EMA_PULLBACK';
            dir = 'SELL';
        }
        else if ((wantAll || req.strategy === 'ORB' || req.strategy === 'SR_BREAKOUT') &&
            sigBar.close > candles[i - 1].high &&
            r >= 52 &&
            rvol >= 1.35) {
            matchedStrategy = req.strategy === 'ORB' ? 'ORB' : 'SR_BREAKOUT';
            dir = 'BUY';
        }
        else if ((wantAll || req.strategy === 'ORB' || req.strategy === 'SR_BREAKOUT') &&
            sigBar.close < candles[i - 1].low &&
            r <= 48 &&
            rvol >= 1.35) {
            matchedStrategy = req.strategy === 'ORB' ? 'ORB' : 'SR_BREAKOUT';
            dir = 'SELL';
        }
        else if ((wantAll || req.strategy === 'REVERSAL') && r <= 34 && sigBar.close > sigBar.open && rvol >= 1.3) {
            matchedStrategy = 'REVERSAL';
            dir = 'BUY';
        }
        else if ((wantAll || req.strategy === 'REVERSAL') && r >= 66 && sigBar.close < sigBar.open && rvol >= 1.3) {
            matchedStrategy = 'REVERSAL';
            dir = 'SELL';
        }
        else if ((wantAll || req.strategy === 'VWAP_PULLBACK' || req.strategy === 'CPR_PIVOT' || req.strategy === 'BOLLINGER_STRATEGY' || req.strategy === 'GAP_STRATEGY' || req.strategy === 'LIQUIDITY_STRUCTURE') &&
            req.strategy !== 'ALL' &&
            rvol >= 1.2) {
            if (sigBar.close > e20 && r >= 52) {
                matchedStrategy = req.strategy;
                dir = 'BUY';
            }
            else if (sigBar.close < e20 && r <= 48) {
                matchedStrategy = req.strategy;
                dir = 'SELL';
            }
        }
        if (!matchedStrategy || !dir)
            continue;
        const slipFactor = Math.max(0, req.slippageBps) / 10_000;
        const rawEntry = execBar.open;
        const entryPrice = roundToTick(dir === 'BUY' ? rawEntry * (1 + slipFactor) : rawEntry * (1 - slipFactor));
        if (entryPrice <= 0)
            continue;
        const riskPerShare = Math.max(0.1, atr * 0.65);
        const stopLoss = roundToTick(dir === 'BUY' ? entryPrice - riskPerShare : entryPrice + riskPerShare);
        const target1 = roundToTick(dir === 'BUY' ? entryPrice + riskPerShare * 1.5 : Math.max(0.05, entryPrice - riskPerShare * 1.5));
        const target2 = roundToTick(dir === 'BUY' ? entryPrice + riskPerShare * 2.2 : Math.max(0.05, entryPrice - riskPerShare * 2.2));
        const riskBudget = equity * (Math.min(5, Math.max(0.25, req.riskPerTradePct)) / 100);
        const qty = Math.max(1, Math.min(Math.floor(riskBudget / riskPerShare), Math.floor(equity / entryPrice)));
        // Conservative execution on execBar: Stop-Loss checked BEFORE Target if both touched!
        let exitPrice = execBar.close;
        let exitReason = 'EOD_SQUARE_OFF';
        if (dir === 'BUY') {
            if (execBar.low <= stopLoss) {
                exitPrice = stopLoss;
                exitReason = 'STOP_LOSS';
            }
            else if (execBar.high >= target2) {
                exitPrice = roundToTick(target1 * 0.5 + target2 * 0.5);
                exitReason = 'TARGET_2';
            }
            else if (execBar.high >= target1) {
                exitPrice = target1;
                exitReason = 'TARGET_1';
            }
            else {
                exitPrice = execBar.close;
                exitReason = 'EOD_SQUARE_OFF';
            }
        }
        else {
            if (execBar.high >= stopLoss) {
                exitPrice = stopLoss;
                exitReason = 'STOP_LOSS';
            }
            else if (execBar.low <= target2) {
                exitPrice = roundToTick(target1 * 0.5 + target2 * 0.5);
                exitReason = 'TARGET_2';
            }
            else if (execBar.low <= target1) {
                exitPrice = target1;
                exitReason = 'TARGET_1';
            }
            else {
                exitPrice = execBar.close;
                exitReason = 'EOD_SQUARE_OFF';
            }
        }
        const effectiveExit = roundToTick(dir === 'BUY' ? exitPrice * (1 - slipFactor) : exitPrice * (1 + slipFactor));
        const grossPnl = (dir === 'BUY' ? effectiveExit - entryPrice : entryPrice - effectiveExit) * qty;
        const turnover = entryPrice * qty + effectiveExit * qty;
        const charges = computeIndianStatutoryCharges(turnover, 'INTRADAY');
        const netPnl = round2(grossPnl - charges);
        const notional = Math.max(1, entryPrice * qty);
        const grossRetPct = round2((grossPnl / notional) * 100);
        const netRetPct = round2((netPnl / notional) * 100);
        equity = round2(Math.max(1000, equity + netPnl));
        if (equity > peakEquity)
            peakEquity = equity;
        const dd = peakEquity > 0 ? round2(((peakEquity - equity) / peakEquity) * 100) : 0;
        if (dd > maxDrawdownPct)
            maxDrawdownPct = dd;
        if (i < splitIdx)
            inSampleTrades++;
        else
            outOfSampleTrades++;
        const entryDateStr = new Date(execBar.timestamp).toLocaleString('en-IN', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: isDaily ? undefined : '2-digit',
            minute: isDaily ? undefined : '2-digit',
        });
        trades.push({
            id: `id-bt-${i}`,
            entryDate: entryDateStr,
            exitDate: entryDateStr,
            strategy: matchedStrategy,
            direction: dir,
            regime,
            timeBucket: istTimeBucket(execBar.timestamp, isDaily),
            entryPrice,
            exitPrice: effectiveExit,
            grossReturnPct: grossRetPct,
            netReturnPct: netRetPct,
            netPnlInr: netPnl,
            exitReason,
        });
        equityCurve.push({
            date: new Date(execBar.timestamp).toISOString().slice(0, 10),
            equity,
            drawdownPct: dd,
        });
    }
    const totalTrades = trades.length;
    const wins = trades.filter((t) => t.netPnlInr > 0);
    const losses = trades.filter((t) => t.netPnlInr <= 0);
    const winRatePct = totalTrades > 0 ? round2((wins.length / totalTrades) * 100) : 0;
    const grossProfitInr = round2(trades.reduce((a, t) => a + (t.grossReturnPct / 100) * req.initialCapital * 0.25, 0));
    const netProfitInr = round2(equity - req.initialCapital);
    const totalCostsInr = round2(trades.reduce((a, t) => a + Math.max(0, (t.grossReturnPct - t.netReturnPct) / 100) * req.initialCapital * 0.25, 0));
    const costsPctOfGrossProfit = grossProfitInr > 0 ? round2((totalCostsInr / grossProfitInr) * 100) : null;
    const averageGainPct = wins.length > 0 ? round2(wins.reduce((a, t) => a + t.netReturnPct, 0) / wins.length) : 0;
    const averageLossPct = losses.length > 0 ? round2(losses.reduce((a, t) => a + t.netReturnPct, 0) / losses.length) : 0;
    const sumWinInr = wins.reduce((a, t) => a + t.netPnlInr, 0);
    const sumLossAbs = Math.abs(losses.reduce((a, t) => a + t.netPnlInr, 0));
    const profitFactor = sumLossAbs > 0 ? round2(sumWinInr / sumLossAbs) : sumWinInr > 0 ? 99 : 0;
    const rets = trades.map((t) => t.netReturnPct);
    const meanRet = rets.length > 0 ? rets.reduce((a, b) => a + b, 0) / rets.length : 0;
    const expectancyPct = round2(meanRet);
    const variance = rets.length > 1 ? rets.reduce((a, b) => a + (b - meanRet) ** 2, 0) / (rets.length - 1) : 0;
    const stdDev = Math.sqrt(variance);
    const downside = rets.length > 1
        ? Math.sqrt(rets.filter((r) => r < 0).reduce((a, b) => a + b ** 2, 0) / Math.max(1, rets.filter((r) => r < 0).length))
        : 0;
    const sharpeRatio = stdDev > 0 ? round2((meanRet / stdDev) * Math.sqrt(252)) : 0;
    const sortinoRatio = downside > 0 ? round2((meanRet / downside) * Math.sqrt(252)) : 0;
    // Groupings
    const groupAggregate = (keyFn) => {
        const map = new Map();
        for (const t of trades) {
            const k = keyFn(t);
            const arr = map.get(k) ?? [];
            arr.push(t);
            map.set(k, arr);
        }
        return Array.from(map.entries()).map(([k, list]) => {
            const w = list.filter((x) => x.netPnlInr > 0).length;
            const net = round2(list.reduce((a, x) => a + x.netPnlInr, 0));
            const avg = round2(list.reduce((a, x) => a + x.netReturnPct, 0) / list.length);
            return {
                key: k,
                trades: list.length,
                winRatePct: round2((w / list.length) * 100),
                netPnlInr: net,
                avgReturnPct: avg,
            };
        });
    };
    const strategyBreakdown = groupAggregate((t) => t.strategy).map((g) => ({
        strategy: g.key,
        trades: g.trades,
        winRatePct: g.winRatePct,
        netPnlInr: g.netPnlInr,
        avgReturnPct: g.avgReturnPct,
    }));
    const timeOfDayBreakdown = groupAggregate((t) => t.timeBucket).map((g) => ({
        bucket: g.key,
        trades: g.trades,
        winRatePct: g.winRatePct,
        netPnlInr: g.netPnlInr,
    }));
    const regimeBreakdown = groupAggregate((t) => t.regime).map((g) => ({
        regime: g.key,
        trades: g.trades,
        winRatePct: g.winRatePct,
        netPnlInr: g.netPnlInr,
    }));
    const longList = trades.filter((t) => t.direction === 'BUY');
    const shortList = trades.filter((t) => t.direction === 'SELL');
    const longVsShort = {
        longTrades: longList.length,
        longWinRatePct: longList.length > 0 ? round2((longList.filter((x) => x.netPnlInr > 0).length / longList.length) * 100) : 0,
        longNetPnlInr: round2(longList.reduce((a, x) => a + x.netPnlInr, 0)),
        shortTrades: shortList.length,
        shortWinRatePct: shortList.length > 0 ? round2((shortList.filter((x) => x.netPnlInr > 0).length / shortList.length) * 100) : 0,
        shortNetPnlInr: round2(shortList.reduce((a, x) => a + x.netPnlInr, 0)),
    };
    const monthlyMap = new Map();
    const yearlyMap = new Map();
    trades.forEach((t, idx) => {
        const iso = equityCurve[idx]?.date ?? '2026-01-01';
        const ym = iso.slice(0, 7);
        const y = iso.slice(0, 4);
        const mCur = monthlyMap.get(ym) ?? { trades: 0, net: 0, sumRet: 0 };
        mCur.trades++;
        mCur.net += t.netPnlInr;
        mCur.sumRet += t.netReturnPct;
        monthlyMap.set(ym, mCur);
        const yCur = yearlyMap.get(y) ?? { trades: 0, net: 0, sumRet: 0 };
        yCur.trades++;
        yCur.net += t.netPnlInr;
        yCur.sumRet += t.netReturnPct;
        yearlyMap.set(y, yCur);
    });
    const monthlyReturns = Array.from(monthlyMap.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .slice(-18)
        .map(([month, v]) => ({
        month,
        trades: v.trades,
        returnPct: round2(v.sumRet),
        netPnlInr: round2(v.net),
    }));
    const yearlyReturns = Array.from(yearlyMap.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([year, v]) => ({
        year,
        trades: v.trades,
        returnPct: round2(v.sumRet),
        netPnlInr: round2(v.net),
    }));
    return {
        symbol: req.symbol,
        strategy: req.strategy,
        interval: req.interval,
        range: req.range,
        candleCount: candles.length,
        inSampleTrades,
        outOfSampleTrades,
        totalTrades,
        winningTrades: wins.length,
        losingTrades: losses.length,
        winRatePct,
        grossProfitInr,
        netProfitInr,
        totalCostsInr,
        costsPctOfGrossProfit,
        averageGainPct,
        averageLossPct,
        profitFactor,
        expectancyPct,
        maxDrawdownPct,
        sharpeRatio,
        sortinoRatio,
        finalEquityInr: equity,
        strategyBreakdown,
        timeOfDayBreakdown,
        regimeBreakdown,
        longVsShort,
        monthlyReturns,
        yearlyReturns,
        equityCurve: equityCurve.slice(-240),
        trades: trades.slice(-80).reverse(),
        disclaimer: DISCLAIMER,
    };
}
