import assert from 'node:assert/strict';
import test from 'node:test';
import { runIntradayBacktest } from '../src/quant/intradayBacktester.js';
import {
  computeTrailingStopLevel,
  evaluateIntradaySetup,
} from '../src/quant/intradayEngine.js';
import {
  aggregateCandlesTo3m,
  buildIntradayMultiTimeframe,
  classifyIntradayMarketRegime,
  computeAnchoredVWAP,
  computeCandleVolumeProfile,
  computeFibonacciLevels,
  computeIntradayOrderFlow,
  computeIntradayTechnicalProfile,
  computeROC,
} from '../src/quant/intradayIndicators.js';
import {
  calculateIntradayCapitalRisk,
  evaluateIntradayExitSignals,
} from '../src/quant/intradayRisk.js';
import {
  detectIntradayPatterns,
  evaluateIntradayStrategies,
} from '../src/quant/intradayStrategies.js';
import { DEFAULT_INTRADAY_SCREENER_CONFIG, DEFAULT_INTRADAY_WEIGHTS } from '../src/shared/intradayTypes.js';
import type { Candle, MarketDepthSnapshot } from '../src/shared/types.js';

function makeIntraday5mSession(bars = 40, startPrice = 1000, bullishBreakout = true): Candle[] {
  // 09:15 IST = 03:45 UTC on 2026-12-16
  const startUtc = Date.UTC(2026, 11, 16, 3, 45, 0);
  const out: Candle[] = [];
  let px = startPrice;
  for (let i = 0; i < bars; i++) {
    const ts = startUtc + i * 5 * 60_000;
    const isOrb = i < 3;
    const delta = isOrb
      ? (i % 2 === 0 ? 1.0 : -0.8)
      : bullishBreakout
        ? 1.15
        : -1.15;
    const open = px;
    const close = Math.max(50, px + delta);
    const high = Math.max(open, close) + 0.8;
    const low = Math.min(open, close) - 0.8;
    out.push({
      timestamp: ts,
      isoDate: new Date(ts).toISOString(),
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      adjClose: Number(close.toFixed(2)),
      volume: isOrb ? 80_000 : i >= bars - 3 ? 260_000 : 120_000,
    });
    px = close;
  }
  return out;
}

function makeDailyHistory(count = 100, startPrice = 950): Candle[] {
  const out: Candle[] = [];
  let px = startPrice;
  const base = Date.UTC(2026, 11, 16, 10, 0, 0);
  for (let i = 0; i < count; i++) {
    const ts = base - (count - 1 - i) * 86_400_000;
    const open = px;
    const close = px + 0.9 + Math.sin(i * 0.2) * 2;
    out.push({
      timestamp: ts,
      isoDate: new Date(ts).toISOString().slice(0, 10),
      open: Number(open.toFixed(2)),
      high: Number((Math.max(open, close) + 4).toFixed(2)),
      low: Number((Math.min(open, close) - 4).toFixed(2)),
      close: Number(close.toFixed(2)),
      adjClose: Number(close.toFixed(2)),
      volume: 1_500_000,
    });
    px = close;
  }
  return out;
}

test('Intraday indicators (ROC, Anchored VWAP, 1m->3m aggregation, Fib, Volume Profile, Order Book Imbalance)', () => {
  const roc = computeROC([100, 102, 105, 110], 2);
  assert.equal(roc[2], 5);
  assert.ok(roc[3] !== null && roc[3]! > 7);

  const session5m = makeIntraday5mSession(30, 1000, true);
  const avwap = computeAnchoredVWAP(session5m, 0);
  assert.ok(avwap[29] !== null && avwap[29]! > 1000);

  // 6x 1m bars -> 2x 3m bars
  const base1m = Date.UTC(2026, 11, 16, 3, 45, 0);
  const oneMin: Candle[] = Array.from({ length: 6 }, (_, i) => ({
    timestamp: base1m + i * 60_000,
    isoDate: new Date(base1m + i * 60_000).toISOString(),
    open: 100 + i,
    high: 102 + i,
    low: 99 + i,
    close: 101 + i,
    adjClose: 101 + i,
    volume: 1000,
  }));
  const agg3m = aggregateCandlesTo3m(oneMin);
  assert.equal(agg3m.length, 2);
  assert.equal(agg3m[0].volume, 3000);
  assert.ok(agg3m[0].isoDate.length > 10);

  const fib = computeFibonacciLevels(session5m, 30);
  assert.ok(fib !== null && fib.ret382 > fib.ret618 && fib.ext1618Bull > fib.swingHigh);

  const vp = computeCandleVolumeProfile(session5m);
  assert.equal(vp.sourceKind, 'CANDLE_APPROXIMATED');
  assert.ok(vp.val !== null && vp.poc !== null && vp.vah !== null && vp.val <= vp.poc && vp.poc <= vp.vah);

  const depth: MarketDepthSnapshot = {
    symbol: 'RELIANCE.NS',
    exchangeSegment: 'NSE',
    tradingSymbol: 'RELIANCE-EQ',
    ltp: 1300,
    change: 10,
    changePct: 0.77,
    volume: 2_000_000,
    lowerCircuitLimit: 1170,
    upperCircuitLimit: 1430,
    totalBuyQty: 75_000,
    totalSellQty: 25_000,
    spreadInr: 0.25,
    spreadBps: 2,
    bids: [{ price: 1299.9, quantity: 500, orders: 3 }],
    asks: [{ price: 1300.15, quantity: 200, orders: 2 }],
    timestamp: new Date().toISOString(),
    sourceName: 'Angel One SmartAPI v1',
  };
  const flow = computeIntradayOrderFlow(depth);
  assert.equal(flow.depthAvailable, true);
  assert.equal(flow.orderBookImbalance, 0.5);
  assert.equal(flow.tickCvdStatus, 'UNAVAILABLE_REQUIRES_SIGNED_TICK_STREAM');

  const noFlow = computeIntradayOrderFlow(null);
  assert.equal(noFlow.depthAvailable, false);
  assert.equal(noFlow.tickCvdStatus, 'UNAVAILABLE_REQUIRES_SIGNED_TICK_STREAM');
});

test('Market regime classifier disables pure trend-chasing strategies in range-bound & detects high-vol', () => {
  const sideways: Candle[] = Array.from({ length: 60 }, (_, i) => {
    const px = 24000 + (i % 2 === 0 ? 15 : -15);
    return {
      timestamp: Date.UTC(2026, 9, 1) + i * 86_400_000,
      isoDate: `2026-10-${String((i % 28) + 1).padStart(2, '0')}`,
      open: px - 5,
      high: px + 20,
      low: px - 20,
      close: px,
      adjClose: px,
      volume: 100_000,
    };
  });
  const rangeRegime = classifyIntradayMarketRegime({
    niftyCandles: sideways,
    niftyChangePct: 0.04,
    indiaVix: 13.5,
    advanceDeclineRatio: 1.0,
  });
  assert.equal(rangeRegime.regime, 'RANGE_BOUND');
  assert.ok(rangeRegime.disabledStrategies.includes('MOMENTUM'));
  assert.ok(rangeRegime.disabledStrategies.includes('EMA_PULLBACK'));

  const highVolRegime = classifyIntradayMarketRegime({
    niftyCandles: sideways,
    niftyChangePct: -0.9,
    indiaVix: 23.5,
    advanceDeclineRatio: 0.5,
  });
  assert.equal(highVolRegime.regime, 'HIGH_VOLATILITY');
});

test('Dual Bullish/Bearish Intraday scoring, 10 strategies, RSI>70 non-auto-sell rule, and hard gates', () => {
  const daily = makeDailyHistory(100, 950);
  const bars5m = makeIntraday5mSession(36, 1040, true);
  const last5 = bars5m[bars5m.length - 1];
  const technicals = computeIntradayTechnicalProfile({
    dailyCandles: daily,
    intradayCandles: bars5m,
    livePrice: last5.close,
    dayHigh: Math.max(...bars5m.map((b) => b.high)),
    dayLow: Math.min(...bars5m.map((b) => b.low)),
    benchmarkDayChangePct: 0.8,
    sectorDayChangePct: 1.3,
    stockDayChangePct: 2.1,
  });
  const patterns = detectIntradayPatterns({ dailyCandles: daily, intradayCandles: bars5m, technicals });
  const mtf = buildIntradayMultiTimeframe({ '1d': daily, '15m': bars5m, '5m': bars5m });
  const vp = computeCandleVolumeProfile(bars5m);
  const flow = computeIntradayOrderFlow(null);

  const strategies = evaluateIntradayStrategies({
    dailyCandles: daily,
    intraday5m: bars5m,
    intraday15m: bars5m,
    technicals,
    marketRegime: 'STRONG_BULLISH_TREND',
    enabledStrategies: ['ORB', 'VWAP_PULLBACK', 'EMA_PULLBACK', 'SR_BREAKOUT', 'GAP_STRATEGY', 'CPR_PIVOT', 'BOLLINGER_STRATEGY', 'MOMENTUM', 'REVERSAL', 'LIQUIDITY_STRUCTURE'],
    patterns,
    config: DEFAULT_INTRADAY_SCREENER_CONFIG,
    livePrice: last5.close,
    dayOpen: bars5m[0].open,
    prevClose: daily[daily.length - 2].close,
    marketBias: 'BULLISH',
    sectorBias: 'BULLISH',
  });
  assert.equal(strategies.length, 10);

  // Even with high RSI (>70) in bullish trend, bearish RSI-only auto-sell must NOT fire
  const stretchedTech = { ...technicals, rsi14: 78 };
  const setup = evaluateIntradaySetup({
    symbol: 'TCS.NS',
    ticker: 'TCS',
    exchange: 'NSE',
    companyName: 'Tata Consultancy Services',
    sector: 'IT',
    isin: 'INE467B01029',
    cmp: last5.close,
    dayOpen: bars5m[0].open,
    dayHigh: Math.max(...bars5m.map((b) => b.high)),
    dayLow: Math.min(...bars5m.map((b) => b.low)),
    prevClose: daily[daily.length - 2].close,
    dayChangePct: 2.1,
    marketCapCr: 1_400_000,
    avgDailyTradedValueCr: 350,
    isFnoEligible: true,
    marketDepth: null,
    orderFlow: flow,
    volumeProfile: vp,
    technicals: stretchedTech,
    multiTimeframe: mtf,
    patterns,
    strategySignals: strategies,
    marketRegime: 'STRONG_BULLISH_TREND',
    candles: daily,
    intradayCandles: bars5m,
    newsItems: [],
    indiaVix: 14,
    benchmarkDayChangePct: 0.8,
    sectorDayChangePct: 1.3,
    sectorOutperforming: true,
    dataSource: 'Test Live Feed',
    dataTimestamp: new Date(last5.timestamp).toISOString(),
    config: DEFAULT_INTRADAY_SCREENER_CONFIG,
    weights: DEFAULT_INTRADAY_WEIGHTS,
  });

  assert.notEqual(setup.direction, 'SELL');
  assert.equal(setup.fnoConfirmation.status, 'UNAVAILABLE');
  assert.equal(setup.fnoConfirmation.oiChangePct, null);
  const weightSum = setup.categoryBreakdown.reduce((s, c) => s + c.effectiveWeight, 0);
  assert.ok(Math.abs(weightSum - 100) <= 0.3);

  // Stale data rejection
  const stale = evaluateIntradaySetup({
    symbol: 'TCS.NS',
    ticker: 'TCS',
    exchange: 'NSE',
    companyName: 'TCS',
    sector: 'IT',
    isin: 'INE467B01029',
    cmp: last5.close,
    dayOpen: bars5m[0].open,
    dayHigh: last5.high,
    dayLow: last5.low,
    prevClose: bars5m[0].open,
    dayChangePct: 2.0,
    marketCapCr: 1_400_000,
    avgDailyTradedValueCr: 350,
    isFnoEligible: true,
    marketDepth: null,
    orderFlow: flow,
    volumeProfile: vp,
    technicals,
    multiTimeframe: mtf,
    patterns,
    strategySignals: strategies,
    marketRegime: 'STRONG_BULLISH_TREND',
    candles: daily,
    intradayCandles: bars5m,
    newsItems: [],
    indiaVix: 14,
    benchmarkDayChangePct: 0.8,
    sectorDayChangePct: 1.3,
    sectorOutperforming: true,
    dataSource: 'Test Feed',
    dataTimestamp: new Date(last5.timestamp).toISOString(),
    simulateStale: true,
  });
  assert.equal(stale.eligible, false);
  assert.ok(stale.hardGatesTriggered.includes('STALE_DATA_GATE'));
});

test('Trailing stop-loss methods, capital kill switch / cooldown, exit monitor & SL-first backtester', () => {
  const methods: Array<'FIXED_PCT' | 'ATR_TRAIL' | 'SWING_HL' | 'EMA_TRAIL' | 'VWAP_TRAIL' | 'BREAKEVEN' | 'R_MULTIPLE'> = [
    'FIXED_PCT',
    'ATR_TRAIL',
    'SWING_HL',
    'EMA_TRAIL',
    'VWAP_TRAIL',
    'BREAKEVEN',
    'R_MULTIPLE',
  ];
  for (const m of methods) {
    const slBuy = computeTrailingStopLevel({
      method: m,
      direction: 'BUY',
      entryPrice: 1000,
      currentPrice: 1030,
      initialStopLoss: 990,
      trailingParam: 1.0,
      atr14: 15,
      vwap: 1015,
      ema9: 1018,
      swingLow: 1010,
      swingHigh: 1035,
    });
    assert.ok(slBuy >= 990 && slBuy < 1030);
  }

  // Kill switch & consecutive loss cooldown -> 0 shares
  const killBlocked = calculateIntradayCapitalRisk({
    accountCapitalInr: 500_000,
    availableMarginInr: 500_000,
    riskPerTradePct: 1,
    direction: 'BUY',
    entryPrice: 1000,
    stopLossPrice: 985,
    targetPrice: 1035,
    atr14: 14,
    maxDailyLossPct: 3,
    realizedDailyPnlInr: 0,
    consecutiveLosses: 0,
    maxConsecutiveLosses: 3,
    tradesTakenToday: 1,
    maxDailyTrades: 6,
    openPositionsCount: 0,
    maxSimultaneousPositions: 4,
    sameSectorExposurePct: 0,
    maxCorrelatedSectorPct: 30,
    maxLeverageMultiple: 1,
    slippagePct: 0.05,
    killSwitchEngaged: true,
  });
  assert.equal(killBlocked.allowed, false);
  assert.equal(killBlocked.recommendedQuantity, 0);

  const cooldownBlocked = calculateIntradayCapitalRisk({
    accountCapitalInr: 500_000,
    availableMarginInr: 500_000,
    riskPerTradePct: 1,
    direction: 'BUY',
    entryPrice: 1000,
    stopLossPrice: 985,
    targetPrice: 1035,
    atr14: 14,
    maxDailyLossPct: 3,
    realizedDailyPnlInr: -5000,
    consecutiveLosses: 3,
    maxConsecutiveLosses: 3,
    tradesTakenToday: 3,
    maxDailyTrades: 6,
    openPositionsCount: 0,
    maxSimultaneousPositions: 4,
    sameSectorExposurePct: 0,
    maxCorrelatedSectorPct: 30,
    maxLeverageMultiple: 1,
    slippagePct: 0.05,
    killSwitchEngaged: false,
  });
  assert.equal(cooldownBlocked.cooldownActive, true);
  assert.equal(cooldownBlocked.recommendedQuantity, 0);

  const exits = evaluateIntradayExitSignals(
    [
      {
        id: 'p1',
        symbol: 'RELIANCE.NS',
        ticker: 'RELIANCE',
        direction: 'BUY',
        entryPrice: 1300,
        currentPrice: 1280,
        stopLoss: 1285,
        trailingStopLoss: 1290,
        trailingMethod: 'VWAP_TRAIL',
        target1: 1320,
        target2: 1335,
        target3: 1350,
        quantity: 20,
        vwap: 1295,
        ema9: 1298,
        atr14: 12,
        swingLevel: 1290,
      },
    ],
    false,
  );
  assert.equal(exits[0].action, 'EXIT_STOP_LOSS');
  assert.ok(exits[0].dedupeKey.startsWith('INTRADAY:RELIANCE.NS:EXIT_STOP_LOSS'));

  // Event-driven intraday backtester
  const hist = makeDailyHistory(120, 1000);
  const bt = runIntradayBacktest(hist, {
    symbol: 'RELIANCE.NS',
    strategy: 'ALL',
    interval: '1d',
    range: '1y',
    initialCapital: 500_000,
    riskPerTradePct: 1,
    slippageBps: 5,
    minScoreThreshold: 60,
    trailingMethod: 'VWAP_TRAIL',
  });
  assert.ok(bt.candleCount === 120);
  assert.ok(Number.isFinite(bt.sharpeRatio) && Number.isFinite(bt.sortinoRatio));
  assert.ok(bt.disclaimer.includes('stop-loss-first'));
});
