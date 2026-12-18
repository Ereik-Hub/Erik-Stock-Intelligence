import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateFundamentals } from '../src/quant/fundamentals.ts';
import {
  classifySwingMarketRegime,
  computeSwingScheduleState,
  evaluateSwingFundamentals,
  evaluateSwingSetup,
} from '../src/quant/swingEngine.ts';
import {
  aggregateCandlesToMonthly,
  aggregateCandlesToSession4h,
  buildSwingMultiTimeframeAnalysis,
  buildSwingTechnicalProfile,
} from '../src/quant/swingIndicators.ts';
import {
  detectSwingCandlestickPatterns,
  detectSwingChartPatterns,
  evaluateAllSwingStrategies,
} from '../src/quant/swingPatternsAndStrategies.ts';
import {
  calculateSwingPositionRisk,
  evaluateSwingExitSignals,
  runSwingHistoricalBacktest,
} from '../src/quant/swingRiskAndBacktest.ts';
import {
  DEFAULT_SWING_SCREENER_CONFIG,
  DEFAULT_SWING_WEIGHTS,
  type SwingPositionInput,
} from '../src/shared/swingTypes.ts';
import type { Candle, QuoteSnapshot } from '../src/shared/types.ts';

function makeDailyTrendCandles(count = 260, startPrice = 400, drift = 1.15, breakoutTail = true): Candle[] {
  const out: Candle[] = [];
  let px = startPrice;
  const endMs = Date.UTC(2026, 11, 16, 10, 0, 0);
  for (let i = 0; i < count; i++) {
    const ts = endMs - (count - 1 - i) * 86_400_000;
    const isBreakoutTail = breakoutTail && i >= count - 4;
    const isConsolidation = breakoutTail && i >= count - 20 && i < count - 4;
    const step = isBreakoutTail ? 4.5 : isConsolidation ? (i % 2 === 0 ? 0.6 : -0.5) : drift + Math.sin(i * 0.25) * 2.5;
    const open = px;
    const close = Math.max(60, px + step);
    const high = Math.max(open, close) + (isConsolidation ? 1.5 : 3.2);
    const low = Math.min(open, close) - (isConsolidation ? 1.4 : 2.8);
    out.push({
      timestamp: ts,
      isoDate: new Date(ts).toISOString().slice(0, 10),
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      adjClose: Number(close.toFixed(2)),
      volume: isBreakoutTail ? 4_200_000 : 1_400_000,
    });
    px = close;
  }
  return out;
}

function makeQuote(symbol: string, sector: string, price: number, nowMs: number): QuoteSnapshot {
  return {
    symbol,
    ticker: symbol.replace(/\.(NS|BO)$/i, ''),
    exchange: 'NSE',
    companyName: `${symbol} Ltd`,
    sector,
    industry: sector,
    isin: 'INE000A01000',
    currency: 'INR',
    price,
    previousClose: Number((price * 0.98).toFixed(2)),
    change: Number((price * 0.02).toFixed(2)),
    changePct: 2.04,
    open: Number((price * 0.985).toFixed(2)),
    dayHigh: Number((price * 1.005).toFixed(2)),
    dayLow: Number((price * 0.98).toFixed(2)),
    volume: 4_200_000,
    avgVolume20d: 1_500_000,
    marketCapCr: 45_000,
    fiftyTwoWeekHigh: price,
    fiftyTwoWeekLow: Number((price * 0.65).toFixed(2)),
    dataTimestamp: new Date(nowMs - 10 * 60_000).toISOString(),
    fetchedAt: new Date(nowMs).toISOString(),
    sourceName: 'NSE / Yahoo Live Feed',
    sourceUrl: 'https://www.nseindia.com',
    corporateActionAdjusted: true,
  };
}

test('Monthly & strict session-aligned 4-hour aggregation excludes off-market timestamps', () => {
  // 2026-12-16 09:30 IST = 04:00 UTC (AM block), 14:00 IST = 08:30 UTC (PM block), 20:00 IST = 14:30 UTC (off-market, must skip)
  const hourly: Candle[] = [
    {
      timestamp: Date.UTC(2026, 11, 16, 4, 0, 0),
      isoDate: '2026-12-16T04:00:00',
      open: 100,
      high: 104,
      low: 99,
      close: 103,
      adjClose: 103,
      volume: 1000,
    },
    {
      timestamp: Date.UTC(2026, 11, 16, 5, 0, 0),
      isoDate: '2026-12-16T05:00:00',
      open: 103,
      high: 106,
      low: 102,
      close: 105,
      adjClose: 105,
      volume: 1500,
    },
    {
      timestamp: Date.UTC(2026, 11, 16, 8, 30, 0),
      isoDate: '2026-12-16T08:30:00',
      open: 105,
      high: 109,
      low: 104,
      close: 108,
      adjClose: 108,
      volume: 2000,
    },
    {
      timestamp: Date.UTC(2026, 11, 16, 14, 30, 0), // 20:00 IST -> off-market
      isoDate: '2026-12-16T14:30:00',
      open: 108,
      high: 199,
      low: 50,
      close: 120,
      adjClose: 120,
      volume: 99999,
    },
  ];

  const blocks4h = aggregateCandlesToSession4h(hourly);
  assert.equal(blocks4h.length, 2);
  assert.equal(blocks4h[0].volume, 2500);
  assert.equal(blocks4h[1].close, 108);

  const daily = makeDailyTrendCandles(120, 500, 1.0, false);
  const monthly = aggregateCandlesToMonthly(daily);
  assert.ok(monthly.length >= 3 && monthly.length <= 6);
});

test('Swing Technical Profile & Multi-Timeframe handles 7 timeframes safely', () => {
  const daily = makeDailyTrendCandles(260, 420, 1.1, true);
  const nifty = makeDailyTrendCandles(260, 22_000, 8, false);
  const monthly = aggregateCandlesToMonthly(daily);
  const price = daily[daily.length - 1].close;

  const tech = buildSwingTechnicalProfile({
    dailyCandles: daily,
    weeklyCandles: [],
    monthlyCandles: monthly,
    niftyDailyCandles: nifty,
    sectorDailyCandles: nifty,
    currentPrice: price,
    config: DEFAULT_SWING_SCREENER_CONFIG,
  });

  assert.ok(tech.ema.ema20 !== null && tech.ema.ema50 !== null && tech.ema.ema200 !== null);
  assert.ok(tech.donchian20.upper !== null && tech.donchian55.upper !== null);
  assert.ok(tech.ichimoku.tenkan !== null && tech.ichimoku.kijun !== null);
  assert.ok(tech.anchoredVwap.value !== null && tech.anchoredVwap.value! > 0);
  assert.equal(tech.volumeProfile.sourceKind, 'CANDLE_APPROXIMATED');
  assert.equal(tech.fibonacci.retracements.length, 5);
  assert.ok(Number.isFinite(tech.monthlyPivots.r1) && Number.isFinite(tech.weeklyPivots.s1));

  const mtf = buildSwingMultiTimeframeAnalysis(
    {
      '1mo': monthly,
      '1d': daily,
    },
    daily[daily.length - 1].timestamp + 3600_000,
  );
  assert.equal(mtf.length, 7);
  assert.equal(mtf.find((m) => m.timeframe === '15m')?.stance, 'UNAVAILABLE');
});

test('Zero-range candles never trigger NaN or divide-by-zero in chart/candlestick detectors', () => {
  const flatCandles: Candle[] = Array.from({ length: 60 }, (_, i) => {
    const ts = Date.UTC(2026, 9, 1) + i * 86_400_000;
    return {
      timestamp: ts,
      isoDate: new Date(ts).toISOString().slice(0, 10),
      open: 250,
      high: 250,
      low: 250,
      close: 250,
      adjClose: 250,
      volume: 100_000,
    };
  });
  const tech = buildSwingTechnicalProfile({
    dailyCandles: flatCandles,
    currentPrice: 250,
    config: DEFAULT_SWING_SCREENER_CONFIG,
  });
  const patterns = detectSwingChartPatterns(flatCandles, tech);
  const candles = detectSwingCandlestickPatterns(flatCandles, tech);
  assert.ok(Array.isArray(patterns));
  assert.ok(Array.isArray(candles));
  for (const c of candles) {
    assert.ok(Number.isFinite(c.bodyPct));
  }
});

test('Sector-aware Fundamentals treat Banking separately from Industrial & handle missing metrics cleanly', () => {
  const nowIso = new Date().toISOString();
  const baseMetrics = evaluateFundamentals({
    symbol: 'HDFCBANK.NS',
    sector: 'Banking & Financial Services',
    price: 1700,
    marketCapCr: 1_200_000,
    trailingPE: 18.5,
    forwardPE: 16.5,
    priceToBook: 2.6,
    pegRatio: 1.2,
    evToEbitda: null,
    roePct: 16.5,
    rocePct: null,
    operatingMarginPct: null,
    netMarginPct: 21,
    revenueGrowthYoYPct: 14,
    earningsGrowthYoYPct: 15,
    debtToEquity: 6.2, // Normal leverage for banks
    currentRatio: null,
    interestCoverage: null,
    freeCashFlowCr: null,
    dividendYieldPct: 1.2,
    eps: 92,
    bookValuePerShare: 650,
    dataTimestamp: nowIso,
    sourceName: 'Test Feed',
  });

  const bankEval = evaluateSwingFundamentals({
    metrics: baseMetrics,
    sector: 'Financial Services',
    industry: 'Private Sector Bank',
  });
  assert.equal(bankEval.sectorClassification, 'FINANCIALS');
  assert.ok(!bankEval.failedChecks.some((c) => c.label.includes('Debt / Equity')));

  const industrialEval = evaluateSwingFundamentals({
    metrics: baseMetrics,
    sector: 'Capital Goods & Industrials',
    industry: 'Industrial Machinery',
  });
  assert.equal(industrialEval.sectorClassification, 'INDUSTRIAL_CORPORATE');
  assert.ok(industrialEval.failedChecks.some((c) => c.label.includes('Debt-to-Equity')));
});

test('10-Class Market Regime & Full Swing Setup Evaluation enforce non-calibrated scores, weight redistribution & stale blocks', () => {
  const daily = makeDailyTrendCandles(260, 420, 1.15, true);
  const nifty = makeDailyTrendCandles(260, 22_000, 14, false);
  const lastMs = daily[daily.length - 1].timestamp + 1800_000;
  const price = daily[daily.length - 1].close;
  const quote = makeQuote('TESTSWING.NS', 'Information Technology', price, lastMs);

  const highVixRegime = classifySwingMarketRegime({
    niftyCandles: nifty,
    indiaVix: 24.5,
    nifty500ChangePct: -1.2,
    sectorRotation: [],
  });
  assert.equal(highVixRegime.regime, 'HIGH_VOLATILITY');

  const bullRegime = classifySwingMarketRegime({
    niftyCandles: nifty,
    indiaVix: 13.2,
    nifty500ChangePct: 0.8,
    sectorRotation: [
      {
        sector: 'IT',
        indexSymbol: '^CNXIT',
        change5D: 2.1,
        change10D: 3.4,
        change20D: 5.5,
        change60D: 9.2,
        rsVsNifty: 3.1,
        quadrant: 'Leading',
      },
    ],
  });

  const sparseFundamentals = evaluateFundamentals({
    symbol: quote.symbol,
    sector: quote.sector,
    price: quote.price,
    marketCapCr: 45_000,
    trailingPE: null,
    forwardPE: null,
    priceToBook: null,
    pegRatio: null,
    evToEbitda: null,
    roePct: null,
    rocePct: null,
    operatingMarginPct: null,
    netMarginPct: null,
    revenueGrowthYoYPct: null,
    earningsGrowthYoYPct: null,
    debtToEquity: null,
    currentRatio: null,
    interestCoverage: null,
    freeCashFlowCr: null,
    dividendYieldPct: null,
    eps: null,
    bookValuePerShare: null,
    dataTimestamp: quote.dataTimestamp,
    sourceName: 'Test',
  });

  const setup = evaluateSwingSetup({
    quote,
    dailyCandles: daily,
    niftyDailyCandles: nifty,
    fundamentals: sparseFundamentals,
    regimeSummary: bullRegime,
    config: DEFAULT_SWING_SCREENER_CONFIG,
    weights: DEFAULT_SWING_WEIGHTS,
    nowMs: lastMs,
  });

  assert.equal(setup.isCalibratedProbability, false);
  assert.equal(setup.direction, 'DELIVERY_LONG');
  assert.equal(setup.strategies.length, 14);
  assert.equal(setup.scoreWeightRedistributed, true);
  assert.ok(setup.unavailableCategories.length >= 1);
  assert.ok(setup.stopLoss < setup.entryRange.ideal);
  assert.ok(setup.target1 < setup.target2 && setup.target2 < setup.target3);

  // Stale feed must be BLOCKED immediately
  const staleSetup = evaluateSwingSetup({
    quote,
    dailyCandles: daily,
    niftyDailyCandles: nifty,
    fundamentals: sparseFundamentals,
    regimeSummary: bullRegime,
    nowMs: lastMs,
    simulateStale: true,
  });
  assert.equal(staleSetup.eligible, false);
  assert.equal(staleSetup.status, 'BLOCKED');

  // Schedule state handles holidays properly
  const holidaySchedule = computeSwingScheduleState(Date.UTC(2026, 0, 26, 6, 0, 0));
  assert.equal(holidaySchedule.isHoliday, true);
  assert.equal(holidaySchedule.marketStatus, 'CLOSED_HOLIDAY');
});

test('Gap-Stress Risk Sizer & Max Drawdown Guard enforce capital caps & 10-Method Exit Monitor alerts', () => {
  const passRisk = calculateSwingPositionRisk({
    accountCapitalInr: 500_000,
    availableCashInr: 500_000,
    riskPerTradePct: 1.0,
    entryPrice: 1000,
    stopLossPrice: 950,
    targetPrice: 1120,
    overnightGapStressPct: 3.5,
    slippagePct: 0.1,
    maxSingleStockPct: 15,
    maxSectorExposurePct: 30,
    maxPortfolioHeatPct: 6,
    maxDrawdownGuardPct: 12,
    currentDrawdownPct: 2,
    existingSectorExposureInr: 0,
    existingPortfolioRiskInr: 0,
    correlatedHoldingsCount: 0,
    sector: 'IT',
  });
  assert.ok(passRisk.recommendedShares > 0);
  assert.ok(passRisk.positionAllocationPct <= 15);
  assert.equal(passRisk.estimatedDpChargeInr, 15.93);
  assert.equal(passRisk.riskGateStatus, 'PASS');

  const ddHalted = calculateSwingPositionRisk({
    accountCapitalInr: 500_000,
    availableCashInr: 500_000,
    riskPerTradePct: 1.0,
    entryPrice: 1000,
    stopLossPrice: 950,
    targetPrice: 1120,
    overnightGapStressPct: 3.5,
    slippagePct: 0.1,
    maxSingleStockPct: 15,
    maxSectorExposurePct: 30,
    maxPortfolioHeatPct: 6,
    maxDrawdownGuardPct: 12,
    currentDrawdownPct: 13.5,
    existingSectorExposureInr: 0,
    existingPortfolioRiskInr: 0,
    correlatedHoldingsCount: 0,
  });
  assert.equal(ddHalted.recommendedShares, 0);
  assert.equal(ddHalted.riskGateStatus, 'REJECTED');

  const pos: SwingPositionInput = {
    id: 'pos-1',
    symbol: 'INFY.NS',
    ticker: 'INFY',
    sector: 'IT',
    strategyId: 'BREAKOUT_TRADING',
    quantity: 40,
    entryPrice: 1500,
    cmp: 1620,
    stopLoss: 1440,
    target1: 1600,
    target2: 1680,
    target3: 1760,
    trailingMethod: 'EMA20_TRAIL',
    trailingStopLevel: 1460,
    atr14: 28,
    ema20: 1560,
    ema50: 1510,
    supertrendLevel: 1545,
    supertrendDir: 'BULLISH',
    recentSwingLow: 1530,
    holdingDaysElapsed: 6,
    maxHoldingDays: 20,
  };
  const alerts = evaluateSwingExitSignals([pos]);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].action, 'TARGET_1_PARTIAL_BOOK');
  assert.ok(alerts[0].recommendedTrailingStop >= pos.trailingStopLevel);
  assert.ok(alerts[0].neverConvertRule.toLowerCase().includes('never convert'));
});

test('Event-driven Walk-Forward Swing Backtester executes T+1 entry without look-ahead bias', () => {
  const daily = makeDailyTrendCandles(380, 300, 0.85, true);
  const nifty = makeDailyTrendCandles(380, 20_000, 10, false);

  const bt = runSwingHistoricalBacktest(
    daily,
    {
      symbol: 'TESTSWING.NS',
      strategy: 'COMBINED_SCORE',
      range: '2y',
      initialCapital: 500_000,
      riskPerTradePct: 1.0,
      slippageBps: 10,
      stopLossAtrMult: 1.65,
      targetRMultiple: 2.5,
      maxHoldingDays: 20,
      trailingMethod: 'EMA20_TRAIL',
      inSamplePct: 70,
    },
    nifty,
  );

  assert.ok(bt.equityCurve.length > 50);
  assert.ok(bt.biasWarnings.length >= 3);
  assert.ok(Number.isFinite(bt.sharpeRatio));
  assert.ok(Number.isFinite(bt.ulcerIndex));
  assert.ok(bt.finalCapitalInr > 0);
  if (bt.totalTrades > 0) {
    assert.ok(bt.totalCostsPaidInr > 0);
    assert.ok(bt.trades[0].entryDate < bt.trades[0].exitDate);
  }
});
