import type { BtstGapStressInput, BtstGapStressResult } from '../shared/btstTypes.ts';
import { round2 } from './indicators.ts';

/**
 * BTST Overnight Gap Stress Position Sizing Calculator (Spec §15).
 * Models adverse overnight gap risk, concentration caps, Indian delivery statutory charges + DP fee,
 * and settlement advisories (T+1 / short-delivery / auction risk).
 */
export function calculateBtstGapStressSizing(input: BtstGapStressInput): BtstGapStressResult {
  const capital = Math.max(10_000, input.accountCapitalInr);
  const riskPct = Math.min(5, Math.max(0.25, input.riskPerTradePct));
  const entry = Math.max(1, input.entryPrice);
  const stop = Math.max(0.05, Math.min(entry - 0.05, input.stopLossPrice));
  const target = Math.max(entry + 0.05, input.targetPrice);
  const gapStressPct = Math.min(20, Math.max(1, input.overnightGapStressPct));
  const maxSinglePct = Math.min(35, Math.max(5, input.maxSingleStockPct));
  const maxBtstPct = Math.min(80, Math.max(10, input.maxBtstPortfolioPct));
  const existingExp = Math.max(0, input.existingBtstExposureInr);

  const riskBudgetInr = capital * (riskPct / 100);
  const riskPerShare = Math.max(0.05, entry - stop);
  const stressedRiskPerShare = Math.max(riskPerShare, entry * (gapStressPct / 100));

  // Size conservatively using the tighter of normal SL budget or 1.5x gap-stress budget & single-stock cap
  const sharesByRisk = Math.floor(riskBudgetInr / riskPerShare);
  const sharesByGap = Math.floor((riskBudgetInr * 1.5) / stressedRiskPerShare);
  const maxStockNotional = capital * (maxSinglePct / 100);
  const sharesByCap = Math.floor(maxStockNotional / entry);

  const recommendedShares = Math.max(0, Math.min(sharesByRisk, sharesByGap, sharesByCap));
  const positionValueInr = round2(recommendedShares * entry);
  const positionAllocationPct = round2((positionValueInr / capital) * 100);

  const normalStopLossInr = round2(recommendedShares * riskPerShare);
  const stressedGapLossInr = round2(recommendedShares * stressedRiskPerShare);
  const stressedGapPctOfCapital = round2((stressedGapLossInr / capital) * 100);
  const totalProjectedBtstExposurePct = round2(((existingExp + positionValueInr) / capital) * 100);

  // Indian Equity Delivery Statutory Charges + DP fee (~₹15.93 on sell)
  const turnover = positionValueInr * 2;
  const stt = turnover * 0.001; // 0.1% each side delivery
  const exchangeTxn = turnover * 0.0000325;
  const stampDuty = positionValueInr * 0.00015;
  const sebi = turnover * 0.000001;
  const gst = exchangeTxn * 0.18;
  const estimatedDpChargeInr = recommendedShares > 0 ? 15.93 : 0;
  const estimatedRoundTripChargesInr = round2(stt + exchangeTxn + stampDuty + sebi + gst + estimatedDpChargeInr);

  const grossTargetPnl = recommendedShares * (target - entry);
  const netTargetPnlInr = round2(grossTargetPnl - estimatedRoundTripChargesInr);

  const advisories: string[] = [
    'Settlement Advisory: NSE/BSE follows T+1 settlement. BTST sells prior to demat credit carry rare short-delivery / auction risk if the counterparty defaults.',
    `Concentration Guard: Capped at ${maxSinglePct}% single stock & ${maxBtstPct}% total BTST overnight exposure.`,
  ];

  let gateStatus: BtstGapStressResult['gateStatus'] = 'PASS';
  if (recommendedShares <= 0) {
    gateStatus = 'REJECTED';
    advisories.unshift('Insufficient capital or stop-loss too wide for at least 1 share under configured risk rules.');
  } else if (totalProjectedBtstExposurePct > maxBtstPct) {
    gateStatus = 'REJECTED';
    advisories.unshift(
      `Projected total BTST exposure ${totalProjectedBtstExposurePct}% exceeds maximum ${maxBtstPct}% portfolio limit.`,
    );
  } else if (stressedGapPctOfCapital > riskPct * 2) {
    gateStatus = 'CAUTION';
    advisories.unshift(
      `A -${gapStressPct}% adverse overnight gap would create a ₹${stressedGapLossInr.toLocaleString('en-IN')} drawdown (${stressedGapPctOfCapital}% of capital).`,
    );
  }

  return {
    recommendedShares,
    positionValueInr,
    positionAllocationPct,
    normalStopLossInr,
    stressedGapLossInr,
    stressedGapPctOfCapital,
    totalProjectedBtstExposurePct,
    estimatedRoundTripChargesInr,
    estimatedDpChargeInr,
    netTargetPnlInr,
    advisories,
    gateStatus,
  };
}
