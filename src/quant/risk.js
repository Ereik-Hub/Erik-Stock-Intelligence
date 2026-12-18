import { round2 } from './indicators.js';
export function calculateRiskAndPositionSize(input) {
    const messages = [];
    let status = 'PASS';
    const riskPerShare = input.entryPrice - input.stopLossPrice;
    if (input.accountCapitalInr <= 0 || input.entryPrice <= 0) {
        return {
            recommendedShares: 0,
            positionValueInr: 0,
            positionExposurePct: 0,
            riskPerShareInr: 0,
            maxLossInr: 0,
            potentialRewardInr: 0,
            rewardToRisk: 0,
            atrSuggestedStop: input.atr14 ? round2(input.entryPrice - 1.5 * input.atr14) : null,
            halfKellyPct: null,
            projectedPortfolioHeatPct: 0,
            riskGateStatus: 'REJECTED',
            riskGateMessages: ['Invalid account capital or entry price.'],
        };
    }
    if (riskPerShare <= 0) {
        return {
            recommendedShares: 0,
            positionValueInr: 0,
            positionExposurePct: 0,
            riskPerShareInr: 0,
            maxLossInr: 0,
            potentialRewardInr: 0,
            rewardToRisk: 0,
            atrSuggestedStop: input.atr14 ? round2(input.entryPrice - 1.5 * input.atr14) : null,
            halfKellyPct: null,
            projectedPortfolioHeatPct: round2((input.existingPortfolioRiskInr / input.accountCapitalInr) * 100),
            riskGateStatus: 'REJECTED',
            riskGateMessages: ['Stop-loss price must be strictly below entry price for long position sizing.'],
        };
    }
    const targetGainPerShare = Math.max(0, input.targetPrice - input.entryPrice);
    const rewardToRisk = round2(targetGainPerShare / riskPerShare);
    const riskBudgetInr = input.accountCapitalInr * (input.riskPerTradePct / 100);
    const rawShares = Math.floor(riskBudgetInr / riskPerShare);
    // Cap single position notional at 25% of total account capital to enforce concentration guard
    const maxConcentrationShares = Math.floor((input.accountCapitalInr * 0.25) / input.entryPrice);
    const recommendedShares = Math.max(0, Math.min(rawShares, maxConcentrationShares));
    if (rawShares > maxConcentrationShares) {
        status = 'CAUTION';
        messages.push('Position capped at 25% single-stock concentration limit.');
    }
    const positionValueInr = round2(recommendedShares * input.entryPrice);
    const positionExposurePct = round2((positionValueInr / input.accountCapitalInr) * 100);
    const maxLossInr = round2(recommendedShares * riskPerShare);
    const potentialRewardInr = round2(recommendedShares * targetGainPerShare);
    const projectedHeatPct = round2(((input.existingPortfolioRiskInr + maxLossInr) / input.accountCapitalInr) * 100);
    if (projectedHeatPct > input.maxPortfolioHeatPct) {
        status = 'REJECTED';
        messages.push(`Portfolio heat (${projectedHeatPct.toFixed(2)}%) exceeds maximum allowed ${input.maxPortfolioHeatPct.toFixed(2)}%.`);
    }
    if (rewardToRisk < 1.5) {
        if (status === 'PASS')
            status = 'CAUTION';
        messages.push(`Reward-to-risk (${rewardToRisk.toFixed(2)}R) is below 1.50R institutional threshold.`);
    }
    let halfKellyPct = null;
    if (input.winRateAssumptionPct !== undefined &&
        input.winRateAssumptionPct > 0 &&
        input.winRateAssumptionPct < 100 &&
        rewardToRisk > 0) {
        const p = input.winRateAssumptionPct / 100;
        const kelly = p - (1 - p) / rewardToRisk;
        halfKellyPct = round2(Math.max(0, kelly * 0.5 * 100));
    }
    if (messages.length === 0) {
        messages.push('Position size, concentration, reward-to-risk, and portfolio heat passed all risk gates.');
    }
    return {
        recommendedShares,
        positionValueInr,
        positionExposurePct,
        riskPerShareInr: round2(riskPerShare),
        maxLossInr,
        potentialRewardInr,
        rewardToRisk,
        atrSuggestedStop: input.atr14 ? round2(Math.max(0.05, input.entryPrice - 1.5 * input.atr14)) : null,
        halfKellyPct,
        projectedPortfolioHeatPct: projectedHeatPct,
        riskGateStatus: status,
        riskGateMessages: messages,
    };
}
