import type { BtstScheduleState } from '../shared/btstTypes.ts';
import type {
  IntradayCategoryScore,
  IntradayDirection,
  IntradayFnoConfirmation,
  IntradayMarketRegime,
  IntradayOrderFlowSnapshot,
  IntradayPatternMatch,
  IntradayScoreWeights,
  IntradayScreenerConfig,
  IntradaySetupAnalysis,
  IntradaySignalStatus,
  IntradayStrategyId,
  IntradayStrategySignal,
  IntradayTechnicalProfile,
  IntradayTimeframeSnapshot,
  IntradayTrailingMethod,
  IntradayVolumeProfile,
} from '../shared/intradayTypes.ts';
import {
  DEFAULT_INTRADAY_SCREENER_CONFIG,
  DEFAULT_INTRADAY_WEIGHTS,
} from '../shared/intradayTypes.ts';
import type { Candle, Exchange, MarketDepthSnapshot, VerifiedNewsItem } from '../shared/types.ts';
import { classifyBtstNewsEvents, computeBtstScheduleState, formatIstTimestamp, roundToTick } from './btstEngine.ts';
import { round2 } from './indicators.ts';

function parseHhMm(hhmm: string, fallbackMins: number): number {
  const m = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallbackMins;
  return Number(m[1]) * 60 + Number(m[2]);
}

function addMinutesIst(date: Date, addMins: number): string {
  const target = new Date(date.getTime() + addMins * 60 * 1000);
  return formatIstTimestamp(target);
}

/**
 * 11-Slot IST Intraday Schedule & Broker Cutoff Guard (§16).
 */
export function computeIntradayScheduleState(
  config: Pick<IntradayScreenerConfig, 'brokerEntryCutoffIst' | 'brokerSquareOffDeadlineIst'> = DEFAULT_INTRADAY_SCREENER_CONFIG,
  now = new Date(),
): BtstScheduleState & {
  brokerEntryCutoffIst: string;
  brokerSquareOffDeadlineIst: string;
  entryWindowOpen: boolean;
  squareOffAlertActive: boolean;
  activeMilestone: string;
  milestones: Array<{ slot: string; title: string; status: 'DONE' | 'ACTIVE' | 'UPCOMING' }>;
} {
  const base = computeBtstScheduleState(now.getTime());
  const isHolidayOrWeekend =
    base.isHoliday ||
    base.marketStatus === 'CLOSED_WEEKEND' ||
    base.marketStatus === 'CLOSED_HOLIDAY';
  const istStr = now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' });
  const ist = new Date(istStr);
  const mins = ist.getHours() * 60 + ist.getMinutes();

  const entryCutoffMins = parseHhMm(config.brokerEntryCutoffIst, 14 * 60 + 50);
  const squareOffMins = parseHhMm(config.brokerSquareOffDeadlineIst, 15 * 60 + 10);

  const entryWindowOpen = !isHolidayOrWeekend && mins >= 9 * 60 + 15 && mins < entryCutoffMins;
  const squareOffAlertActive = !isHolidayOrWeekend && mins >= squareOffMins && mins <= 15 * 60 + 30;

  const rawSlots = [
    { start: 9 * 60, end: 9 * 60 + 15, slot: '09:00', title: 'Pre-Market Prep' },
    { start: 9 * 60 + 15, end: 9 * 60 + 20, slot: '09:15', title: 'Live Market Open' },
    { start: 9 * 60 + 20, end: 9 * 60 + 30, slot: '09:20', title: '5-Min ORB Analysis' },
    { start: 9 * 60 + 30, end: 9 * 60 + 45, slot: '09:30', title: '15-Min ORB Scan' },
    { start: 9 * 60 + 45, end: 10 * 60, slot: '09:45', title: '30-Min ORB Scan' },
    { start: 10 * 60, end: 12 * 60, slot: '10:00+', title: 'Continuous Strategy Scan' },
    { start: 12 * 60, end: 14 * 60, slot: '12:00', title: 'Mid-Session Reassessment' },
    { start: 14 * 60, end: entryCutoffMins, slot: '14:00', title: 'Afternoon Momentum Screen' },
    { start: entryCutoffMins, end: squareOffMins, slot: config.brokerEntryCutoffIst, title: 'Broker Entry Cutoff' },
    { start: squareOffMins, end: 15 * 60 + 30, slot: config.brokerSquareOffDeadlineIst, title: 'MIS Square-Off Alert' },
    { start: 15 * 60 + 30, end: 24 * 60, slot: '15:30+', title: 'Post-Market Audit' },
  ];

  let activeMilestone = isHolidayOrWeekend ? 'Holiday / Weekend Closure' : 'Pre-Market Standby';
  const milestones: Array<{ slot: string; title: string; status: 'DONE' | 'ACTIVE' | 'UPCOMING' }> = rawSlots.map((s) => {
    if (isHolidayOrWeekend) {
      return { slot: s.slot, title: s.title, status: 'UPCOMING' as const };
    }
    if (mins >= s.end) return { slot: s.slot, title: s.title, status: 'DONE' as const };
    if (mins >= s.start && mins < s.end) {
      activeMilestone = `${s.slot} · ${s.title}`;
      return { slot: s.slot, title: s.title, status: 'ACTIVE' as const };
    }
    return { slot: s.slot, title: s.title, status: 'UPCOMING' as const };
  });

  return {
    ...base,
    brokerEntryCutoffIst: config.brokerEntryCutoffIst,
    brokerSquareOffDeadlineIst: config.brokerSquareOffDeadlineIst,
    entryWindowOpen,
    squareOffAlertActive,
    activeMilestone,
    milestones,
  };
}

/**
 * Dynamic Trailing Stop-Loss calculation supporting all 7 required methods (§19).
 */
export function computeTrailingStopLevel(params: {
  method: IntradayTrailingMethod;
  direction: 'BUY' | 'SELL';
  entryPrice: number;
  currentPrice: number;
  initialStopLoss: number;
  trailingParam: number;
  atr14: number | null;
  vwap: number | null;
  ema9: number | null;
  swingLow: number | null;
  swingHigh: number | null;
}): number {
  const {
    method,
    direction,
    entryPrice,
    currentPrice,
    initialStopLoss,
    trailingParam,
    atr14,
    vwap,
    ema9,
    swingLow,
    swingHigh,
  } = params;

  const atr = atr14 ?? entryPrice * 0.015;
  const risk = Math.max(0.05, Math.abs(entryPrice - initialStopLoss));
  let candidate = initialStopLoss;

  if (direction === 'BUY') {
    switch (method) {
      case 'FIXED_PCT':
        candidate = currentPrice * (1 - Math.max(0.2, trailingParam) / 100);
        break;
      case 'ATR_TRAIL':
        candidate = currentPrice - atr * Math.max(0.4, trailingParam);
        break;
      case 'SWING_HL':
        candidate = swingLow ?? initialStopLoss;
        break;
      case 'EMA_TRAIL':
        candidate = ema9 !== null ? ema9 * 0.9985 : initialStopLoss;
        break;
      case 'VWAP_TRAIL':
        candidate = vwap !== null ? vwap * 0.9985 : initialStopLoss;
        break;
      case 'BREAKEVEN':
        candidate = currentPrice - entryPrice >= risk ? entryPrice * 1.001 : initialStopLoss;
        break;
      case 'R_MULTIPLE': {
        const rGain = (currentPrice - entryPrice) / risk;
        if (rGain >= 2) candidate = entryPrice + risk;
        else if (rGain >= 1) candidate = entryPrice;
        else candidate = initialStopLoss;
        break;
      }
    }
    // Never widen SL below initialStopLoss; never place SL >= currentPrice on trail
    return roundToTick(Math.max(initialStopLoss, Math.min(candidate, currentPrice * 0.997)));
  } else {
    switch (method) {
      case 'FIXED_PCT':
        candidate = currentPrice * (1 + Math.max(0.2, trailingParam) / 100);
        break;
      case 'ATR_TRAIL':
        candidate = currentPrice + atr * Math.max(0.4, trailingParam);
        break;
      case 'SWING_HL':
        candidate = swingHigh ?? initialStopLoss;
        break;
      case 'EMA_TRAIL':
        candidate = ema9 !== null ? ema9 * 1.0015 : initialStopLoss;
        break;
      case 'VWAP_TRAIL':
        candidate = vwap !== null ? vwap * 1.0015 : initialStopLoss;
        break;
      case 'BREAKEVEN':
        candidate = entryPrice - currentPrice >= risk ? entryPrice * 0.999 : initialStopLoss;
        break;
      case 'R_MULTIPLE': {
        const rGain = (entryPrice - currentPrice) / risk;
        if (rGain >= 2) candidate = entryPrice - risk;
        else if (rGain >= 1) candidate = entryPrice;
        else candidate = initialStopLoss;
        break;
      }
    }
    return roundToTick(Math.min(initialStopLoss, Math.max(candidate, currentPrice * 1.003)));
  }
}

/**
 * Deterministic Dual Bullish & Bearish Intraday Scoring & Signal Synthesizer (§15, §17, §18).
 */
export function evaluateIntradaySetup(params: {
  symbol: string;
  ticker: string;
  exchange: Exchange;
  companyName: string;
  sector: string;
  isin: string;
  cmp: number;
  dayOpen: number;
  dayHigh: number;
  dayLow: number;
  prevClose: number;
  dayChangePct: number;
  marketCapCr: number | null;
  avgDailyTradedValueCr: number | null;
  isFnoEligible: boolean;
  intradayBrokerEligible?: boolean;
  upperCircuit?: number | null;
  lowerCircuit?: number | null;
  marketDepth: MarketDepthSnapshot | null;
  orderFlow: IntradayOrderFlowSnapshot;
  volumeProfile: IntradayVolumeProfile;
  technicals: IntradayTechnicalProfile;
  multiTimeframe: IntradayTimeframeSnapshot[];
  patterns: IntradayPatternMatch[];
  strategySignals: IntradayStrategySignal[];
  marketRegime: IntradayMarketRegime;
  candles: Candle[];
  intradayCandles: Candle[];
  newsItems: VerifiedNewsItem[];
  indiaVix: number | null;
  benchmarkDayChangePct: number | null;
  sectorDayChangePct: number | null;
  sectorOutperforming: boolean;
  dataSource: string;
  dataTimestamp: string;
  simulateStale?: boolean;
  config?: IntradayScreenerConfig;
  weights?: IntradayScoreWeights;
  accountCapitalInr?: number;
  riskPerTradePct?: number;
}): IntradaySetupAnalysis {
  const cfg = params.config ?? DEFAULT_INTRADAY_SCREENER_CONFIG;
  const weights = params.weights ?? DEFAULT_INTRADAY_WEIGHTS;
  const { cmp, dayOpen, dayHigh, dayLow, prevClose, technicals, patterns, strategySignals, orderFlow } = params;

  const schedule = computeIntradayScheduleState(cfg);
  const gapPct = prevClose > 0 ? round2(((dayOpen - prevClose) / prevClose) * 100) : 0;

  // Stale data check
  const dataAgeMs = params.simulateStale
    ? 60 * 60 * 1000
    : Date.now() - new Date(params.dataTimestamp).getTime();
  const isStaleData = Boolean(params.simulateStale) || !Number.isFinite(dataAgeMs) || dataAgeMs > 20 * 60 * 1000;

  // News classification
  const rawNewsEval = classifyBtstNewsEvents(params.newsItems);
  const posNewsCount = params.newsItems.filter((n) => n.sentiment === 'Positive').length;
  const negNewsCount = params.newsItems.filter((n) => n.sentiment === 'Negative').length;
  const newsEval = {
    sentiment: (rawNewsEval.negativeShockFlag || rawNewsEval.pointsDelta < 0 || negNewsCount > posNewsCount
      ? 'NEGATIVE'
      : posNewsCount > negNewsCount && rawNewsEval.pointsDelta >= 0
        ? 'POSITIVE'
        : 'NEUTRAL') as 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE',
    criticalBlackout: rawNewsEval.blackoutFlag,
    warnings: [
      ...(rawNewsEval.blackoutFlag
        ? [`High-impact overnight/intraday event blackout detected: ${rawNewsEval.eventTags.join(', ')}.`]
        : rawNewsEval.eventTags.length > 0
          ? [`Event risk watch: ${rawNewsEval.eventTags.join(', ')}.`]
          : []),
      ...(rawNewsEval.negativeShockFlag ? ['Negative headline shock risk detected in verified news feed.'] : []),
    ],
  };

  // Check Circuit proximity / surveillance
  const nearUpperCircuit =
    params.upperCircuit !== undefined && params.upperCircuit !== null && params.upperCircuit > 0
      ? (params.upperCircuit - cmp) / params.upperCircuit <= 0.005
      : false;
  const nearLowerCircuit =
    params.lowerCircuit !== undefined && params.lowerCircuit !== null && params.lowerCircuit > 0
      ? (cmp - params.lowerCircuit) / params.lowerCircuit <= 0.005
      : false;
  const surveillanceFlag: IntradaySetupAnalysis['surveillanceFlag'] =
    nearUpperCircuit || nearLowerCircuit ? 'CIRCUIT_NEAR' : 'NONE';
  const intradayBrokerEligible = params.intradayBrokerEligible ?? params.isFnoEligible;

  // Pick strongest triggered compatible strategies
  const triggeredBull = strategySignals
    .filter((s) => s.triggered && s.direction === 'BUY')
    .sort((a, b) => (b.regimeCompatible ? 10 : 0) + b.confidenceScore - ((a.regimeCompatible ? 10 : 0) + a.confidenceScore));
  const triggeredBear = strategySignals
    .filter((s) => s.triggered && s.direction === 'SELL')
    .sort((a, b) => (b.regimeCompatible ? 10 : 0) + b.confidenceScore - ((a.regimeCompatible ? 10 : 0) + a.confidenceScore));

  // Category weights with proportional redistribution for unavailable F&O OI (5 pts)
  // Order flow gets 5 pts when Angel depth available else proportional fallback
  const fnoAvailable = false; // Authentic NSE F&O OI stream unconfigured; never fabricate
  const depthAvailable = orderFlow.depthAvailable;

  const unavailableWeight =
    (fnoAvailable ? 0 : weights.fnoConfirmation) +
    (depthAvailable ? 0 : weights.marketDepthOrderFlow);

  const activeWeightSum =
    weights.priceActionStrategy +
    weights.trendEmaAlignment +
    weights.volumeRelativeVolume +
    weights.vwapStructure +
    weights.momentumIndicators +
    weights.marketSectorStrength +
    (fnoAvailable ? weights.fnoConfirmation : 0) +
    (depthAvailable ? weights.marketDepthOrderFlow : 0) +
    weights.riskRewardExecution +
    weights.newsEventRisk;

  const scale = (base: number) =>
    activeWeightSum > 0 ? round2(base + (base / activeWeightSum) * unavailableWeight) : base;

  const effWeights: IntradayScoreWeights = {
    priceActionStrategy: scale(weights.priceActionStrategy),
    trendEmaAlignment: scale(weights.trendEmaAlignment),
    volumeRelativeVolume: scale(weights.volumeRelativeVolume),
    vwapStructure: scale(weights.vwapStructure),
    momentumIndicators: scale(weights.momentumIndicators),
    marketSectorStrength: scale(weights.marketSectorStrength),
    fnoConfirmation: 0,
    marketDepthOrderFlow: depthAvailable ? scale(weights.marketDepthOrderFlow) : 0,
    riskRewardExecution: scale(weights.riskRewardExecution),
    newsEventRisk: round2(
      100 -
        (scale(weights.priceActionStrategy) +
          scale(weights.trendEmaAlignment) +
          scale(weights.volumeRelativeVolume) +
          scale(weights.vwapStructure) +
          scale(weights.momentumIndicators) +
          scale(weights.marketSectorStrength) +
          (depthAvailable ? scale(weights.marketDepthOrderFlow) : 0) +
          scale(weights.riskRewardExecution)),
    ),
  };

  // Evaluate both Bullish & Bearish Category Scores independently (§15)
  const bullRatioStrategy =
    triggeredBull.length > 0
      ? Math.min(1, triggeredBull[0].confidenceScore / 92)
      : patterns.some((p) => p.bias === 'BULLISH')
        ? 0.45
        : 0.1;
  const bearRatioStrategy =
    triggeredBear.length > 0
      ? Math.min(1, triggeredBear[0].confidenceScore / 92)
      : patterns.some((p) => p.bias === 'BEARISH')
        ? 0.45
        : 0.1;

  const { ema9, ema20, ema50 } = technicals.ema;
  const bullTrendRatio =
    (ema9 !== null && ema20 !== null && ema9 > ema20 ? 0.35 : 0) +
    (ema20 !== null && ema50 !== null && ema20 > ema50 ? 0.3 : 0) +
    (technicals.supertrend.direction === 'BULLISH' ? 0.35 : 0);
  const bearTrendRatio =
    (ema9 !== null && ema20 !== null && ema9 < ema20 ? 0.35 : 0) +
    (ema20 !== null && ema50 !== null && ema20 < ema50 ? 0.3 : 0) +
    (technicals.supertrend.direction === 'BEARISH' ? 0.35 : 0);

  const rvol = technicals.rvol ?? 1.0;
  const volBase =
    rvol >= 2.0 ? 0.7 : rvol >= 1.5 ? 0.55 : rvol >= 1.2 ? 0.35 : 0.1;
  const bullVolRatio = Math.min(
    1,
    volBase + (technicals.obvDirection === 'RISING' ? 0.15 : 0) + ((technicals.cmf20 ?? 0) > 0 ? 0.15 : 0),
  );
  const bearVolRatio = Math.min(
    1,
    volBase + (technicals.obvDirection === 'FALLING' ? 0.15 : 0) + ((technicals.cmf20 ?? 0) < 0 ? 0.15 : 0),
  );

  const vwap = technicals.sessionVwap;
  const bullVwapRatio =
    (vwap !== null && cmp > vwap ? 0.55 : 0) +
    ((technicals.clpPct ?? 50) >= 65 ? 0.25 : 0) +
    (technicals.anchoredVwap !== null && cmp > technicals.anchoredVwap ? 0.2 : 0);
  const bearVwapRatio =
    (vwap !== null && cmp < vwap ? 0.55 : 0) +
    ((technicals.clpPct ?? 50) <= 35 ? 0.25 : 0) +
    (technicals.anchoredVwap !== null && cmp < technicals.anchoredVwap ? 0.2 : 0);

  const adxOk = (technicals.adx14 ?? 0) >= 20;
  const bullMomRatio =
    (technicals.rsi14 !== null && technicals.rsi14 >= 55 ? 0.35 : 0) +
    (technicals.macd.direction === 'BULLISH' ? 0.35 : 0) +
    (adxOk && (technicals.plusDI ?? 0) > (technicals.minusDI ?? 0) ? 0.3 : 0);
  const bearMomRatio =
    (technicals.rsi14 !== null && technicals.rsi14 <= 45 ? 0.35 : 0) +
    (technicals.macd.direction === 'BEARISH' ? 0.35 : 0) +
    (adxOk && (technicals.minusDI ?? 0) > (technicals.plusDI ?? 0) ? 0.3 : 0);

  const bullMktRatio =
    ((params.benchmarkDayChangePct ?? 0) > 0 ? 0.35 : 0.1) +
    ((technicals.rsVsNiftyPct ?? 0) > 0.2 ? 0.35 : 0) +
    (params.sectorOutperforming ? 0.3 : 0.1);
  const bearMktRatio =
    ((params.benchmarkDayChangePct ?? 0) < 0 ? 0.35 : 0.1) +
    ((technicals.rsVsNiftyPct ?? 0) < -0.2 ? 0.35 : 0) +
    (!params.sectorOutperforming ? 0.3 : 0.1);

  const imb = orderFlow.orderBookImbalance ?? 0;
  const bullDepthRatio = depthAvailable ? (imb >= 0.15 ? 1 : imb > 0 ? 0.65 : 0.25) : 0;
  const bearDepthRatio = depthAvailable ? (imb <= -0.15 ? 1 : imb < 0 ? 0.65 : 0.25) : 0;

  const bullNewsRatio =
    newsEval.sentiment === 'POSITIVE' ? 1 : newsEval.sentiment === 'NEUTRAL' ? 0.7 : 0.2;
  const bearNewsRatio =
    newsEval.sentiment === 'NEGATIVE' ? 1 : newsEval.sentiment === 'NEUTRAL' ? 0.7 : 0.2;

  const preBull =
    effWeights.priceActionStrategy * bullRatioStrategy +
    effWeights.trendEmaAlignment * bullTrendRatio +
    effWeights.volumeRelativeVolume * bullVolRatio +
    effWeights.vwapStructure * bullVwapRatio +
    effWeights.momentumIndicators * bullMomRatio +
    effWeights.marketSectorStrength * bullMktRatio +
    effWeights.marketDepthOrderFlow * bullDepthRatio +
    effWeights.newsEventRisk * bullNewsRatio;

  const preBear =
    effWeights.priceActionStrategy * bearRatioStrategy +
    effWeights.trendEmaAlignment * bearTrendRatio +
    effWeights.volumeRelativeVolume * bearVolRatio +
    effWeights.vwapStructure * bearVwapRatio +
    effWeights.momentumIndicators * bearMomRatio +
    effWeights.marketSectorStrength * bearMktRatio +
    effWeights.marketDepthOrderFlow * bearDepthRatio +
    effWeights.newsEventRisk * bearNewsRatio;

  // Decide direction (§15: conflicting scores without clear advantage => WAIT)
  let direction: IntradayDirection = 'WAIT';
  const scoreDiff = Math.abs(preBull - preBear);
  if (scoreDiff >= 10 && Math.max(preBull, preBear) >= 42) {
    direction = preBull > preBear ? 'BUY' : 'SELL';
  }

  const chosenStrategySignal: IntradayStrategySignal | null =
    direction === 'BUY'
      ? (triggeredBull[0] ?? null)
      : direction === 'SELL'
        ? (triggeredBear[0] ?? null)
        : (triggeredBull[0] ?? triggeredBear[0] ?? null);

  const atr = technicals.atr14 ?? Math.max(0.5, cmp * 0.018);
  const spreadCostPct = orderFlow.spreadPct ?? 0.05;
  // Indian MIS Intraday round-trip statutory costs + realistic slippage (~0.09%–0.12%)
  const estimatedChargesPct = round2(0.08 + spreadCostPct);

  // Entry, SL, Targets with mathematical ordering validation (§17, §18)
  const dirSide: 'BUY' | 'SELL' = direction === 'SELL' ? 'SELL' : 'BUY';
  const plannedEntry = roundToTick(chosenStrategySignal?.entryLevel ?? cmp);
  const entryDeviationPct = plannedEntry > 0 ? round2((Math.abs(cmp - plannedEntry) / plannedEntry) * 100) : 0;
  const effectiveEntry = roundToTick(cmp);
  const entryBandHalf = Math.max(0.1, atr * 0.12);
  const entryRange = {
    low: roundToTick(Math.max(0.05, effectiveEntry - entryBandHalf)),
    high: roundToTick(effectiveEntry + entryBandHalf),
  };

  let stopLoss: number;
  let target1: number;
  let target2: number;
  let target3: number;

  if (dirSide === 'BUY') {
    const rawSl = chosenStrategySignal?.invalidationLevel ?? effectiveEntry - atr * 0.55;
    const minRisk = effectiveEntry * 0.004;
    stopLoss = roundToTick(Math.min(effectiveEntry - minRisk, Math.max(effectiveEntry - atr * 1.1, rawSl)));
    const risk = Math.max(0.05, effectiveEntry - stopLoss);
    target1 = roundToTick(effectiveEntry + Math.max(risk * 1.5, atr * 0.75));
    target2 = roundToTick(Math.max(target1 + risk * 0.6, effectiveEntry + risk * 2.1));
    target3 = roundToTick(Math.max(target2 + risk * 0.7, effectiveEntry + risk * 2.8));
  } else {
    const rawSl = chosenStrategySignal?.invalidationLevel ?? effectiveEntry + atr * 0.55;
    const minRisk = effectiveEntry * 0.004;
    stopLoss = roundToTick(Math.max(effectiveEntry + minRisk, Math.min(effectiveEntry + atr * 1.1, rawSl)));
    const risk = Math.max(0.05, stopLoss - effectiveEntry);
    target1 = roundToTick(Math.max(0.05, effectiveEntry - Math.max(risk * 1.5, atr * 0.75)));
    target2 = roundToTick(Math.max(0.05, Math.min(target1 - risk * 0.6, effectiveEntry - risk * 2.1)));
    target3 = roundToTick(Math.max(0.05, Math.min(target2 - risk * 0.7, effectiveEntry - risk * 2.8)));
  }

  // Risk & Reward validation (§18)
  const riskPerShare = Math.max(0.05, Math.abs(effectiveEntry - stopLoss));
  const rewardT1 = Math.max(0, dirSide === 'BUY' ? target1 - effectiveEntry : effectiveEntry - target1);
  const rewardT2 = Math.max(0, dirSide === 'BUY' ? target2 - effectiveEntry : effectiveEntry - target2);
  const rewardToRisk = round2(rewardT2 / riskPerShare);
  const expectedGrossReturnPct = effectiveEntry > 0 ? round2((rewardT2 / effectiveEntry) * 100) : 0;
  const expectedNetReturnPct = round2(expectedGrossReturnPct - estimatedChargesPct);

  const swingLow = params.intradayCandles.length >= 6 ? Math.min(...params.intradayCandles.slice(-6).map((c) => c.low)) : dayLow;
  const swingHigh = params.intradayCandles.length >= 6 ? Math.max(...params.intradayCandles.slice(-6).map((c) => c.high)) : dayHigh;
  const trailingStopLoss = computeTrailingStopLevel({
    method: cfg.trailingMethod,
    direction: dirSide,
    entryPrice: effectiveEntry,
    currentPrice: cmp,
    initialStopLoss: stopLoss,
    trailingParam: cfg.trailingParam,
    atr14: atr,
    vwap,
    ema9,
    swingLow,
    swingHigh,
  });

  // Add R:R Category points
  const rrRatio =
    rewardToRisk >= cfg.preferredRewardToRisk
      ? 1
      : rewardToRisk >= cfg.minRewardToRisk
        ? 0.75
        : 0.25;
  const rrPts = round2(effWeights.riskRewardExecution * rrRatio);

  const categoryBreakdown: IntradayCategoryScore[] = [
    {
      key: 'priceActionStrategy',
      label: 'Price Action & Strategy Setup',
      configuredWeight: weights.priceActionStrategy,
      effectiveWeight: effWeights.priceActionStrategy,
      bullishPoints: round2(effWeights.priceActionStrategy * bullRatioStrategy),
      bearishPoints: round2(effWeights.priceActionStrategy * bearRatioStrategy),
      status: 'ACTIVE',
      evidence: chosenStrategySignal
        ? `${chosenStrategySignal.strategyName}: ${chosenStrategySignal.reason}`
        : `${patterns.length} pattern(s) detected; awaiting clear breakout trigger.`,
    },
    {
      key: 'trendEmaAlignment',
      label: 'Trend & EMA Alignment',
      configuredWeight: weights.trendEmaAlignment,
      effectiveWeight: effWeights.trendEmaAlignment,
      bullishPoints: round2(effWeights.trendEmaAlignment * bullTrendRatio),
      bearishPoints: round2(effWeights.trendEmaAlignment * bearTrendRatio),
      status: 'ACTIVE',
      evidence: `EMA9 ${ema9 ?? '—'} / EMA20 ${ema20 ?? '—'} / EMA50 ${ema50 ?? '—'} · Supertrend ${technicals.supertrend.direction ?? '—'}`,
    },
    {
      key: 'volumeRelativeVolume',
      label: 'Volume & Relative Volume',
      configuredWeight: weights.volumeRelativeVolume,
      effectiveWeight: effWeights.volumeRelativeVolume,
      bullishPoints: round2(effWeights.volumeRelativeVolume * bullVolRatio),
      bearishPoints: round2(effWeights.volumeRelativeVolume * bearVolRatio),
      status: 'ACTIVE',
      evidence: `RVOL ${rvol}x (${technicals.rvolMethod}) · OBV ${technicals.obvDirection} · CMF ${technicals.cmf20 ?? '—'}`,
    },
    {
      key: 'vwapStructure',
      label: 'VWAP & Intraday Structure',
      configuredWeight: weights.vwapStructure,
      effectiveWeight: effWeights.vwapStructure,
      bullishPoints: round2(effWeights.vwapStructure * bullVwapRatio),
      bearishPoints: round2(effWeights.vwapStructure * bearVwapRatio),
      status: 'ACTIVE',
      evidence: `LTP ₹${cmp} vs Session VWAP ₹${vwap ?? '—'} · CLP ${technicals.clpPct ?? '—'}%`,
    },
    {
      key: 'momentumIndicators',
      label: 'Momentum Indicators',
      configuredWeight: weights.momentumIndicators,
      effectiveWeight: effWeights.momentumIndicators,
      bullishPoints: round2(effWeights.momentumIndicators * bullMomRatio),
      bearishPoints: round2(effWeights.momentumIndicators * bearMomRatio),
      status: 'ACTIVE',
      evidence: `RSI ${technicals.rsi14 ?? '—'} · ADX ${technicals.adx14 ?? '—'} (+DI ${technicals.plusDI ?? '—'} / -DI ${technicals.minusDI ?? '—'}) · MACD ${technicals.macd.direction}`,
    },
    {
      key: 'marketSectorStrength',
      label: 'Market & Sector Strength',
      configuredWeight: weights.marketSectorStrength,
      effectiveWeight: effWeights.marketSectorStrength,
      bullishPoints: round2(effWeights.marketSectorStrength * bullMktRatio),
      bearishPoints: round2(effWeights.marketSectorStrength * bearMktRatio),
      status: 'ACTIVE',
      evidence: `RS vs Nifty ${technicals.rsVsNiftyPct ?? '—'}% · Sector outperforming=${params.sectorOutperforming ? 'Yes' : 'No'}`,
    },
    {
      key: 'fnoConfirmation',
      label: 'Futures & Options Confirmation',
      configuredWeight: weights.fnoConfirmation,
      effectiveWeight: 0,
      bullishPoints: 0,
      bearishPoints: 0,
      status: 'REDISTRIBUTED_UNAVAILABLE',
      evidence: 'Live F&O OI/PCR unavailable; weight proportionally redistributed across active categories.',
    },
    {
      key: 'marketDepthOrderFlow',
      label: 'Market Depth & Order Flow',
      configuredWeight: weights.marketDepthOrderFlow,
      effectiveWeight: effWeights.marketDepthOrderFlow,
      bullishPoints: round2(effWeights.marketDepthOrderFlow * bullDepthRatio),
      bearishPoints: round2(effWeights.marketDepthOrderFlow * bearDepthRatio),
      status: depthAvailable ? 'ACTIVE' : 'REDISTRIBUTED_UNAVAILABLE',
      evidence: depthAvailable
        ? `Order book imbalance ${orderFlow.orderBookImbalance} · Spread ${orderFlow.spreadPct}%`
        : 'Level-2 depth unavailable; weight proportionally redistributed.',
    },
    {
      key: 'riskRewardExecution',
      label: 'Risk-to-Reward & Execution',
      configuredWeight: weights.riskRewardExecution,
      effectiveWeight: effWeights.riskRewardExecution,
      bullishPoints: direction === 'SELL' ? 0 : rrPts,
      bearishPoints: direction === 'BUY' ? 0 : rrPts,
      status: 'ACTIVE',
      evidence: `Net T2 R:R 1:${rewardToRisk} (min 1:${cfg.minRewardToRisk}) · Est. costs ${estimatedChargesPct}%`,
    },
    {
      key: 'newsEventRisk',
      label: 'News & Event Risk',
      configuredWeight: weights.newsEventRisk,
      effectiveWeight: effWeights.newsEventRisk,
      bullishPoints: round2(effWeights.newsEventRisk * bullNewsRatio),
      bearishPoints: round2(effWeights.newsEventRisk * bearNewsRatio),
      status: 'ACTIVE',
      evidence: `${params.newsItems.length} verified headline(s) · Sentiment ${newsEval.sentiment}`,
    },
  ];

  const bullishScore = Math.min(100, Math.round(categoryBreakdown.reduce((s, c) => s + c.bullishPoints, 0)));
  const bearishScore = Math.min(100, Math.round(categoryBreakdown.reduce((s, c) => s + c.bearishPoints, 0)));
  const intradayScore = direction === 'SELL' ? bearishScore : bullishScore;

  // Hard Screener & Compliance Gates (§3, §14, §15, §16, §17)
  const hardGatesTriggered: string[] = [];
  const exclusionReasons: string[] = [];

  if (isStaleData) {
    hardGatesTriggered.push('STALE_DATA_GATE');
    exclusionReasons.push('Market data timestamp exceeds intraday freshness limit (stale-data block).');
  }
  if (cmp < cfg.minPrice) {
    exclusionReasons.push(`Price ₹${cmp} below minimum ₹${cfg.minPrice}.`);
  }
  if (params.marketCapCr !== null && params.marketCapCr < cfg.minMarketCapCr) {
    exclusionReasons.push(`Market cap ₹${params.marketCapCr} Cr below ₹${cfg.minMarketCapCr} Cr.`);
  }
  if (params.avgDailyTradedValueCr !== null && params.avgDailyTradedValueCr < cfg.minAvgDailyTradedValueCr) {
    exclusionReasons.push(`Average daily traded value ₹${params.avgDailyTradedValueCr} Cr below ₹${cfg.minAvgDailyTradedValueCr} Cr.`);
  }
  if (rvol < cfg.minRvol) {
    exclusionReasons.push(`Relative volume ${rvol}x below ${cfg.minRvol}x.`);
  }
  if (technicals.atrPct !== null && (technicals.atrPct < cfg.minAtrPct || technicals.atrPct > cfg.maxAtrPct)) {
    exclusionReasons.push(`ATR% ${technicals.atrPct}% outside ${cfg.minAtrPct}%–${cfg.maxAtrPct}%.`);
  }
  if (orderFlow.spreadPct !== null && orderFlow.spreadPct > cfg.maxSpreadPct) {
    hardGatesTriggered.push('WIDE_SPREAD_GATE');
    exclusionReasons.push(`Bid-ask spread ${orderFlow.spreadPct}% exceeds ${cfg.maxSpreadPct}% limit.`);
  }
  if (rewardToRisk < cfg.minRewardToRisk) {
    hardGatesTriggered.push('LOW_RR_GATE');
    exclusionReasons.push(`Risk-to-reward 1:${rewardToRisk} below minimum 1:${cfg.minRewardToRisk}.`);
  }
  if (cfg.requireIntradayBrokerEligibility && !intradayBrokerEligible) {
    hardGatesTriggered.push('BROKER_INELIGIBLE_GATE');
    exclusionReasons.push('Stock not marked intraday MIS/margin-eligible under liquid F&O filter.');
  }
  if (cfg.excludeNearCircuit && surveillanceFlag !== 'NONE') {
    hardGatesTriggered.push('CIRCUIT_LIMIT_GATE');
    exclusionReasons.push('Stock trading near exchange upper/lower circuit band.');
  }
  if (entryDeviationPct > cfg.maxEntryDeviationPct) {
    hardGatesTriggered.push('ENTRY_DEVIATION_GATE');
    exclusionReasons.push(`Price deviated ${entryDeviationPct}% from planned trigger (max ${cfg.maxEntryDeviationPct}%).`);
  }
  if (newsEval.criticalBlackout) {
    hardGatesTriggered.push('HIGH_IMPACT_NEWS_BLACKOUT');
    exclusionReasons.push(...newsEval.warnings);
  }
  if (direction === 'WAIT') {
    exclusionReasons.push('Bullish and bearish indicators balanced/conflicting without strategy advantage (WAIT).');
  }
  if (intradayScore < cfg.minScore) {
    exclusionReasons.push(`Intraday score ${intradayScore}/100 below configured minimum ${cfg.minScore}/100.`);
  }
  if (rewardT1 <= 0 || (dirSide === 'BUY' && !(target1 > effectiveEntry && effectiveEntry > stopLoss)) || (dirSide === 'SELL' && !(stopLoss > effectiveEntry && effectiveEntry > target1))) {
    hardGatesTriggered.push('INVALID_PRICE_ORDERING');
    exclusionReasons.push('Mathematically invalid Entry/SL/Target ordering.');
  }
  if (schedule.marketStatus === 'OPEN' && !schedule.entryWindowOpen) {
    exclusionReasons.push(`Past broker intraday entry cutoff (${cfg.brokerEntryCutoffIst} IST).`);
  }

  const eligible = exclusionReasons.length === 0 && direction !== 'WAIT';

  const classification: IntradaySetupAnalysis['classification'] =
    hardGatesTriggered.length > 0 || intradayScore < 60
      ? 'REJECTED'
      : intradayScore >= 90
        ? 'EXCELLENT'
        : intradayScore >= 80
          ? 'STRONG'
          : intradayScore >= 70
            ? 'WATCHLIST'
            : 'WEAK';

  const signalStatus: IntradaySignalStatus =
    hardGatesTriggered.includes('ENTRY_DEVIATION_GATE')
      ? 'ENTRY_EXPIRED'
      : eligible && chosenStrategySignal?.triggered
        ? 'ENTRY_TRIGGERED'
        : eligible
          ? 'AWAITING_CONFIRMATION'
          : intradayScore >= 70 && direction !== 'WAIT'
            ? 'WATCHING'
            : 'INVALIDATED';

  const riskTier: 'LOW' | 'MEDIUM' | 'HIGH' =
    (technicals.atrPct ?? 2.5) >= 4 || (params.indiaVix ?? 14) >= 20 || newsEval.warnings.length > 0
      ? 'HIGH'
      : (technicals.atrPct ?? 2.5) <= 2.6 && rewardToRisk >= 2.0
        ? 'LOW'
        : 'MEDIUM';

  // Position sizing preview based on user-defined capital & risk% (§20)
  const cap = params.accountCapitalInr ?? 500_000;
  const riskPct = params.riskPerTradePct ?? 1.0;
  const riskBudget = cap * (riskPct / 100);
  const qtyByRisk = Math.floor(riskBudget / riskPerShare);
  const qtyByCapital = Math.floor(cap / Math.max(1, effectiveEntry));
  const recommendedQuantity = Math.max(0, Math.min(qtyByRisk, qtyByCapital));
  const recommendedCapitalInr = round2(recommendedQuantity * effectiveEntry);

  const conflictingIndicators: string[] = [];
  if (direction === 'BUY' && vwap !== null && cmp < vwap) {
    conflictingIndicators.push(`LTP ₹${cmp} currently below Session VWAP ₹${vwap}.`);
  }
  if (direction === 'SELL' && vwap !== null && cmp > vwap) {
    conflictingIndicators.push(`LTP ₹${cmp} currently above Session VWAP ₹${vwap}.`);
  }
  if (direction === 'BUY' && technicals.rsi14 !== null && technicals.rsi14 > 75) {
    conflictingIndicators.push(`Extended RSI ${technicals.rsi14} (watch for mean-reversion pullbacks; not an auto-sell).`);
  }
  if (direction === 'SELL' && technicals.rsi14 !== null && technicals.rsi14 < 25) {
    conflictingIndicators.push(`Stretched RSI ${technicals.rsi14} (watch for short-covering bounce; not an auto-buy).`);
  }
  if (!fnoAvailable) {
    conflictingIndicators.push('F&O OI/PCR feed unavailable; 5 pts redistributed proportionally.');
  }

  const supportLevels = Array.from(
    new Set(
      [
        vwap,
        technicals.pivots?.s1,
        technicals.pivots?.s2,
        params.volumeProfile.val,
        technicals.ema.ema20,
      ].filter((v): v is number => typeof v === 'number' && v > 0),
    ),
  )
    .sort((a, b) => b - a)
    .slice(0, 4);

  const resistanceLevels = Array.from(
    new Set(
      [
        technicals.pivots?.r1,
        technicals.pivots?.r2,
        params.volumeProfile.vah,
        dayHigh,
      ].filter((v): v is number => typeof v === 'number' && v > 0),
    ),
  )
    .sort((a, b) => a - b)
    .slice(0, 4);

  const fnoConfirmation: IntradayFnoConfirmation = {
    isFnoEligible: params.isFnoEligible,
    status: 'UNAVAILABLE',
    interpretation: 'UNAVAILABLE',
    futuresPrice: null,
    futuresPremiumPct: null,
    oi: null,
    oiChangePct: null,
    pcr: null,
    iv: null,
    redistributedWeight: weights.fnoConfirmation,
    note: 'Live NSE option-chain/futures OI stream is not configured; OI buildup metrics are marked unavailable rather than fabricated.',
  };

  const now = new Date();
  const detailedReasoning: string[] = [
    `Direction: ${direction} · Score ${intradayScore}/100 (Bull ${bullishScore} / Bear ${bearishScore}) · Regime: ${params.marketRegime.replace(/_/g, ' ')}.`,
    chosenStrategySignal
      ? `Primary Strategy (${chosenStrategySignal.strategyName}): ${chosenStrategySignal.reason}`
      : 'No single strategy met full multi-condition confirmation.',
    `VWAP ₹${vwap ?? '—'} · Anchored VWAP ₹${technicals.anchoredVwap ?? '—'} · RVOL ${rvol}x · ADX ${technicals.adx14 ?? '—'} · RSI ${technicals.rsi14 ?? '—'}.`,
    `Targets: T1 ₹${target1}, T2 ₹${target2}, T3 ₹${target3} · SL ₹${stopLoss} · Trail (${cfg.trailingMethod}): ₹${trailingStopLoss} · Est Net T2 Return: ${expectedNetReturnPct}%.`,
  ];

  const invalidationConditions: string[] = [
    dirSide === 'BUY'
      ? `Trade invalidated on break below Stop-Loss ₹${stopLoss}${vwap !== null ? ` or sustained breakdown under VWAP ₹${vwap}` : ''}.`
      : `Trade invalidated on break above Stop-Loss ₹${stopLoss}${vwap !== null ? ` or sustained reclaim above VWAP ₹${vwap}` : ''}.`,
    `Mandatory MIS exit / review before broker square-off deadline (${cfg.brokerSquareOffDeadlineIst} IST); never auto-convert to BTST.`,
  ];

  return {
    symbol: params.symbol,
    ticker: params.ticker,
    exchange: params.exchange,
    companyName: params.companyName,
    sector: params.sector,
    isin: params.isin,
    marketCapCr: params.marketCapCr,
    avgDailyTradedValueCr: params.avgDailyTradedValueCr,
    isFnoEligible: params.isFnoEligible,
    intradayBrokerEligible,
    surveillanceFlag,
    cmp: round2(cmp),
    dayOpen: round2(dayOpen),
    dayHigh: round2(dayHigh),
    dayLow: round2(dayLow),
    prevClose: round2(prevClose),
    dayChangePct: round2(params.dayChangePct),
    gapPct,
    direction,
    primaryStrategy: chosenStrategySignal?.strategyId ?? 'NONE',
    primaryStrategyLabel: chosenStrategySignal?.strategyName ?? 'No Active Strategy Trigger',
    strategySignals,
    marketRegime: params.marketRegime,
    eligible,
    classification,
    signalStatus,
    executionStatus: 'PAPER_ONLY',
    entryPrice: effectiveEntry,
    entryRange,
    entryDeviationPct,
    target1,
    target2,
    target3,
    stopLoss,
    trailingStopLoss,
    trailingMethod: cfg.trailingMethod,
    supportLevels,
    resistanceLevels,
    expectedGrossReturnPct,
    expectedNetReturnPct,
    estimatedChargesPct,
    rewardToRisk,
    bullishScore,
    bearishScore,
    intradayScore,
    riskTier,
    recommendedQuantity,
    recommendedCapitalInr,
    categoryBreakdown,
    hardGatesTriggered,
    exclusionReasons,
    conflictingIndicators,
    technicals,
    multiTimeframe: params.multiTimeframe,
    patterns,
    volumeProfile: params.volumeProfile,
    orderFlow,
    marketDepth: params.marketDepth,
    fnoConfirmation,
    newsEvents: {
      items: params.newsItems,
      sentiment: newsEval.sentiment,
      highImpactRestriction: newsEval.criticalBlackout,
      warnings: newsEval.warnings,
    },
    marketSentimentSummary: `Benchmark ${params.benchmarkDayChangePct ?? 'N/A'}% · VIX ${params.indiaVix ?? 'N/A'} · Regime ${params.marketRegime}`,
    sectorSentimentSummary: `${params.sector} (${params.sectorDayChangePct ?? 'N/A'}%) · Outperforming: ${params.sectorOutperforming ? 'Yes' : 'No'}`,
    entryConfirmationNotes: chosenStrategySignal
      ? [
          chosenStrategySignal.reason,
          `5m/15m entry confirmation within ±${cfg.maxEntryDeviationPct}% deviation guard (${entryDeviationPct}% actual).`,
        ]
      : ['Waiting for strategy entry trigger and VWAP/volume alignment.'],
    invalidationConditions,
    detailedReasoning,
    candles: params.candles.slice(-90),
    intradayCandles: params.intradayCandles.slice(-90),
    signalGeneratedAtIst: formatIstTimestamp(now),
    signalExpiresAtIst: addMinutesIst(now, 30),
    dataSource: params.dataSource,
    dataTimestamp: params.dataTimestamp,
    lastUpdatedIst: formatIstTimestamp(new Date(params.dataTimestamp)),
    isStaleData,
  };
}
