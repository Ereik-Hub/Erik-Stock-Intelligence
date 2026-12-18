import { applyAdjustedCloseRatio, computeBollinger, computeEMA, computeMACD, computeRSI, computeSupertrend, round2, } from './indicators.js';
export function computeIndianCosts(buyValue, sellValue, mode) {
    const turnover = buyValue + sellValue;
    // Discount broker model: Rs 20 or 0.03% per order leg (whichever is lower for intraday; 0 for delivery equity or capped Rs 20)
    const brokerageBuy = mode === 'DELIVERY' ? Math.min(20, buyValue * 0.0003) : Math.min(20, buyValue * 0.0003);
    const brokerageSell = mode === 'DELIVERY' ? Math.min(20, sellValue * 0.0003) : Math.min(20, sellValue * 0.0003);
    const brokerage = brokerageBuy + brokerageSell;
    // STT: 0.1% on both legs for Delivery; 0.025% on sell leg for Intraday
    const stt = mode === 'DELIVERY' ? turnover * 0.001 : sellValue * 0.00025;
    // NSE Exchange Txn Charge: 0.00297%
    const exchangeTxn = turnover * 0.0000297;
    // SEBI Turnover Fee: 0.0001% (Rs 10 per crore)
    const sebi = turnover * 0.000001;
    // Stamp Duty (buy-side): 0.015% Delivery, 0.003% Intraday
    const stampDuty = buyValue * (mode === 'DELIVERY' ? 0.00015 : 0.00003);
    // GST: 18% on brokerage + exchangeTxn + sebi
    const gst = 0.18 * (brokerage + exchangeTxn + sebi);
    return round2(brokerage + stt + exchangeTxn + sebi + stampDuty + gst);
}
export function computeIndianStatutoryCharges(turnover, mode) {
    return computeIndianCosts(turnover / 2, turnover / 2, mode);
}
function summarizeSegment(trades, equitySeries, initialCapital, numTradingDays) {
    const finalCap = equitySeries.length > 0 ? equitySeries[equitySeries.length - 1] : initialCapital;
    const totalReturnPct = initialCapital > 0 ? round2(((finalCap - initialCapital) / initialCapital) * 100) : 0;
    const years = Math.max(1 / 252, numTradingDays / 252);
    const cagrPct = finalCap > 0 && initialCapital > 0
        ? round2((Math.pow(finalCap / initialCapital, 1 / years) - 1) * 100)
        : 0;
    // Daily returns for Sharpe / Sortino (annualized sqrt(252), 6.5% India T-Bill risk-free)
    const dailyReturns = [];
    for (let i = 1; i < equitySeries.length; i++) {
        const prev = equitySeries[i - 1];
        if (prev > 0)
            dailyReturns.push((equitySeries[i] - prev) / prev);
    }
    const meanDaily = dailyReturns.length > 0 ? dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length : 0;
    const rfDaily = 0.065 / 252;
    const variance = dailyReturns.length > 1
        ? dailyReturns.reduce((acc, r) => acc + Math.pow(r - meanDaily, 2), 0) / (dailyReturns.length - 1)
        : 0;
    const stdDaily = Math.sqrt(variance);
    const downsideDaily = dailyReturns.length > 1
        ? Math.sqrt(dailyReturns.reduce((acc, r) => acc + (r < rfDaily ? Math.pow(r - rfDaily, 2) : 0), 0) /
            (dailyReturns.length - 1))
        : 0;
    const sharpeRatio = stdDaily > 1e-8 ? round2(((meanDaily - rfDaily) / stdDaily) * Math.sqrt(252)) : 0;
    const sortinoRatio = downsideDaily > 1e-8 ? round2(((meanDaily - rfDaily) / downsideDaily) * Math.sqrt(252)) : 0;
    let peak = initialCapital;
    let maxDd = 0;
    for (const eq of equitySeries) {
        if (eq > peak)
            peak = eq;
        const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
        if (dd > maxDd)
            maxDd = dd;
    }
    const wins = trades.filter((t) => t.netPnlInr > 0);
    const losses = trades.filter((t) => t.netPnlInr <= 0);
    const grossWin = wins.reduce((s, t) => s + t.netPnlInr, 0);
    const grossLoss = Math.abs(losses.reduce((s, t) => s + t.netPnlInr, 0));
    const winRatePct = trades.length > 0 ? round2((wins.length / trades.length) * 100) : 0;
    const profitFactor = grossLoss > 0 ? round2(grossWin / grossLoss) : grossWin > 0 ? 9.99 : 0;
    const totalCostsPaidInr = round2(trades.reduce((s, t) => s + t.costsInr, 0));
    return {
        totalReturnPct,
        cagrPct,
        sharpeRatio,
        sortinoRatio,
        maxDrawdownPct: round2(maxDd),
        winRatePct,
        profitFactor,
        totalTrades: trades.length,
        totalCostsPaidInr,
        finalCapitalInr: round2(finalCap),
    };
}
/**
 * Deterministic Walk-Forward Backtester.
 * Strictly evaluates entry/exit signal on bar `t` close and executes on bar `t + 1` open + slippage
 * to eliminate look-ahead bias.
 */
export function runWalkForwardBacktest(rawCandles, req) {
    if (rawCandles.length < 80) {
        throw new Error(`Backtest requires at least 80 daily bars; received ${rawCandles.length}.`);
    }
    const candles = applyAdjustedCloseRatio(rawCandles);
    const closes = candles.map((c) => c.close);
    const ema9 = computeEMA(closes, 9);
    const ema21 = computeEMA(closes, 21);
    const rsi14 = computeRSI(closes, 14);
    const macd = computeMACD(closes, 12, 26, 9);
    const bb = computeBollinger(closes, 20, 2);
    const st = computeSupertrend(candles, 10, 3);
    const splitIdx = Math.max(45, Math.min(candles.length - 25, Math.floor((candles.length * req.inSamplePct) / 100)));
    const slippageFactor = req.slippageBps / 10_000;
    let cash = req.initialCapital;
    let shares = 0;
    let entryPrice = 0;
    let entryDate = '';
    let entryBarIdx = -1;
    const trades = [];
    const equityCurve = [];
    const startClose = candles[0].close;
    const shouldEnter = (i) => {
        if (i < 30)
            return false;
        switch (req.strategy) {
            case 'EMA_CROSSOVER':
                return (ema9[i] !== null &&
                    ema21[i] !== null &&
                    ema9[i - 1] !== null &&
                    ema21[i - 1] !== null &&
                    ema9[i] > ema21[i] &&
                    ema9[i - 1] <= ema21[i - 1]);
            case 'RSI_MEAN_REVERSION':
                return rsi14[i] !== null && rsi14[i] < 32;
            case 'MACD_MOMENTUM':
                return (macd.histogram[i] !== null &&
                    macd.histogram[i - 1] !== null &&
                    macd.histogram[i] > 0 &&
                    macd.histogram[i - 1] <= 0);
            case 'SUPERTREND_FOLLOW':
                return st.directions[i] === 'BULLISH' && st.directions[i - 1] !== 'BULLISH';
            case 'BOLLINGER_BREAKOUT':
                return bb.upper[i] !== null && closes[i] > bb.upper[i];
        }
    };
    const shouldExitSignal = (i) => {
        switch (req.strategy) {
            case 'EMA_CROSSOVER':
                return ema9[i] !== null && ema21[i] !== null && ema9[i] < ema21[i];
            case 'RSI_MEAN_REVERSION':
                return rsi14[i] !== null && rsi14[i] > 65;
            case 'MACD_MOMENTUM':
                return macd.histogram[i] !== null && macd.histogram[i] < 0;
            case 'SUPERTREND_FOLLOW':
                return st.directions[i] === 'BEARISH';
            case 'BOLLINGER_BREAKOUT':
                return bb.middle[i] !== null && closes[i] < bb.middle[i];
        }
    };
    for (let i = 0; i < candles.length - 1; i++) {
        const bar = candles[i];
        const nextBar = candles[i + 1];
        const segment = i < splitIdx ? 'IN_SAMPLE' : 'OUT_OF_SAMPLE';
        // Check stop loss / take profit on open position using current bar prices
        if (shares > 0 && i > entryBarIdx) {
            const stopLevel = entryPrice * (1 - req.stopLossPct / 100);
            const targetLevel = entryPrice * (1 + req.takeProfitPct / 100);
            let exitPx = null;
            let reason = null;
            if (bar.low <= stopLevel) {
                exitPx = Math.min(bar.open, stopLevel) * (1 - slippageFactor);
                reason = 'STOP_LOSS';
            }
            else if (bar.high >= targetLevel) {
                exitPx = Math.max(bar.open, targetLevel) * (1 - slippageFactor);
                reason = 'TAKE_PROFIT';
            }
            else if (shouldExitSignal(i)) {
                // Execute signal on t+1 open to avoid look-ahead bias
                exitPx = nextBar.open * (1 - slippageFactor);
                reason = 'SIGNAL';
            }
            if (exitPx !== null && reason !== null) {
                const execDate = reason === 'SIGNAL' ? nextBar.isoDate : bar.isoDate;
                const buyVal = shares * entryPrice;
                const sellVal = shares * exitPx;
                const costs = computeIndianCosts(buyVal, sellVal, req.mode);
                const grossPnl = sellVal - buyVal;
                const netPnl = grossPnl - costs;
                cash += sellVal - costs;
                trades.push({
                    entryDate,
                    exitDate: execDate,
                    entryPrice: round2(entryPrice),
                    exitPrice: round2(exitPx),
                    shares,
                    grossPnlInr: round2(grossPnl),
                    costsInr: costs,
                    netPnlInr: round2(netPnl),
                    returnPct: round2((netPnl / Math.max(1, buyVal)) * 100),
                    exitReason: reason,
                    segment,
                });
                shares = 0;
                entryPrice = 0;
            }
        }
        // Entry evaluated on bar i close, executed on bar i+1 open
        if (shares === 0 && shouldEnter(i)) {
            const execBuyPrice = nextBar.open * (1 + slippageFactor);
            if (execBuyPrice > 0) {
                const maxInvest = cash * 0.96; // Reserve 4% buffer for statutory costs
                const qty = Math.floor(maxInvest / execBuyPrice);
                if (qty > 0) {
                    shares = qty;
                    entryPrice = execBuyPrice;
                    entryDate = nextBar.isoDate;
                    entryBarIdx = i + 1;
                    cash -= qty * execBuyPrice;
                }
            }
        }
        const markToMarket = cash + shares * bar.close;
        const benchmarkEq = req.initialCapital * (bar.close / startClose);
        equityCurve.push({
            date: bar.isoDate,
            equity: round2(markToMarket),
            benchmark: round2(benchmarkEq),
            segment,
        });
    }
    // Close remaining open position at final bar close
    const finalBar = candles[candles.length - 1];
    if (shares > 0) {
        const exitPx = finalBar.close * (1 - slippageFactor);
        const buyVal = shares * entryPrice;
        const sellVal = shares * exitPx;
        const costs = computeIndianCosts(buyVal, sellVal, req.mode);
        const grossPnl = sellVal - buyVal;
        const netPnl = grossPnl - costs;
        cash += sellVal - costs;
        trades.push({
            entryDate,
            exitDate: finalBar.isoDate,
            entryPrice: round2(entryPrice),
            exitPrice: round2(exitPx),
            shares,
            grossPnlInr: round2(grossPnl),
            costsInr: costs,
            netPnlInr: round2(netPnl),
            returnPct: round2((netPnl / Math.max(1, buyVal)) * 100),
            exitReason: 'END_OF_WINDOW',
            segment: 'OUT_OF_SAMPLE',
        });
        shares = 0;
    }
    equityCurve.push({
        date: finalBar.isoDate,
        equity: round2(cash),
        benchmark: round2(req.initialCapital * (finalBar.close / startClose)),
        segment: 'OUT_OF_SAMPLE',
    });
    const isCurve = equityCurve.filter((p) => p.segment === 'IN_SAMPLE').map((p) => p.equity);
    const oosCurve = equityCurve.filter((p) => p.segment === 'OUT_OF_SAMPLE').map((p) => p.equity);
    const oosStartCapital = isCurve.length > 0 ? isCurve[isCurve.length - 1] : req.initialCapital;
    const isTrades = trades.filter((t) => t.segment === 'IN_SAMPLE');
    const oosTrades = trades.filter((t) => t.segment === 'OUT_OF_SAMPLE');
    const inSample = summarizeSegment(isTrades, isCurve, req.initialCapital, Math.max(1, isCurve.length));
    const outOfSample = summarizeSegment(oosTrades, oosCurve, oosStartCapital, Math.max(1, oosCurve.length));
    const combined = summarizeSegment(trades, equityCurve.map((p) => p.equity), req.initialCapital, candles.length);
    const biasWarnings = [
        'Survivorship bias advisory: single-symbol backtest uses an actively listed NSE/BSE constituent and excludes delisted peers.',
        'Look-ahead protection enforced: signals generated on bar t close execute strictly at bar t+1 open plus slippage.',
    ];
    if (inSample.sharpeRatio - outOfSample.sharpeRatio > 0.75) {
        biasWarnings.push(`Walk-forward overfitting alert: Out-of-Sample Sharpe (${outOfSample.sharpeRatio}) degraded significantly vs In-Sample Sharpe (${inSample.sharpeRatio}).`);
    }
    if (trades.length < 8) {
        biasWarnings.push(`Low statistical sample (${trades.length} closed trades): metrics may have high variance.`);
    }
    return {
        symbol: req.symbol,
        strategy: req.strategy,
        mode: req.mode,
        inSampleRange: `${candles[0].isoDate} → ${candles[splitIdx - 1].isoDate}`,
        outOfSampleRange: `${candles[splitIdx].isoDate} → ${finalBar.isoDate}`,
        inSample,
        outOfSample,
        combined,
        equityCurve,
        trades,
        biasWarnings,
        costAssumptions: {
            brokerageModel: 'Min(₹20, 0.03%) per leg',
            sttPct: req.mode === 'DELIVERY' ? 0.1 : 0.025,
            exchangeTxnPct: 0.00297,
            stampDutyPct: req.mode === 'DELIVERY' ? 0.015 : 0.003,
            gstPct: 18,
            slippageBps: req.slippageBps,
        },
        dataTimestamp: finalBar.isoDate,
    };
}
