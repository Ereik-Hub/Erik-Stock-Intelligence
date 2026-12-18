import { computeIndianStatutoryCharges } from './backtester.js';
import { round2 } from './indicators.js';
import { computeTrailingStopLevel } from './intradayEngine.js';
/**
 * Interactive Intraday Capital Management & Position Sizing (§20).
 * Enforces daily loss limit, consecutive-loss cooldown (no martingale), overtrading cap,
 * duplicate signal guard, correlated sector cap, and emergency kill switch.
 */
export function calculateIntradayCapitalRisk(input) {
    const cap = Math.max(0, Number(input.accountCapitalInr) || 0);
    const availMargin = Math.max(0, Number(input.availableMarginInr) || cap);
    const riskPct = Math.min(5, Math.max(0.1, Number(input.riskPerTradePct) || 1));
    const entry = Math.max(0, Number(input.entryPrice) || 0);
    const sl = Math.max(0, Number(input.stopLossPrice) || 0);
    const target = Math.max(0, Number(input.targetPrice) || 0);
    const lev = Math.min(5, Math.max(1, Number(input.maxLeverageMultiple) || 1));
    const slipPct = Math.min(1, Math.max(0, Number(input.slippagePct) || 0.05));
    const blockedReasons = [];
    const warnings = [];
    const killSwitchActive = Boolean(input.killSwitchEngaged);
    if (killSwitchActive)
        blockedReasons.push('Emergency Trading Kill Switch is engaged.');
    const maxDailyLossInr = cap * ((Math.max(0.5, input.maxDailyLossPct || 3)) / 100);
    const dailyLossBreached = input.realizedDailyPnlInr <= -maxDailyLossInr && cap > 0;
    if (dailyLossBreached) {
        blockedReasons.push(`Daily loss limit (-₹${round2(maxDailyLossInr).toLocaleString('en-IN')}) breached.`);
    }
    const cooldownActive = input.maxConsecutiveLosses > 0 && input.consecutiveLosses >= input.maxConsecutiveLosses;
    if (cooldownActive) {
        blockedReasons.push(`Consecutive-loss cooldown active (${input.consecutiveLosses}/${input.maxConsecutiveLosses} losses). Position size locked to zero; no martingale scaling.`);
    }
    if (input.maxDailyTrades > 0 && input.tradesTakenToday >= input.maxDailyTrades) {
        blockedReasons.push(`Overtrading guard: ${input.tradesTakenToday}/${input.maxDailyTrades} daily trades reached.`);
    }
    if (input.maxSimultaneousPositions > 0 && input.openPositionsCount >= input.maxSimultaneousPositions) {
        blockedReasons.push(`Max simultaneous open positions (${input.openPositionsCount}/${input.maxSimultaneousPositions}) reached.`);
    }
    if (input.maxCorrelatedSectorPct > 0 && input.sameSectorExposurePct >= input.maxCorrelatedSectorPct) {
        blockedReasons.push(`Correlated sector exposure (${input.sameSectorExposurePct.toFixed(1)}%) hits ${input.maxCorrelatedSectorPct}% limit.`);
    }
    if (input.symbol &&
        input.recentSignalSymbols &&
        input.recentSignalSymbols.includes(input.symbol)) {
        warnings.push(`Duplicate signal guard: ${input.symbol} already evaluated/held in active session.`);
    }
    const validOrdering = input.direction === 'BUY'
        ? entry > 0 && sl > 0 && entry > sl && target > entry
        : entry > 0 && sl > 0 && sl > entry && target > 0 && entry > target;
    if (!validOrdering) {
        blockedReasons.push('Invalid Entry / Stop-Loss / Target price ordering for selected direction.');
    }
    const riskBudgetInr = round2(cap * (riskPct / 100));
    const rawRiskPerShare = validOrdering ? round2(Math.abs(entry - sl)) : 0;
    const slipPerShare = round2(entry * (slipPct / 100));
    const effectiveRiskPerShare = round2(rawRiskPerShare + slipPerShare * 2);
    let recommendedQuantity = 0;
    if (validOrdering && effectiveRiskPerShare > 0 && blockedReasons.length === 0) {
        const qtyByRisk = Math.floor(riskBudgetInr / effectiveRiskPerShare);
        const maxBuyingPower = availMargin * lev;
        const qtyByMargin = entry > 0 ? Math.floor(maxBuyingPower / entry) : 0;
        recommendedQuantity = Math.max(0, Math.min(qtyByRisk, qtyByMargin));
        if (qtyByRisk > qtyByMargin) {
            warnings.push(`Quantity capped by available margin (₹${availMargin.toLocaleString('en-IN')} × ${lev}x).`);
        }
    }
    const requiredCapitalInr = round2(recommendedQuantity * entry);
    const leveragedMarginUsedInr = round2(requiredCapitalInr / lev);
    const turnover = requiredCapitalInr + round2(recommendedQuantity * target);
    const estimatedChargesInr = recommendedQuantity > 0 ? computeIndianStatutoryCharges(turnover, 'INTRADAY') : 0;
    const estimatedSlippageInr = round2(recommendedQuantity * slipPerShare * 2);
    const totalFrictionInr = round2(estimatedChargesInr + estimatedSlippageInr);
    const maxRiskLossInr = round2(recommendedQuantity * rawRiskPerShare + totalFrictionInr);
    const grossTargetGain = round2(recommendedQuantity * Math.abs(target - entry));
    const projectedNetTargetInr = round2(grossTargetGain - totalFrictionInr);
    const rewardToRiskNet = maxRiskLossInr > 0 ? round2(projectedNetTargetInr / maxRiskLossInr) : 0;
    if (lev === 1) {
        warnings.push('Default 1x Paper / No-Leverage mode active unless broker margin configured.');
    }
    return {
        allowed: blockedReasons.length === 0 && recommendedQuantity > 0,
        blockedReasons,
        warnings,
        riskBudgetInr,
        rawRiskPerShare,
        effectiveRiskPerShare,
        recommendedQuantity,
        requiredCapitalInr,
        leveragedMarginUsedInr,
        estimatedChargesInr,
        estimatedSlippageInr,
        totalFrictionInr,
        maxRiskLossInr,
        projectedNetTargetInr,
        rewardToRiskNet,
        cooldownActive,
        dailyLossBreached,
        killSwitchActive,
    };
}
/**
 * Intraday Exit Management Engine (§21).
 * Never auto-converts failed intraday trades into BTST; enforces duplicate alert keys & short-auction warnings.
 */
export function evaluateIntradayExitSignals(positions, squareOffDeadlineActive, trailingParam = 1.0) {
    const sessionDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    return positions.map((pos) => {
        const isBuy = pos.direction === 'BUY';
        const pnlPerShare = isBuy
            ? pos.currentPrice - pos.entryPrice
            : pos.entryPrice - pos.currentPrice;
        const unrealizedPnlInr = round2(pnlPerShare * pos.quantity);
        const unrealizedPnlPct = pos.entryPrice > 0 ? round2((pnlPerShare / pos.entryPrice) * 100) : 0;
        const updatedTrailingStop = computeTrailingStopLevel({
            method: pos.trailingMethod,
            direction: pos.direction,
            entryPrice: pos.entryPrice,
            currentPrice: pos.currentPrice,
            initialStopLoss: pos.stopLoss,
            trailingParam,
            atr14: pos.atr14,
            vwap: pos.vwap,
            ema9: pos.ema9,
            swingLow: pos.swingLevel,
            swingHigh: pos.swingLevel,
        });
        // Monotonic lock: never widen trailing SL beyond current trailingStopLoss
        const safeTrail = isBuy
            ? Math.max(pos.trailingStopLoss, updatedTrailingStop)
            : Math.min(pos.trailingStopLoss, updatedTrailingStop);
        let action = 'HOLD';
        let reason = `Holding ${pos.direction} near ₹${pos.currentPrice}; Trailing SL (${pos.trailingMethod}) at ₹${safeTrail}.`;
        const slHit = isBuy ? pos.currentPrice <= pos.stopLoss : pos.currentPrice >= pos.stopLoss;
        const trailHit = isBuy ? pos.currentPrice <= safeTrail : pos.currentPrice >= safeTrail;
        const t3Hit = isBuy ? pos.currentPrice >= pos.target3 : pos.currentPrice <= pos.target3;
        const t2Hit = isBuy ? pos.currentPrice >= pos.target2 : pos.currentPrice <= pos.target2;
        const t1Hit = isBuy ? pos.currentPrice >= pos.target1 : pos.currentPrice <= pos.target1;
        const vwapRev = pos.vwap !== null &&
            (isBuy ? pos.currentPrice < pos.vwap * 0.996 : pos.currentPrice > pos.vwap * 1.004);
        if (pos.circuitHit || pos.negativeNewsAlert) {
            action = 'HIGH_RISK_WARNING';
            reason = pos.circuitHit
                ? 'Circuit limit freeze warning: liquidity/execution failure risk on open position.'
                : 'High-impact negative news catalyst detected during active session.';
        }
        else if (slHit) {
            action = 'EXIT_STOP_LOSS';
            reason = `Stop-loss ₹${pos.stopLoss} breached (LTP ₹${pos.currentPrice}). Close intraday position immediately; never convert to BTST.`;
        }
        else if (trailHit) {
            action = 'EXIT_TRAILING_SL';
            reason = `Trailing stop-loss ₹${safeTrail} breached (LTP ₹${pos.currentPrice}). Lock remaining gain / cut reversal.`;
        }
        else if (t3Hit) {
            action = 'BOOK_FULL_TARGET';
            reason = `Target 3 (₹${pos.target3}) achieved (+${unrealizedPnlPct}%). Book full intraday profit.`;
        }
        else if (t2Hit) {
            action = 'BOOK_T2_PARTIAL';
            reason = `Target 2 (₹${pos.target2}) achieved. Book second tranche and tighten trail to ₹${safeTrail}.`;
        }
        else if (t1Hit) {
            action = 'BOOK_T1_PARTIAL';
            reason = `Target 1 (₹${pos.target1}) hit. Book partial profit and move stop-loss to break-even/trail ₹${safeTrail}.`;
        }
        else if (squareOffDeadlineActive) {
            action = 'EXIT_SQUARE_OFF_DEADLINE';
            reason = 'Broker MIS square-off deadline active. Square off intraday trade before auto-liquidation penalties.';
        }
        else if (vwapRev) {
            action = 'EXIT_VWAP_REVERSAL';
            reason = `Price reversed cleanly across Session VWAP ₹${pos.vwap} against ${pos.direction} thesis.`;
        }
        const advisory = !isBuy
            ? 'SHORT POSITION ADVISORY: Uncovered equity shorts failing before close risk exchange short-delivery auction penalties.'
            : 'Strict intraday MIS rule: exit at stop/deadline — never convert losing intraday trades into BTST.';
        return {
            id: pos.id,
            symbol: pos.symbol,
            ticker: pos.ticker,
            direction: pos.direction,
            unrealizedPnlInr,
            unrealizedPnlPct,
            updatedTrailingStop: safeTrail,
            action,
            reason,
            dedupeKey: `INTRADAY:${pos.symbol}:${action}:${sessionDate}`,
            advisory,
        };
    });
}
