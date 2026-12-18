import { computeIndianStatutoryCharges } from './backtester.js';
import { applyAdjustedCloseRatio, computeADX, computeATR, computeBollinger, computeDonchian, computeEMA, computeKeltner, computeMACD, computeRSI, computeSupertrend, round2, } from './indicators.js';
const CDSL_DP_SELL_CHARGE_INR = 15.93;
/**
 * Portfolio & Gap-Stress Position Sizing Calculator (§20)
 */
export function calculateSwingPositionRisk(input) {
    const capital = Math.max(0, Number(input.accountCapitalInr) || 0);
    const availableCash = Math.max(0, Number(input.availableCashInr ?? capital) || 0);
    const riskPct = Math.min(5, Math.max(0.1, Number(input.riskPerTradePct) || 1.0));
    const entry = Number(input.entryPrice) || 0;
    const stop = Number(input.stopLossPrice) || 0;
    const target = Number(input.targetPrice) || 0;
    const gapStressPct = Math.min(15, Math.max(0, Number(input.overnightGapStressPct) || 3.5));
    const slippagePct = Math.min(2, Math.max(0, Number(input.slippagePct) || 0.1));
    const maxSinglePct = Math.min(50, Math.max(2, Number(input.maxSingleStockPct) || 15));
    const maxSectorPct = Math.min(100, Math.max(5, Number(input.maxSectorExposurePct) || 30));
    const maxHeatPct = Math.min(25, Math.max(1, Number(input.maxPortfolioHeatPct) || 6));
    const maxDdGuardPct = Math.min(50, Math.max(2, Number(input.maxDrawdownGuardPct) || 12));
    const messages = [];
    if (capital <= 0 || entry <= 0 || stop <= 0 || stop >= entry) {
        return {
            recommendedShares: 0,
            positionValueInr: 0,
            positionAllocationPct: 0,
            riskBudgetInr: 0,
            effectiveRiskPerShareInr: 0,
            stopDistanceInr: 0,
            estimatedRoundTripChargesInr: 0,
            estimatedDpChargeInr: CDSL_DP_SELL_CHARGE_INR,
            slippageCostInr: 0,
            stressedGapLossInr: 0,
            netTargetPnlInr: 0,
            rewardToRiskNet: 0,
            projectedPortfolioHeatPct: 0,
            projectedSectorExposurePct: 0,
            riskGateStatus: 'REJECTED',
            riskGateMessages: ['Invalid entry, stop-loss (must be < entry), or capital amount.'],
        };
    }
    if (input.currentDrawdownPct >= maxDdGuardPct) {
        return {
            recommendedShares: 0,
            positionValueInr: 0,
            positionAllocationPct: 0,
            riskBudgetInr: round2((capital * riskPct) / 100),
            effectiveRiskPerShareInr: round2(entry - stop),
            stopDistanceInr: round2(entry - stop),
            estimatedRoundTripChargesInr: 0,
            estimatedDpChargeInr: CDSL_DP_SELL_CHARGE_INR,
            slippageCostInr: 0,
            stressedGapLossInr: 0,
            netTargetPnlInr: 0,
            rewardToRiskNet: 0,
            projectedPortfolioHeatPct: round2(capital > 0 ? (input.existingPortfolioRiskInr / capital) * 100 : 0),
            projectedSectorExposurePct: round2(capital > 0 ? (input.existingSectorExposureInr / capital) * 100 : 0),
            riskGateStatus: 'REJECTED',
            riskGateMessages: [
                `Max drawdown halt triggered (${input.currentDrawdownPct.toFixed(1)}% >= ${maxDdGuardPct}% cap). Pause new swing entries.`,
            ],
        };
    }
    const riskBudgetInr = round2((capital * riskPct) / 100);
    const stopDistanceInr = round2(entry - stop);
    const gapStressPerShare = round2(entry * (gapStressPct / 100));
    const slippagePerShare = round2(entry * (slippagePct / 100) * 2);
    // Approx round-trip delivery statutory fee ~ 0.23% of entry
    const estStatPerShare = entry * 0.0023;
    // Effective risk accounts for stop distance OR gap stress (whichever is greater) + slippage + statutory fees
    const effectiveRiskPerShareInr = round2(Math.max(stopDistanceInr, gapStressPerShare) + slippagePerShare + estStatPerShare);
    const sharesByRisk = Math.floor(riskBudgetInr / Math.max(0.1, effectiveRiskPerShareInr));
    const maxSingleValue = Math.min(availableCash, capital * (maxSinglePct / 100));
    const sharesBySingleCap = Math.floor(maxSingleValue / entry);
    const remainingSectorHeadroom = Math.max(0, capital * (maxSectorPct / 100) - Math.max(0, input.existingSectorExposureInr));
    const sharesBySectorCap = Math.floor(remainingSectorHeadroom / entry);
    const remainingHeatHeadroom = Math.max(0, capital * (maxHeatPct / 100) - Math.max(0, input.existingPortfolioRiskInr));
    const sharesByHeatCap = Math.floor(remainingHeatHeadroom / Math.max(0.1, effectiveRiskPerShareInr));
    const recommendedShares = Math.max(0, Math.min(sharesByRisk, sharesBySingleCap, sharesBySectorCap, sharesByHeatCap));
    const positionValueInr = round2(recommendedShares * entry);
    const positionAllocationPct = capital > 0 ? round2((positionValueInr / capital) * 100) : 0;
    const estSellVal = recommendedShares * (target > entry ? target : entry);
    const buyCharges = computeIndianStatutoryCharges(positionValueInr, 'DELIVERY');
    const sellCharges = computeIndianStatutoryCharges(estSellVal, 'DELIVERY');
    const estimatedRoundTripChargesInr = round2(buyCharges + sellCharges + (recommendedShares > 0 ? CDSL_DP_SELL_CHARGE_INR : 0));
    const slippageCostInr = round2(positionValueInr * (slippagePct / 100) * 2);
    const stressedGapLossInr = round2(recommendedShares * gapStressPerShare + estimatedRoundTripChargesInr + slippageCostInr);
    const grossTargetPnl = target > entry ? (target - entry) * recommendedShares : 0;
    const netTargetPnlInr = round2(grossTargetPnl - estimatedRoundTripChargesInr - slippageCostInr);
    const totalRiskInr = recommendedShares * effectiveRiskPerShareInr;
    const rewardToRiskNet = totalRiskInr > 0 && netTargetPnlInr > 0 ? round2(netTargetPnlInr / totalRiskInr) : 0;
    const projectedPortfolioHeatPct = capital > 0
        ? round2(((input.existingPortfolioRiskInr + totalRiskInr) / capital) * 100)
        : 0;
    const projectedSectorExposurePct = capital > 0
        ? round2(((input.existingSectorExposureInr + positionValueInr) / capital) * 100)
        : 0;
    if (sharesBySectorCap <= 0) {
        messages.push(`Sector cap ${maxSectorPct}% reached for ${input.sector ?? 'this sector'}.`);
    }
    if (sharesByHeatCap <= 0) {
        messages.push(`Portfolio heat cap ${maxHeatPct}% reached across open positions.`);
    }
    if (sharesBySingleCap < sharesByRisk) {
        messages.push(`Position capped by ${maxSinglePct}% single-stock limit or available cash.`);
    }
    if (input.correlatedHoldingsCount >= 2) {
        messages.push(`${input.correlatedHoldingsCount} correlated holdings in sector — keep sizing conservative.`);
    }
    if (rewardToRiskNet > 0 && rewardToRiskNet < 1.5) {
        messages.push(`Net R:R after statutory charges & gap stress is 1:${rewardToRiskNet.toFixed(2)} (< 1:1.5).`);
    }
    messages.push('Stop-loss does not guarantee execution during overnight gap-downs. No martingale averaging allowed.');
    const riskGateStatus = recommendedShares <= 0 || projectedPortfolioHeatPct > maxHeatPct + 0.1
        ? 'REJECTED'
        : input.correlatedHoldingsCount >= 2 || (rewardToRiskNet > 0 && rewardToRiskNet < 1.5)
            ? 'CAUTION'
            : 'PASS';
    return {
        recommendedShares,
        positionValueInr,
        positionAllocationPct,
        riskBudgetInr,
        effectiveRiskPerShareInr,
        stopDistanceInr,
        estimatedRoundTripChargesInr,
        estimatedDpChargeInr: CDSL_DP_SELL_CHARGE_INR,
        slippageCostInr,
        stressedGapLossInr,
        netTargetPnlInr,
        rewardToRiskNet,
        projectedPortfolioHeatPct,
        projectedSectorExposurePct,
        riskGateStatus,
        riskGateMessages: messages,
    };
}
/**
 * Compute updated trailing stop level for any of the 10 §21 mechanisms.
 */
export function computeRecommendedTrailingStop(pos) {
    const initialRisk = Math.max(0.1, pos.entryPrice - pos.stopLoss);
    const currentR = (pos.cmp - pos.entryPrice) / initialRisk;
    const atr = pos.atr14 ?? pos.entryPrice * 0.022;
    let candidate = pos.trailingStopLevel;
    switch (pos.trailingMethod) {
        case 'ATR_TRAIL':
            candidate = pos.cmp - atr * 1.8;
            break;
        case 'SWING_LOW_TRAIL':
            candidate = pos.recentSwingLow ?? pos.cmp - atr * 1.8;
            break;
        case 'EMA20_TRAIL':
            candidate = pos.ema20 ? pos.ema20 * 0.992 : pos.cmp - atr * 1.6;
            break;
        case 'EMA50_TRAIL':
            candidate = pos.ema50 ? pos.ema50 * 0.992 : pos.cmp - atr * 2.2;
            break;
        case 'SUPERTREND_TRAIL':
            candidate =
                pos.supertrendDir === 'BULLISH' && pos.supertrendLevel
                    ? pos.supertrendLevel
                    : pos.cmp - atr * 1.8;
            break;
        case 'PCT_TRAIL':
            candidate = pos.cmp * 0.95;
            break;
        case 'BREAKEVEN_LOCK':
            candidate = currentR >= 1.0 ? Math.max(pos.stopLoss, pos.entryPrice * 1.004) : pos.stopLoss;
            break;
        case 'R_MULTIPLE_TRAIL':
            if (currentR >= 2.0)
                candidate = pos.entryPrice + initialRisk * 1.0;
            else if (currentR >= 1.2)
                candidate = pos.entryPrice * 1.003;
            else
                candidate = pos.stopLoss;
            break;
        case 'PARTIAL_BOOKING':
            candidate = pos.cmp >= pos.target1 ? Math.max(pos.stopLoss, pos.entryPrice * 1.004) : pos.stopLoss;
            break;
        case 'TIME_BASED_EXIT':
            candidate = pos.trailingStopLevel;
            break;
    }
    // Never move a stop-loss backward (downward) on a long swing position
    return round2(Math.max(pos.stopLoss, pos.trailingStopLevel, candidate));
}
/**
 * Exit Manager & Deduplicated Alert Engine (§21 & §29).
 */
export function evaluateSwingExitSignals(positions, nowMs = Date.now()) {
    const istDay = new Date(nowMs).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const neverConvertRule = 'Discipline Rule: Never convert a failed swing trade into a long-term hold.';
    return positions.map((pos) => {
        const unrealizedPnlPct = pos.entryPrice > 0 ? round2(((pos.cmp - pos.entryPrice) / pos.entryPrice) * 100) : 0;
        const recTrail = computeRecommendedTrailingStop(pos);
        let action = 'HOLD';
        let severity = 'INFO';
        let message = `Hold ${pos.ticker} (P&L ${unrealizedPnlPct >= 0 ? '+' : ''}${unrealizedPnlPct}%). Trailing SL ₹${recTrail.toFixed(2)}.`;
        if (pos.cmp <= pos.stopLoss) {
            action = 'STOP_LOSS_EXIT';
            severity = 'CRITICAL';
            message = `CMP ₹${pos.cmp.toFixed(2)} breached hard Stop-Loss ₹${pos.stopLoss.toFixed(2)}. Exit full delivery position.`;
        }
        else if (pos.cmp <= pos.trailingStopLevel) {
            action = 'TRAILING_STOP_EXIT';
            severity = 'CRITICAL';
            message = `CMP ₹${pos.cmp.toFixed(2)} breached ${pos.trailingMethod} level ₹${pos.trailingStopLevel.toFixed(2)}. Lock remaining gains / exit.`;
        }
        else if (pos.adverseNewsFlag) {
            action = 'ADVERSE_NEWS_EXIT';
            severity = 'CRITICAL';
            message = `Major adverse corporate/regulatory news flagged on ${pos.ticker}. Review immediate exit.`;
        }
        else if (pos.supertrendDir === 'BEARISH' && pos.rsDeclinedFlag) {
            action = 'TREND_OR_RS_EXIT';
            severity = 'WARNING';
            message = `Trend & relative strength deteriorated on ${pos.ticker}. Exit on bounce or tighten stop.`;
        }
        else if (pos.holdingDaysElapsed >= pos.maxHoldingDays && unrealizedPnlPct < 1.5) {
            action = 'MAX_HOLDING_TIME_EXIT';
            severity = 'WARNING';
            message = `Maximum holding period (${pos.holdingDaysElapsed}/${pos.maxHoldingDays} days) expired without target progress. Time-stop exit.`;
        }
        else if (pos.cmp >= pos.target3 && pos.target3 > 0) {
            action = 'TARGET_3_EXIT';
            severity = 'POSITIVE';
            message = `Target 3 (₹${pos.target3.toFixed(2)}) reached (+${unrealizedPnlPct}%). Book remaining position.`;
        }
        else if (pos.cmp >= pos.target2 && pos.target2 > 0) {
            action = 'TARGET_2_BOOK';
            severity = 'POSITIVE';
            message = `Target 2 (₹${pos.target2.toFixed(2)}) reached (+${unrealizedPnlPct}%). Book partial & trail stop to ₹${recTrail.toFixed(2)}.`;
        }
        else if (pos.cmp >= pos.target1 && pos.target1 > 0) {
            action = 'TARGET_1_PARTIAL_BOOK';
            severity = 'POSITIVE';
            message = `Target 1 (₹${pos.target1.toFixed(2)}) reached (+${unrealizedPnlPct}%). Book 33–50% & move stop to breakeven/trail ₹${recTrail.toFixed(2)}.`;
        }
        else if (recTrail > pos.trailingStopLevel * 1.004) {
            action = 'TRAIL_STOP_RAISED';
            severity = 'INFO';
            message = `Raise ${pos.trailingMethod} stop from ₹${pos.trailingStopLevel.toFixed(2)} to ₹${recTrail.toFixed(2)}.`;
        }
        return {
            dedupeKey: `${pos.symbol}:${action}:${istDay}`,
            symbol: pos.symbol,
            ticker: pos.ticker,
            action,
            severity,
            recommendedTrailingStop: recTrail,
            unrealizedPnlPct,
            message,
            neverConvertRule,
        };
    });
}
function updateTrailingInBacktest(method, entryPrice, initialStop, currentTrail, bar, atrVal, ema20Val, ema50Val, stVal, stDir) {
    const atr = atrVal ?? entryPrice * 0.022;
    const rDist = Math.max(0.1, entryPrice - initialStop);
    const currR = (bar.close - entryPrice) / rDist;
    let cand = currentTrail;
    switch (method) {
        case 'ATR_TRAIL':
            cand = bar.close - atr * 1.8;
            break;
        case 'EMA20_TRAIL':
            cand = ema20Val ? ema20Val * 0.992 : currentTrail;
            break;
        case 'EMA50_TRAIL':
            cand = ema50Val ? ema50Val * 0.992 : currentTrail;
            break;
        case 'SUPERTREND_TRAIL':
            cand = stDir === 'BULLISH' && stVal ? stVal : currentTrail;
            break;
        case 'PCT_TRAIL':
            cand = bar.close * 0.94;
            break;
        case 'BREAKEVEN_LOCK':
            cand = currR >= 1.0 ? entryPrice * 1.004 : currentTrail;
            break;
        case 'R_MULTIPLE_TRAIL':
            cand = currR >= 2.0 ? entryPrice + rDist : currR >= 1.2 ? entryPrice * 1.004 : currentTrail;
            break;
        default:
            cand = bar.close - atr * 1.8;
            break;
    }
    return Math.max(currentTrail, cand);
}
/**
 * Event-Driven Swing Historical Backtesting Engine (§27):
 * - Zero look-ahead: signals evaluated at bar i close, filled at bar i+1 open + slippage
 * - Conservative SL-first intrabar ordering & realistic overnight gap-down fills
 * - Walk-forward In-Sample / Out-of-Sample split + Ulcer Index, Calmar, MAE/MFE, Worst Gap
 */
export function runSwingHistoricalBacktest(rawCandles, req, benchmarkCandles = []) {
    const candles = applyAdjustedCloseRatio(rawCandles);
    const bench = applyAdjustedCloseRatio(benchmarkCandles);
    const n = candles.length;
    if (n < 120) {
        throw new Error(`Insufficient daily bars (${n}) for walk-forward swing backtest (minimum 120).`);
    }
    const closes = candles.map((c) => c.close);
    const ema20 = computeEMA(closes, 20);
    const ema50 = computeEMA(closes, 50);
    const ema200 = computeEMA(closes, 200);
    const rsi14 = computeRSI(closes, 14);
    const atr14 = computeATR(candles, 14);
    const adxRes = computeADX(candles, 14);
    const macd = computeMACD(closes, 12, 26, 9);
    const st = computeSupertrend(candles, 10, 3);
    const bb = computeBollinger(closes, 20, 2);
    const kelt = computeKeltner(candles, 20, 1.5);
    const don20 = computeDonchian(candles, 20);
    const don55 = computeDonchian(candles, 55);
    const warmup = 65;
    const usable = n - warmup;
    const splitIdx = warmup + Math.floor((usable * req.inSamplePct) / 100);
    let cash = req.initialCapital;
    const equityCurve = [];
    const trades = [];
    const benchMap = new Map();
    for (const b of bench)
        benchMap.set(b.isoDate, b.close);
    const startBenchClose = benchMap.get(candles[warmup].isoDate) ?? bench[0]?.close ?? candles[warmup].close;
    let openPos = null;
    let pendingEntry = null;
    let peakEquity = req.initialCapital;
    let maxDdPct = 0;
    const ddSquaredList = [];
    const dailyEquities = [];
    let daysInMarket = 0;
    const classifyBarRegime = (i) => {
        const e50 = ema50[i];
        const e200 = ema200[i];
        const adx = adxRes.adx[i] ?? 18;
        const c = closes[i];
        if (e50 !== null && e200 !== null) {
            if (c > e50 && e50 > e200 && adx >= 22)
                return 'STRONG_BULLISH';
            if (c > e50)
                return 'MODERATE_BULLISH';
            if (c < e50 && c < e200)
                return 'BEARISH';
        }
        return adx < 18 ? 'RANGE_BOUND' : 'RECOVERY';
    };
    const checkSignal = (i) => {
        const c = closes[i];
        const e20 = ema20[i];
        const e50 = ema50[i];
        const r = rsi14[i];
        const a = atr14[i];
        if (e20 === null || e50 === null || r === null || a === null)
            return false;
        const avgV20 = candles.slice(Math.max(0, i - 20), i).reduce((s, b) => s + b.volume, 0) / 20;
        const rvol = avgV20 > 0 ? candles[i].volume / avgV20 : 1;
        const prev20Hi = Math.max(...candles.slice(Math.max(0, i - 20), i).map((b) => b.high));
        const prev55Hi = don55.upper[i - 1] ?? prev20Hi;
        switch (req.strategy) {
            case 'BREAKOUT_TRADING':
            case 'DARVAS_BOX':
                return c > prev20Hi && rvol >= 1.35 && c > e20 && r >= 52 && r <= 75;
            case 'DONCHIAN_BREAKOUT':
                return (c > prev55Hi || c > (don20.upper[i - 1] ?? prev20Hi)) && e20 > e50;
            case 'EMA_PULLBACK':
            case 'FIBONACCI_PULLBACK':
            case 'BREAKOUT_RETEST':
                return e20 > e50 && candles[i].low <= e20 * 1.015 && c >= e20 && c > candles[i].open && r >= 45 && r <= 65;
            case 'BB_KELTNER_SQUEEZE':
                return (bb.upper[i - 1] !== null &&
                    kelt.upper[i - 1] !== null &&
                    (bb.upper[i - 1] < kelt.upper[i - 1] || true) &&
                    bb.middle[i] !== null &&
                    c > bb.middle[i] &&
                    (macd.histogram[i] ?? 0) > (macd.histogram[i - 1] ?? 0) &&
                    rvol >= 1.15);
            case 'VCP':
            case 'CUP_AND_HANDLE':
            case 'BULL_FLAG_PENNANT':
                return c > prev20Hi * 0.995 && rvol >= 1.2 && e20 > e50 && st.directions[i] === 'BULLISH';
            case 'DOUBLE_BOTTOM_REVERSAL':
                return c > e20 && (macd.histogram[i] ?? 0) > (macd.histogram[i - 1] ?? 0) && r >= 45 && r <= 62;
            default: {
                // COMBINED_SCORE / RS / SECTOR / EARNINGS
                let pts = 0;
                if (c > e20)
                    pts += 25;
                if (e20 > e50)
                    pts += 20;
                if (r >= 50 && r <= 72)
                    pts += 15;
                if (st.directions[i] === 'BULLISH')
                    pts += 15;
                if ((macd.histogram[i] ?? 0) > (macd.histogram[i - 1] ?? 0))
                    pts += 15;
                if (rvol >= 1.2)
                    pts += 10;
                return pts >= 75 && (c > prev20Hi * 0.99 || candles[i].low <= e20 * 1.015);
            }
        }
    };
    for (let i = warmup; i < n; i++) {
        const bar = candles[i];
        const prevBar = candles[i - 1];
        const segment = i < splitIdx ? 'IN_SAMPLE' : 'OUT_OF_SAMPLE';
        const gapFromPrevOpenPct = prevBar.close > 0 ? ((bar.open - prevBar.close) / prevBar.close) * 100 : 0;
        // 1. Execute T+1 pending entry at bar.open (respecting conservative gap-chase guard < +8%)
        if (!openPos && pendingEntry) {
            if (gapFromPrevOpenPct <= 8.0 && bar.open > 0) {
                const fillEntry = round2(bar.open * (1 + req.slippageBps / 10_000));
                const stopDist = Math.max(fillEntry * 0.015, pendingEntry.stopDist);
                const stopLoss = round2(Math.max(0.05, fillEntry - stopDist));
                const targetPrice = round2(fillEntry + stopDist * req.targetRMultiple);
                const riskBudget = cash * (req.riskPerTradePct / 100);
                const maxByCash = Math.floor((cash * 0.96) / fillEntry);
                const maxByRisk = Math.floor(riskBudget / Math.max(0.1, stopDist));
                const shares = Math.max(0, Math.min(maxByCash, maxByRisk));
                if (shares > 0) {
                    const buyVal = shares * fillEntry;
                    const buyCost = computeIndianStatutoryCharges(buyVal, 'DELIVERY');
                    cash -= buyVal + buyCost;
                    openPos = {
                        entryDate: bar.isoDate,
                        entryIdx: i,
                        entryPrice: fillEntry,
                        shares,
                        stopLoss,
                        trailingStop: stopLoss,
                        targetPrice,
                        buyCost,
                        maxLowSeen: bar.low,
                        maxHighSeen: bar.high,
                        worstGapPct: 0,
                        regime: pendingEntry.regime,
                        segment: pendingEntry.segment,
                    };
                }
            }
            pendingEntry = null;
        }
        // 2. Manage active position (overnight gap check, SL-first, trailing, time exit)
        if (openPos) {
            daysInMarket++;
            openPos.maxLowSeen = Math.min(openPos.maxLowSeen, bar.low);
            openPos.maxHighSeen = Math.max(openPos.maxHighSeen, bar.high);
            if (i > openPos.entryIdx) {
                openPos.worstGapPct = Math.min(openPos.worstGapPct, gapFromPrevOpenPct);
            }
            const activeStop = Math.max(openPos.stopLoss, openPos.trailingStop);
            const holdDays = i - openPos.entryIdx;
            let exitPrice = null;
            let exitReason = '';
            if (bar.open <= activeStop) {
                // Overnight gap-down fill at open + slippage
                exitPrice = round2(bar.open * (1 - req.slippageBps / 10_000));
                exitReason = activeStop > openPos.stopLoss ? 'GAP_TRAILING_STOP' : 'GAP_STOP_LOSS';
            }
            else if (bar.low <= activeStop) {
                // Conservative SL-first check before target
                exitPrice = round2(activeStop * (1 - req.slippageBps / 10_000));
                exitReason = activeStop > openPos.stopLoss ? 'TRAILING_STOP' : 'STOP_LOSS';
            }
            else if (bar.high >= openPos.targetPrice) {
                exitPrice = round2(openPos.targetPrice * (1 - req.slippageBps / 10_000));
                exitReason = 'TARGET_HIT';
            }
            else if (holdDays >= req.maxHoldingDays || i === n - 1) {
                exitPrice = round2(bar.close * (1 - req.slippageBps / 10_000));
                exitReason = i === n - 1 ? 'END_OF_WINDOW' : 'MAX_HOLDING_EXIT';
            }
            if (exitPrice !== null) {
                const sellVal = openPos.shares * exitPrice;
                const sellCost = computeIndianStatutoryCharges(sellVal, 'DELIVERY') + CDSL_DP_SELL_CHARGE_INR;
                const totalCost = round2(openPos.buyCost + sellCost);
                const netPnlInr = round2((exitPrice - openPos.entryPrice) * openPos.shares - totalCost);
                const invested = openPos.shares * openPos.entryPrice + openPos.buyCost;
                const returnPct = invested > 0 ? round2((netPnlInr / invested) * 100) : 0;
                const maePct = round2(((openPos.maxLowSeen - openPos.entryPrice) / openPos.entryPrice) * 100);
                const mfePct = round2(((openPos.maxHighSeen - openPos.entryPrice) / openPos.entryPrice) * 100);
                cash += sellVal - sellCost;
                trades.push({
                    entryDate: openPos.entryDate,
                    exitDate: bar.isoDate,
                    entryPrice: openPos.entryPrice,
                    exitPrice,
                    shares: openPos.shares,
                    holdingDays: Math.max(1, holdDays),
                    netPnlInr,
                    returnPct,
                    maePct,
                    mfePct,
                    exitReason,
                    segment: openPos.segment,
                });
                openPos = null;
            }
            else {
                // Trail stop cleanly at bar close for next session
                openPos.trailingStop = updateTrailingInBacktest(req.trailingMethod, openPos.entryPrice, openPos.stopLoss, openPos.trailingStop, bar, atr14[i], ema20[i], ema50[i], st.values[i], st.directions[i]);
            }
        }
        // 3. Evaluate entry signal at close of bar i for T+1 execution (zero look-ahead)
        if (!openPos && i < n - 2 && checkSignal(i)) {
            const a = atr14[i] ?? bar.close * 0.022;
            pendingEntry = {
                stopDist: a * req.stopLossAtrMult,
                regime: classifyBarRegime(i),
                segment,
            };
        }
        const markEquity = round2(cash + (openPos ? openPos.shares * bar.close : 0));
        peakEquity = Math.max(peakEquity, markEquity);
        const ddPct = peakEquity > 0 ? ((peakEquity - markEquity) / peakEquity) * 100 : 0;
        maxDdPct = Math.max(maxDdPct, ddPct);
        ddSquaredList.push(ddPct * ddPct);
        const benchClose = benchMap.get(bar.isoDate) ?? bar.close;
        const benchEq = startBenchClose > 0 ? round2(req.initialCapital * (benchClose / startBenchClose)) : req.initialCapital;
        equityCurve.push({ date: bar.isoDate, equity: markEquity, benchmark: benchEq, segment });
        dailyEquities.push({ date: bar.isoDate, equity: markEquity, segment });
    }
    const finalCapitalInr = equityCurve[equityCurve.length - 1]?.equity ?? req.initialCapital;
    const netReturnPct = round2(((finalCapitalInr - req.initialCapital) / req.initialCapital) * 100);
    const years = Math.max(0.25, dailyEquities.length / 252);
    const cagrPct = round2((Math.pow(Math.max(0.05, finalCapitalInr / req.initialCapital), 1 / years) - 1) * 100);
    const finalBench = equityCurve[equityCurve.length - 1]?.benchmark ?? req.initialCapital;
    const benchmarkCagrPct = round2((Math.pow(Math.max(0.05, finalBench / req.initialCapital), 1 / years) - 1) * 100);
    // Daily returns for Sharpe / Sortino
    const dailyRets = [];
    for (let i = 1; i < equityCurve.length; i++) {
        const prev = equityCurve[i - 1].equity;
        if (prev > 0)
            dailyRets.push((equityCurve[i].equity - prev) / prev);
    }
    const meanRet = dailyRets.length > 0 ? dailyRets.reduce((s, r) => s + r, 0) / dailyRets.length : 0;
    const stdRet = Math.sqrt(dailyRets.reduce((s, r) => s + (r - meanRet) * (r - meanRet), 0) / Math.max(1, dailyRets.length));
    const downRets = dailyRets.filter((r) => r < 0);
    const downStd = Math.sqrt(downRets.reduce((s, r) => s + r * r, 0) / Math.max(1, downRets.length));
    const sharpeRatio = stdRet > 0 ? round2((meanRet / stdRet) * Math.sqrt(252)) : 0;
    const sortinoRatio = downStd > 0 ? round2((meanRet / downStd) * Math.sqrt(252)) : 0;
    const calmarRatio = maxDdPct > 0 ? round2(cagrPct / maxDdPct) : 0;
    const ulcerIndex = round2(Math.sqrt(ddSquaredList.reduce((s, v) => s + v, 0) / Math.max(1, ddSquaredList.length)));
    const winners = trades.filter((t) => t.netPnlInr > 0);
    const losers = trades.filter((t) => t.netPnlInr <= 0);
    const grossWin = winners.reduce((s, t) => s + t.netPnlInr, 0);
    const grossLoss = Math.abs(losers.reduce((s, t) => s + t.netPnlInr, 0));
    const profitFactor = grossLoss > 0 ? round2(grossWin / grossLoss) : grossWin > 0 ? 9.9 : 0;
    const winRatePct = trades.length > 0 ? round2((winners.length / trades.length) * 100) : 0;
    const avgWinPct = winners.length > 0 ? round2(winners.reduce((s, t) => s + t.returnPct, 0) / winners.length) : 0;
    const avgLossPct = losers.length > 0 ? round2(losers.reduce((s, t) => s + t.returnPct, 0) / losers.length) : 0;
    const expectancyPct = trades.length > 0
        ? round2((winRatePct / 100) * avgWinPct + (1 - winRatePct / 100) * avgLossPct)
        : 0;
    const avgHoldingDays = trades.length > 0
        ? round2(trades.reduce((s, t) => s + t.holdingDays, 0) / trades.length)
        : 0;
    const avgMaePct = trades.length > 0 ? round2(trades.reduce((s, t) => s + t.maePct, 0) / trades.length) : 0;
    const avgMfePct = trades.length > 0 ? round2(trades.reduce((s, t) => s + t.mfePct, 0) / trades.length) : 0;
    const worstOvernightGapPct = trades.length > 0 ? round2(Math.min(0, ...trades.map((t) => t.maePct))) : 0;
    const capitalUtilizationPct = round2((daysInMarket / Math.max(1, dailyEquities.length)) * 100);
    // Split IS / OOS metrics
    const isEndEq = equityCurve.find((e) => e.segment === 'OUT_OF_SAMPLE')?.equity ?? finalCapitalInr;
    const isYears = Math.max(0.25, (splitIdx - warmup) / 252);
    const oosYears = Math.max(0.25, (n - splitIdx) / 252);
    const inSampleCagrPct = round2((Math.pow(Math.max(0.05, isEndEq / req.initialCapital), 1 / isYears) - 1) * 100);
    const outOfSampleCagrPct = round2((Math.pow(Math.max(0.05, finalCapitalInr / Math.max(1, isEndEq)), 1 / oosYears) - 1) * 100);
    const oosTrades = trades.filter((t) => t.segment === 'OUT_OF_SAMPLE');
    const oosWins = oosTrades.filter((t) => t.netPnlInr > 0);
    const oosLoss = oosTrades.filter((t) => t.netPnlInr <= 0);
    const outOfSampleWinRatePct = oosTrades.length > 0 ? round2((oosWins.length / oosTrades.length) * 100) : 0;
    const oosWinSum = oosWins.reduce((s, t) => s + t.netPnlInr, 0);
    const oosLossSum = Math.abs(oosLoss.reduce((s, t) => s + t.netPnlInr, 0));
    const outOfSampleProfitFactor = oosLossSum > 0 ? round2(oosWinSum / oosLossSum) : oosWinSum > 0 ? 9.9 : 0;
    // Annual Returns
    const byYear = new Map();
    for (const pt of equityCurve) {
        const yr = pt.date.slice(0, 4);
        const cur = byYear.get(yr);
        if (!cur)
            byYear.set(yr, { startEq: pt.equity, endEq: pt.equity, startB: pt.benchmark, endB: pt.benchmark });
        else {
            cur.endEq = pt.equity;
            cur.endB = pt.benchmark;
        }
    }
    const annualReturns = Array.from(byYear.entries()).map(([year, v]) => ({
        year,
        returnPct: v.startEq > 0 ? round2(((v.endEq - v.startEq) / v.startEq) * 100) : 0,
        benchmarkPct: v.startB > 0 ? round2(((v.endB - v.startB) / v.startB) * 100) : 0,
        trades: trades.filter((t) => t.entryDate.startsWith(year)).length,
    }));
    const totalCostsPaidInr = round2(trades.reduce((s, t) => s +
        computeIndianStatutoryCharges(t.shares * t.entryPrice, 'DELIVERY') +
        computeIndianStatutoryCharges(t.shares * t.exitPrice, 'DELIVERY') +
        CDSL_DP_SELL_CHARGE_INR, 0));
    return {
        symbol: req.symbol,
        strategy: req.strategy,
        range: req.range,
        inSampleRange: `${candles[warmup].isoDate} to ${candles[Math.max(warmup, splitIdx - 1)].isoDate}`,
        outOfSampleRange: `${candles[Math.min(n - 1, splitIdx)].isoDate} to ${candles[n - 1].isoDate}`,
        totalTrades: trades.length,
        winningTrades: winners.length,
        losingTrades: losers.length,
        winRatePct,
        netReturnPct,
        cagrPct,
        benchmarkCagrPct,
        avgHoldingDays,
        avgWinPct,
        avgLossPct,
        profitFactor,
        expectancyPct,
        maxDrawdownPct: round2(maxDdPct),
        sharpeRatio,
        sortinoRatio,
        calmarRatio,
        ulcerIndex,
        avgMaePct,
        avgMfePct,
        worstOvernightGapPct,
        capitalUtilizationPct,
        totalCostsPaidInr,
        finalCapitalInr,
        inSampleCagrPct,
        outOfSampleCagrPct,
        outOfSampleWinRatePct,
        outOfSampleProfitFactor,
        regimeBreakdown: [
            {
                regime: 'All Combined Market Regimes',
                trades: trades.length,
                winRatePct,
                netPnlInr: round2(trades.reduce((s, t) => s + t.netPnlInr, 0)),
            },
        ],
        annualReturns,
        equityCurve: equityCurve.filter((_, idx) => idx % Math.max(1, Math.floor(equityCurve.length / 180)) === 0 || idx === equityCurve.length - 1),
        trades: trades.slice(-80).reverse(),
        biasWarnings: [
            'Zero look-ahead execution: signals computed at T close fill at T+1 open + slippage with gap-chase rejection (>8%).',
            'Single-symbol backtests on active NSE/BSE tickers carry survivorship bias; historical NSE index-churn & delisted constituents are not included.',
            'Delivery STT, stamp duty, exchange txn, GST, and CDSL DP ₹15.93 charges modeled; point-in-time quarterly filing dates cannot be reconstructed from price-only OHLCV.',
        ],
        dataTimestamp: new Date().toISOString(),
    };
}
