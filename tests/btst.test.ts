import assert from 'node:assert/strict';
import test from 'node:test';
import { runBtstHistoricalBacktest } from '../src/quant/btstBacktester.js';
import {
  computeBtstScheduleState,
  evaluateBtstExitSignals,
  evaluateBtstSetup,
} from '../src/quant/btstEngine.js';
import {
  assessCandleCompleteness,
  computeCLP,
  computeCMF,
  computeMFI,
  computeStandardAndCprPivots,
  computeStochasticRSI,
} from '../src/quant/btstIndicators.js';
import {
  detectBtstCandlestickPatterns,
  detectBtstChartPatterns,
} from '../src/quant/btstPatterns.js';
import { calculateBtstGapStressSizing } from '../src/quant/btstRisk.js';
import type { Candle, MarketDepthSnapshot, QuoteSnapshot, VerifiedNewsItem } from '../src/shared/types.js';

function makeDailyTrendCandles(count: number, startPrice = 500, nowMs = Date.UTC(2026, 11, 16, 10, 0, 0)): Candle[] {
  const out: Candle[] = [];
  let px = startPrice;
  for (let i = 0; i < count; i++) {
    const ts = nowMs - (count - 1 - i) * 86_400_000;
    const isLast = i === count - 1;
    const open = px;
    const close = isLast ? px * 1.032 : px + 1.8 + Math.sin(i * 0.35) * 1.5;
    const high = isLast ? close * 1.002 : Math.max(open, close) + 3;
    const low = isLast ? open * 0.996 : Math.min(open, close) - 3;
    out.push({
      timestamp: ts,
      isoDate: new Date(ts).toISOString().slice(0, 10),
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      adjClose: Number(close.toFixed(2)),
      volume: isLast ? 4_500_000 : 1_400_000,
    });
    px = close;
  }
  return out;
}

function makeQuoteFromCandle(c: Candle): QuoteSnapshot {
  return {
    symbol: 'INFY.NS',
    ticker: 'INFY',
    exchange: 'NSE',
    companyName: 'Infosys Limited',
    sector: 'IT',
    industry: 'IT Services',
    isin: 'INE009A01021',
    currency: 'INR',
    price: c.close,
    previousClose: c.open,
    change: Number((c.close - c.open).toFixed(2)),
    changePct: Number((((c.close - c.open) / c.open) * 100).toFixed(2)),
    open: c.open,
    dayHigh: c.high,
    dayLow: c.low,
    volume: c.volume,
    avgVolume20d: 1_500_000,
    marketCapCr: 650_000,
    fiftyTwoWeekHigh: c.high * 1.05,
    fiftyTwoWeekLow: c.low * 0.72,
    dataTimestamp: new Date(c.timestamp).toISOString(),
    fetchedAt: new Date(c.timestamp).toISOString(),
    sourceName: 'Test Exchange Feed',
    sourceUrl: 'https://www.nseindia.com',
    corporateActionAdjusted: true,
  };
}

test('BTST core indicators (CLP zero-range safety, MFI, CMF, StochRSI, CPR pivots, candle completeness)', () => {
  assert.equal(computeCLP(100, 100, 100), null); // Zero-range candle safety
  assert.equal(computeCLP(105, 110, 100), 50);
  assert.ok((computeCLP(109, 110, 100) ?? 0) >= 85);

  const candles = makeDailyTrendCandles(80, 500);
  const mfi = computeMFI(candles, 14);
  const cmf = computeCMF(candles, 20);
  const stoch = computeStochasticRSI(candles.map((c) => c.close), 14, 14, 3, 3);
  const pivots = computeStandardAndCprPivots(candles);

  assert.ok(mfi[79] !== null && mfi[79]! >= 0 && mfi[79]! <= 100);
  assert.ok(cmf[79] !== null && cmf[79]! >= -1 && cmf[79]! <= 1);
  assert.ok(stoch.kLine[79] !== null && stoch.kLine[79]! >= 0 && stoch.kLine[79]! <= 100);
  assert.ok(pivots.standardPivots.r1 > pivots.standardPivots.p);
  assert.ok(pivots.standardPivots.s1 < pivots.standardPivots.p);
  assert.ok(pivots.cpr.widthPct >= 0);

  // Market open IST (11:00 IST = 05:30 UTC on a Wednesday)
  const wedOpenMs = Date.UTC(2026, 11, 16, 5, 30, 0);
  const liveDaily = [
    ...candles.slice(0, -1),
    { ...candles[candles.length - 1], isoDate: '2026-12-16', timestamp: wedOpenMs - 60_000 },
  ];
  const compOpen = assessCandleCompleteness(liveDaily, '1d', wedOpenMs);
  assert.equal(compOpen.completed, false);

  // Post-market IST (16:15 IST = 10:45 UTC)
  const wedPostMs = Date.UTC(2026, 11, 16, 10, 45, 0);
  const compClosed = assessCandleCompleteness(liveDaily, '1d', wedPostMs);
  assert.equal(compClosed.completed, true);
});

test('BTST pattern detectors handle flat candles without NaN and identify breakout setups', () => {
  const flat: Candle[] = Array.from({ length: 10 }, (_, i) => ({
    timestamp: Date.UTC(2026, 11, 1 + i, 10, 0, 0),
    isoDate: `2026-12-${String(i + 1).padStart(2, '0')}`,
    open: 100,
    high: 100,
    low: 100,
    close: 100,
    adjClose: 100,
    volume: 10_000,
  }));
  assert.deepEqual(detectBtstCandlestickPatterns(flat), []);
  assert.deepEqual(detectBtstChartPatterns(flat), []);

  const trend = makeDailyTrendCandles(80, 600);
  const chartPats = detectBtstChartPatterns(trend);
  const candlePats = detectBtstCandlestickPatterns(trend);
  assert.ok(chartPats.length > 0);
  assert.ok(candlePats.length > 0);
  assert.ok(chartPats.every((p) => Number.isFinite(p.breakoutPrice) && Number.isFinite(p.measuredTarget)));
});

test('BTST evaluation redistributes unavailable F&O weights to 100 and enforces hard gates', () => {
  const nowMs = Date.UTC(2026, 11, 16, 10, 0, 0); // Post close 15:30 IST
  const candles = makeDailyTrendCandles(120, 800, nowMs);
  const quote = makeQuoteFromCandle(candles[candles.length - 1]);

  const evalOk = evaluateBtstSetup({
    quote,
    dailyCandles: candles,
    niftyDailyCandles: makeDailyTrendCandles(120, 24000, nowMs),
    indiaVix: 13.5,
    niftyChangePct: 0.6,
    sectorChangePct: 1.1,
    isFnoEligible: true,
    nowMs,
  });

  const effSum = evalOk.categoryBreakdown.reduce((s, c) => s + c.effectiveWeight, 0);
  assert.ok(Math.abs(effSum - 100) <= 0.25);
  assert.equal(evalOk.fnoWeightRedistributed, true);
  assert.equal(evalOk.volumeDelivery.deliveryPct, null);
  assert.equal(evalOk.fnoMetrics.oiChangePct, null);
  assert.ok(evalOk.target1 > evalOk.entryRange.ideal && evalOk.entryRange.ideal > evalOk.stopLoss);

  // Stale data hard gate
  const staleEval = evaluateBtstSetup({
    quote,
    dailyCandles: candles,
    simulateStale: true,
    nowMs,
  });
  assert.equal(staleEval.eligible, false);
  assert.equal(staleEval.signal, 'BLOCKED');
  assert.ok(staleEval.hardGatesTriggered.some((g) => g.toLowerCase().includes('stale')));

  // Wide bid-ask spread hard gate (> 0.15%)
  const wideDepth: MarketDepthSnapshot = {
    symbol: quote.symbol,
    exchangeSegment: 'NSE',
    tradingSymbol: 'INFY-EQ',
    ltp: quote.price,
    change: quote.change,
    changePct: quote.changePct,
    volume: quote.volume,
    lowerCircuitLimit: quote.price * 0.9,
    upperCircuitLimit: quote.price * 1.1,
    totalBuyQty: 1000,
    totalSellQty: 1200,
    spreadInr: quote.price * 0.005, // 0.50% spread
    spreadBps: 50,
    bids: [{ price: quote.price * 0.997, quantity: 100, orders: 1 }],
    asks: [{ price: quote.price * 1.002, quantity: 100, orders: 1 }],
    timestamp: quote.dataTimestamp,
    sourceName: 'Angel One SmartAPI v1',
  };
  const spreadBlocked = evaluateBtstSetup({
    quote,
    dailyCandles: candles,
    marketDepth: wideDepth,
    nowMs,
  });
  assert.equal(spreadBlocked.eligible, false);
  assert.ok(spreadBlocked.hardGatesTriggered.some((g) => g.toUpperCase().includes('SPREAD')));

  // Critical news blackout gate
  const newsShock: VerifiedNewsItem[] = [
    {
      headline: 'Company faces SEBI probe and trading suspension notice',
      summary: 'Regulatory action initiated.',
      sentiment: 'Negative',
      impactHorizon: 'Immediate',
      sourceName: 'SEBI',
      url: 'https://www.sebi.gov.in',
      publishedDate: new Date(nowMs).toISOString(),
    },
  ];
  const newsBlocked = evaluateBtstSetup({
    quote,
    dailyCandles: candles,
    newsItems: newsShock,
    nowMs,
  });
  assert.equal(newsBlocked.eligible, false);
  assert.equal(newsBlocked.newsAndEvents.blackoutFlag, true);
});

test('BTST gap-stress position sizing, exit monitor dedupe keys, schedule holidays, and backtest', () => {
  const sizer = calculateBtstGapStressSizing({
    accountCapitalInr: 500_000,
    riskPerTradePct: 1.0,
    entryPrice: 1000,
    stopLossPrice: 970,
    targetPrice: 1050,
    overnightGapStressPct: 5.0,
    maxSingleStockPct: 15,
    maxBtstPortfolioPct: 40,
    existingBtstExposureInr: 50_000,
  });
  assert.ok(sizer.recommendedShares > 0);
  assert.ok(sizer.estimatedRoundTripChargesInr > sizer.estimatedDpChargeInr);
  assert.ok(sizer.stressedGapLossInr > 0);

  const overExposed = calculateBtstGapStressSizing({
    accountCapitalInr: 500_000,
    riskPerTradePct: 1.0,
    entryPrice: 1000,
    stopLossPrice: 970,
    targetPrice: 1050,
    overnightGapStressPct: 5.0,
    maxSingleStockPct: 15,
    maxBtstPortfolioPct: 40,
    existingBtstExposureInr: 220_000,
  });
  assert.equal(overExposed.gateStatus, 'REJECTED');

  const exits = evaluateBtstExitSignals(
    [
      {
        symbol: 'INFY.NS',
        ticker: 'INFY',
        entryPrice: 1000,
        target1: 1020,
        target2: 1045,
        stopLoss: 980,
        cmp: 1050,
        vwap: 1030,
      },
      {
        symbol: 'TCS.NS',
        ticker: 'TCS',
        entryPrice: 3000,
        target1: 3060,
        target2: 3120,
        stopLoss: 2940,
        cmp: 2930,
        vwap: 2980,
      },
    ],
    Date.UTC(2026, 11, 16, 4, 30, 0),
  );
  assert.equal(exits[0].action, 'BOOK_PROFIT_GAP_UP');
  assert.equal(exits[1].action, 'EXIT_STOP_LOSS');
  assert.ok(exits[0].dedupeKey.includes('INFY.NS:BOOK_PROFIT_GAP_UP'));

  // Republic Day 2026-01-26 holiday check
  const holidayState = computeBtstScheduleState(Date.UTC(2026, 0, 26, 5, 30, 0));
  assert.equal(holidayState.isHoliday, true);
  assert.equal(holidayState.marketStatus, 'CLOSED_HOLIDAY');

  // Historical BTST Backtest
  const hist = makeDailyTrendCandles(180, 700);
  const bt = runBtstHistoricalBacktest(hist, {
    symbol: 'INFY.NS',
    range: '2y',
    initialCapital: 500_000,
    minClpPct: 70,
    minRvol: 1.0,
    stopLossPct: 2.0,
    targetPct: 3.5,
    maxGapFilterPct: 5.0,
    slippageBps: 10,
  });
  assert.ok(bt.totalTrades >= 0);
  assert.equal(bt.gapBuckets.length, 5);
  assert.ok(bt.biasWarnings.length >= 2);
});
