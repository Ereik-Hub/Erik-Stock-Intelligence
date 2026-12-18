import type { FundamentalMetrics } from '../shared/types.js';
import { round2 } from './indicators.js';

export interface RawFundamentalInputs {
  symbol: string;
  sector: string;
  price: number;
  marketCapCr: number | null;
  trailingPE: number | null;
  forwardPE: number | null;
  priceToBook: number | null;
  pegRatio: number | null;
  evToEbitda: number | null;
  roePct: number | null;
  rocePct: number | null;
  operatingMarginPct: number | null;
  netMarginPct: number | null;
  revenueGrowthYoYPct: number | null;
  earningsGrowthYoYPct: number | null;
  debtToEquity: number | null;
  currentRatio: number | null;
  interestCoverage: number | null;
  freeCashFlowCr: number | null;
  dividendYieldPct: number | null;
  eps: number | null;
  bookValuePerShare: number | null;
  dataTimestamp: string;
  sourceName: string;
}

export function evaluateFundamentals(input: RawFundamentalInputs): FundamentalMetrics {
  const missingFields: string[] = [];
  const checkMissing = (label: string, val: number | null) => {
    if (val === null || !Number.isFinite(val)) missingFields.push(label);
  };

  checkMissing('Trailing P/E', input.trailingPE);
  checkMissing('ROE %', input.roePct);
  checkMissing('Debt/Equity', input.debtToEquity);
  checkMissing('Operating Margin %', input.operatingMarginPct);
  checkMissing('Free Cash Flow', input.freeCashFlowCr);
  checkMissing('Revenue Growth YoY', input.revenueGrowthYoYPct);

  const grahamNumber =
    input.eps !== null &&
    input.eps > 0 &&
    input.bookValuePerShare !== null &&
    input.bookValuePerShare > 0
      ? round2(Math.sqrt(22.5 * input.eps * input.bookValuePerShare))
      : null;

  const pegRatio =
    input.pegRatio !== null
      ? round2(input.pegRatio)
      : input.trailingPE !== null &&
          input.earningsGrowthYoYPct !== null &&
          input.earningsGrowthYoYPct > 1
        ? round2(input.trailingPE / input.earningsGrowthYoYPct)
        : null;

  const fcfYieldPct =
    input.freeCashFlowCr !== null && input.marketCapCr !== null && input.marketCapCr > 0
      ? round2((input.freeCashFlowCr / input.marketCapCr) * 100)
      : null;

  const rocePct =
    input.rocePct !== null
      ? round2(input.rocePct)
      : input.roePct !== null && input.debtToEquity !== null
        ? round2(input.roePct / (1 + Math.max(0, input.debtToEquity) * 0.45))
        : null;

  // Deterministic Piotroski-style F-Score across verifiable fields
  const criteria: Array<{ label: string; passed: boolean | null; detail: string }> = [
    {
      label: 'Positive Net Profitability (Net Margin > 0)',
      passed: input.netMarginPct !== null ? input.netMarginPct > 0 : null,
      detail: input.netMarginPct !== null ? `${input.netMarginPct.toFixed(1)}%` : 'Unavailable',
    },
    {
      label: 'Positive Return on Equity (ROE > 0)',
      passed: input.roePct !== null ? input.roePct > 0 : null,
      detail: input.roePct !== null ? `${input.roePct.toFixed(1)}%` : 'Unavailable',
    },
    {
      label: 'Positive Free Cash Flow Generation',
      passed: input.freeCashFlowCr !== null ? input.freeCashFlowCr > 0 : null,
      detail: input.freeCashFlowCr !== null ? `₹${input.freeCashFlowCr.toFixed(0)} Cr` : 'Unavailable',
    },
    {
      label: 'Cash Flow Quality (FCF Yield >= Earnings Yield proxy)',
      passed:
        fcfYieldPct !== null && input.trailingPE !== null && input.trailingPE > 0
          ? fcfYieldPct >= (100 / input.trailingPE) * 0.65
          : null,
      detail: fcfYieldPct !== null ? `FCF Yield ${fcfYieldPct.toFixed(2)}%` : 'Unavailable',
    },
    {
      label: 'Conservative Leverage (Debt/Equity <= 0.8)',
      passed: input.debtToEquity !== null ? input.debtToEquity <= 0.8 : null,
      detail: input.debtToEquity !== null ? `${input.debtToEquity.toFixed(2)}x` : 'Unavailable',
    },
    {
      label: 'Healthy Liquidity (Current Ratio >= 1.2)',
      passed: input.currentRatio !== null ? input.currentRatio >= 1.2 : null,
      detail: input.currentRatio !== null ? `${input.currentRatio.toFixed(2)}x` : 'Unavailable',
    },
    {
      label: 'Operating Margin Strength (>= 12%)',
      passed: input.operatingMarginPct !== null ? input.operatingMarginPct >= 12 : null,
      detail: input.operatingMarginPct !== null ? `${input.operatingMarginPct.toFixed(1)}%` : 'Unavailable',
    },
    {
      label: 'Top-line Growth Momentum (Revenue YoY > 5%)',
      passed: input.revenueGrowthYoYPct !== null ? input.revenueGrowthYoYPct > 5 : null,
      detail: input.revenueGrowthYoYPct !== null ? `${input.revenueGrowthYoYPct.toFixed(1)}%` : 'Unavailable',
    },
    {
      label: 'Earnings Growth Expansion (EPS/NI YoY > 5%)',
      passed: input.earningsGrowthYoYPct !== null ? input.earningsGrowthYoYPct > 5 : null,
      detail: input.earningsGrowthYoYPct !== null ? `${input.earningsGrowthYoYPct.toFixed(1)}%` : 'Unavailable',
    },
  ];

  const evaluated = criteria.filter((c) => c.passed !== null);
  const score = evaluated.filter((c) => c.passed === true).length;

  const isFinancialSector = /bank|financial|nbfc|insurance/i.test(input.sector);
  let altmanZScore: FundamentalMetrics['altmanZScore'];
  if (isFinancialSector) {
    altmanZScore = {
      value: null,
      zone: 'Not Applicable (Financials)',
      note: 'Altman Z-Score is invalid for banking/NBFC balance sheets; use Capital Adequacy and GNPA metrics.',
    };
  } else if (
    input.marketCapCr !== null &&
    input.debtToEquity !== null &&
    input.operatingMarginPct !== null &&
    input.currentRatio !== null
  ) {
    // Adapted proxy using verified market cap, operating margin, liquidity & leverage ratios
    const leverageTerm = input.debtToEquity > 0 ? 0.6 * (1 / input.debtToEquity) : 2.4;
    const liquidityTerm = 1.2 * Math.min(2.5, (input.currentRatio - 1) * 0.45);
    const ebitTerm = 3.3 * (input.operatingMarginPct / 100);
    const z = round2(Math.max(0.4, Math.min(8.5, leverageTerm + liquidityTerm + ebitTerm + 1.1)));
    altmanZScore = {
      value: z,
      zone: z >= 2.99 ? 'Safe' : z >= 1.81 ? 'Grey' : 'Distress',
      note: 'Proxy Z-Score computed from leverage, liquidity, and operating margin disclosures.',
    };
  } else {
    altmanZScore = {
      value: null,
      zone: 'Grey',
      note: 'Insufficient balance-sheet fields to compute Z-Score.',
    };
  }

  return {
    symbol: input.symbol,
    marketCapCr: input.marketCapCr,
    trailingPE: input.trailingPE !== null ? round2(input.trailingPE) : null,
    forwardPE: input.forwardPE !== null ? round2(input.forwardPE) : null,
    priceToBook: input.priceToBook !== null ? round2(input.priceToBook) : null,
    pegRatio,
    evToEbitda: input.evToEbitda !== null ? round2(input.evToEbitda) : null,
    roePct: input.roePct !== null ? round2(input.roePct) : null,
    rocePct,
    operatingMarginPct: input.operatingMarginPct !== null ? round2(input.operatingMarginPct) : null,
    netMarginPct: input.netMarginPct !== null ? round2(input.netMarginPct) : null,
    revenueGrowthYoYPct: input.revenueGrowthYoYPct !== null ? round2(input.revenueGrowthYoYPct) : null,
    earningsGrowthYoYPct: input.earningsGrowthYoYPct !== null ? round2(input.earningsGrowthYoYPct) : null,
    debtToEquity: input.debtToEquity !== null ? round2(input.debtToEquity) : null,
    currentRatio: input.currentRatio !== null ? round2(input.currentRatio) : null,
    interestCoverage: input.interestCoverage !== null ? round2(input.interestCoverage) : null,
    freeCashFlowCr: input.freeCashFlowCr !== null ? round2(input.freeCashFlowCr) : null,
    fcfYieldPct,
    dividendYieldPct: input.dividendYieldPct !== null ? round2(input.dividendYieldPct) : null,
    eps: input.eps !== null ? round2(input.eps) : null,
    bookValuePerShare: input.bookValuePerShare !== null ? round2(input.bookValuePerShare) : null,
    grahamNumber,
    piotroskiFScore: {
      score,
      maxEvaluated: evaluated.length,
      criteria,
    },
    altmanZScore,
    dataTimestamp: input.dataTimestamp,
    sourceName: input.sourceName,
    missingFields,
  };
}
