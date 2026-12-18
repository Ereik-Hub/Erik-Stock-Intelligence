import type { Candle, Exchange, MarketDepthSnapshot, VerifiedNewsItem } from './types.js';

export type BtstTimeframeId = '1wk' | '1d' | '1h' | '30m' | '15m' | '5m';

export interface BtstScreenerConfig {
  universeMode: 'NIFTY_500_FNO' | 'NSE_ALL' | 'BSE_ALL' | 'ALL';
  minPrice: number; // default ₹50
  minMarketCapCr: number; // default ₹1,000 Cr
  minAvgDailyTradedValueCr: number; // default ₹20 Cr
  minRvol: number; // default 1.5x
  minDailyMovePct: number; // default +0.5%
  maxDailyMovePct: number; // default +4.0%
  minAtrPct: number; // default 1.5%
  maxAtrPct: number; // default 5.0%
  maxSpreadPct: number; // default 0.15%
  minRewardToRisk: number; // default 1.5 (1:1.5)
  preferredRewardToRisk: number; // default 2.0 (1:2)
  minScore: number; // default 80/100
  minClpPct: number; // default 80%
  requireBrokerEligibility: boolean; // default true
  excludeSurveillanceOrCircuit: boolean; // default true
  sector: string; // 'ALL' or sector name
  patternFilter: string; // 'ALL' or pattern id
  riskFilter: 'ALL' | 'LOW' | 'MEDIUM' | 'HIGH';
  query: string;
}

export const DEFAULT_BTST_SCREENER_CONFIG: BtstScreenerConfig = {
  universeMode: 'NIFTY_500_FNO',
  minPrice: 50,
  minMarketCapCr: 1000,
  minAvgDailyTradedValueCr: 20,
  minRvol: 1.5,
  minDailyMovePct: 0.5,
  maxDailyMovePct: 4.0,
  minAtrPct: 1.5,
  maxAtrPct: 5.0,
  maxSpreadPct: 0.15,
  minRewardToRisk: 1.5,
  preferredRewardToRisk: 2.0,
  minScore: 80,
  minClpPct: 80,
  requireBrokerEligibility: true,
  excludeSurveillanceOrCircuit: true,
  sector: 'ALL',
  patternFilter: 'ALL',
  riskFilter: 'ALL',
  query: '',
};

export interface BtstScoreWeights {
  priceActionBreakout: number; // 20
  volumeDelivery: number; // 15
  trendEmaAlignment: number; // 15
  momentumIndicators: number; // 10
  marketSectorStrength: number; // 10
  fnoPositioning: number; // 10
  closingStrengthVwap: number; // 10
  newsOvernightRisk: number; // 5
  rewardToRiskRatio: number; // 5
}

export const DEFAULT_BTST_WEIGHTS: BtstScoreWeights = {
  priceActionBreakout: 20,
  volumeDelivery: 15,
  trendEmaAlignment: 15,
  momentumIndicators: 10,
  marketSectorStrength: 10,
  fnoPositioning: 10,
  closingStrengthVwap: 10,
  newsOvernightRisk: 5,
  rewardToRiskRatio: 5,
};

export interface BtstTechnicalProfile {
  latestClose: number;
  sma: {
    sma20: number | null;
    sma50: number | null;
    sma200: number | null;
  };
  ema: {
    ema5: number | null;
    ema9: number | null;
    ema20: number | null;
    ema50: number | null;
    ema200: number | null;
  };
  rsi14: number | null;
  macd: {
    macdLine: number | null;
    signalLine: number | null;
    histogram: number | null;
    prevHistogram: number | null;
    bullishCrossover: boolean;
  };
  adx14: number | null;
  plusDI: number | null;
  minusDI: number | null;
  vwap: number | null;
  supertrend: {
    value: number | null;
    direction: 'BULLISH' | 'BEARISH' | null;
  };
  bollinger: {
    upper: number | null;
    middle: number | null;
    lower: number | null;
    bandwidthPct: number | null;
    squeeze: boolean;
  };
  atr14: number | null;
  atrPct: number | null;
  obv: number | null;
  obvRising: boolean;
  mfi14: number | null;
  cmf20: number | null;
  stochRsi: {
    k: number | null;
    d: number | null;
  };
  volumeMa10: number | null;
  volumeMa20: number | null;
  rvol: number | null;
  intradayCumRvol: number | null;
  last15mVolRatio: number | null;
  last30mVolRatio: number | null;
  standardPivots: {
    p: number;
    r1: number;
    r2: number;
    r3: number;
    s1: number;
    s2: number;
    s3: number;
  };
  cpr: {
    pivot: number;
    bc: number;
    tc: number;
    widthPct: number;
    narrow: boolean;
  };
  rsVsNiftyPct: number | null;
  rsVsSectorPct: number | null;
  clpPct: number | null;
  bullishChecks: {
    priceAboveEmaStack: boolean; // Price > 9 EMA > 20 EMA > 50 EMA
    above200Ema: boolean;
    rsi55to70: boolean;
    adxAbove20: boolean;
    plusDiAboveMinusDi: boolean;
    bullishMacd: boolean;
    aboveVwap: boolean;
    bullishSupertrend: boolean;
    risingObv: boolean;
    positiveCmf: boolean;
    increasingRvol: boolean;
  };
  warmupWarnings: string[];
  candleCompleteness: {
    dailyCompleted: boolean;
    intradayCompleted: boolean;
    asOfIst: string;
  };
}

export interface BtstTimeframeSignal {
  timeframe: BtstTimeframeId;
  label: string;
  role: 'Trend' | 'Momentum' | 'Entry & SL';
  candleState: 'COMPLETED' | 'LIVE_INCOMPLETE' | 'UNAVAILABLE';
  candleCount: number;
  close: number | null;
  ema9: number | null;
  ema20: number | null;
  rsi14: number | null;
  vwap: number | null;
  stance: 'BULLISH' | 'NEUTRAL' | 'BEARISH' | 'UNAVAILABLE';
  summary: string;
}

export type BtstChartPatternId =
  | 'RESISTANCE_BREAKOUT'
  | 'SUPPORT_RETEST'
  | 'PDH_BREAKOUT'
  | 'HIGH_20D_BREAKOUT'
  | 'HIGH_52W_BREAKOUT'
  | 'BULL_FLAG'
  | 'ASCENDING_TRIANGLE'
  | 'CUP_AND_HANDLE'
  | 'DOUBLE_BOTTOM'
  | 'INVERSE_HEAD_SHOULDERS'
  | 'INSIDE_BAR_BREAKOUT'
  | 'NR4_NR7_BREAKOUT'
  | 'BB_SQUEEZE'
  | 'OPENING_RANGE_BREAKOUT'
  | 'EMA_PULLBACK_CONTINUATION'
  | 'HH_HL_FORMATION'
  | 'VOLUME_CONSOLIDATION_BREAKOUT';

export interface BtstChartPatternMatch {
  id: BtstChartPatternId;
  name: string;
  formationPeriodBars: number;
  startIso: string;
  endIso: string;
  startTimestamp: number;
  endTimestamp: number;
  supportLevel: number;
  resistanceLevel: number;
  breakoutPrice: number;
  volumeConfirmed: boolean;
  retestConfirmed: boolean;
  qualityScore: number; // 0-100
  invalidationLevel: number;
  measuredTarget: number;
  status: 'BREAKOUT_CONFIRMED' | 'RETEST_HOLD' | 'FORMING';
}

export type BtstCandlestickPatternId =
  | 'BULLISH_ENGULFING'
  | 'HAMMER'
  | 'INVERTED_HAMMER'
  | 'MORNING_STAR'
  | 'BULLISH_MARUBOZU'
  | 'THREE_WHITE_SOLDIERS'
  | 'PIERCING_PATTERN'
  | 'DRAGONFLY_DOJI'
  | 'BULLISH_HARAMI'
  | 'STRONG_BREAKOUT_CANDLE';

export interface BtstCandlestickMatch {
  id: BtstCandlestickPatternId;
  name: string;
  isoDate: string;
  timestamp: number;
  bodyPct: number;
  upperWickPct: number;
  lowerWickPct: number;
  clpPct: number | null;
  priorTrend: 'UPTREND' | 'DOWNTREND' | 'SIDEWAYS';
  volumeRatio: number;
  qualityScore: number;
}

export interface BtstCategoryScore {
  key: keyof BtstScoreWeights;
  label: string;
  baseWeight: number;
  effectiveWeight: number;
  pointsAwarded: number;
  pointsDeducted: number;
  netScore: number;
  available: boolean;
  rationale: string;
}

export interface BtstSetupAnalysis {
  rank?: number;
  symbol: string;
  ticker: string;
  exchange: Exchange;
  companyName: string;
  sector: string;
  industry: string;
  isin: string;
  cmp: number;
  changePct: number;
  marketCapCr: number | null;
  avgDailyTradedValueCr: number;
  entryRange: {
    low: number;
    ideal: number;
    high: number;
  };
  target1: number;
  target2: number;
  target3: number;
  stopLoss: number;
  invalidationLevel: number;
  supportLevels: number[];
  resistanceLevels: number[];
  expectedGrossReturnPct: number;
  expectedNetReturnPct: number;
  estimatedChargesPct: number;
  rewardToRisk: number;
  btstScore: number; // 0-100
  classification: 'EXCELLENT' | 'STRONG' | 'WATCHLIST' | 'WEAK' | 'REJECTED';
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  signal: 'STRONG_BUY' | 'BUY' | 'WATCHLIST' | 'AVOID' | 'BLOCKED';
  eligible: boolean;
  exclusionReasons: string[];
  hardGatesTriggered: string[];
  categoryBreakdown: BtstCategoryScore[];
  fnoWeightRedistributed: boolean;
  marketSentimentSummary: string;
  sectorSentimentSummary: string;
  setupReasoning: string[];
  overnightRiskAssessment: string[];
  invalidationConditions: string[];
  technicals: BtstTechnicalProfile;
  multiTimeframe: BtstTimeframeSignal[];
  chartPatterns: BtstChartPatternMatch[];
  candlestickPatterns: BtstCandlestickMatch[];
  volumeDelivery: {
    rvol: number | null;
    intradayCumRvol: number | null;
    last15mVolRatio: number | null;
    last30mVolRatio: number | null;
    obvRising: boolean;
    volumePriceDivergence: 'POSITIVE' | 'BEARISH_DIVERGENCE' | 'NEUTRAL';
    spreadPct: number | null;
    depthAvailable: boolean;
    buyingPressurePct: number | null;
    deliveryPct: number | null;
    deliveryQty: number | null;
    deliveryTrend: string;
    deliveryStatus: string;
  };
  fnoMetrics: {
    isFnoEligible: boolean | null;
    feedStatus: 'AVAILABLE' | 'UNAVAILABLE_UNCONFIGURED';
    notice: string;
    oiChangePct: number | null;
    pcr: number | null;
    longBuildupDetected: boolean | null;
  };
  newsAndEvents: {
    items: VerifiedNewsItem[];
    eventTags: string[];
    overnightEventRisk: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    blackoutFlag: boolean;
    negativeShockFlag: boolean;
  };
  dataSource: string;
  dataTimestamp: string;
  lastUpdatedIst: string;
  staleDetected: boolean;
  marketDepth: MarketDepthSnapshot | null;
  candlesDaily?: Candle[];
}

export interface BtstScheduleSlotStatus {
  id: '09:15' | '12:00' | '14:30' | '15:00' | '15:15' | '15:25' | 'POST_MARKET' | 'NEXT_PREOPEN';
  timeIst: string;
  label: string;
  purpose: string;
  active: boolean;
  completedToday: boolean;
}

export interface BtstScheduleState {
  istNow: string;
  istTimeShort: string;
  marketStatus: 'PRE_OPEN' | 'OPEN' | 'POST_MARKET' | 'CLOSED_WEEKEND' | 'CLOSED_HOLIDAY';
  isHoliday: boolean;
  holidayName: string | null;
  currentOrNextSlot: BtstScheduleSlotStatus['id'];
  slots: BtstScheduleSlotStatus[];
  note: string;
}

export interface BtstProviderStatus {
  name: string;
  role: string;
  status: 'CONNECTED' | 'READY' | 'UNCONFIGURED' | 'DEGRADED';
  detail: string;
}

export interface BtstMarketSentimentResponse {
  indiaVix: { value: number | null; changePct: number | null; regime: string };
  nifty50: { price: number | null; changePct: number | null; trendVs20Ema: string };
  niftyBank: { price: number | null; changePct: number | null };
  nifty500: { price: number | null; changePct: number | null };
  sensex: { price: number | null; changePct: number | null };
  globalCues: Array<{ symbol: string; name: string; price: number | null; changePct: number | null }>;
  sectorRankings: Array<{ sector: string; change1D: number | null; change1W: number | null; rsVsNifty: number | null }>;
  fiiDii: {
    asOfDate: string;
    fiiNetCashCr: string;
    diiNetCashCr: string;
    summary: string;
  } | null;
  regime: 'RISK_ON' | 'NEUTRAL' | 'RISK_OFF';
  btstFavorable: boolean;
  guidance: string;
  schedule: BtstScheduleState;
  providers: BtstProviderStatus[];
  fetchedAt: string;
}

export interface BtstScanResponse {
  totalIndexed: number;
  matchedUniverseCount: number;
  scannedCount: number;
  qualifiedCount: number;
  offset: number;
  nextOffset: number | null;
  items: BtstSetupAnalysis[];
  rejectedSummary: Array<{ symbol: string; ticker: string; btstScore: number; reasons: string[] }>;
  sentimentRegime: 'RISK_ON' | 'NEUTRAL' | 'RISK_OFF';
  indiaVix: number | null;
  schedule: BtstScheduleState;
  evaluatedAt: string;
  evaluatedAtIst: string;
}

export interface BtstGapStressInput {
  accountCapitalInr: number;
  riskPerTradePct: number;
  entryPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  overnightGapStressPct: number; // e.g. 5 or 7% adverse gap
  maxSingleStockPct: number; // default 15%
  maxBtstPortfolioPct: number; // default 40%
  existingBtstExposureInr: number;
}

export interface BtstGapStressResult {
  recommendedShares: number;
  positionValueInr: number;
  positionAllocationPct: number;
  normalStopLossInr: number;
  stressedGapLossInr: number;
  stressedGapPctOfCapital: number;
  totalProjectedBtstExposurePct: number;
  estimatedRoundTripChargesInr: number;
  estimatedDpChargeInr: number;
  netTargetPnlInr: number;
  advisories: string[];
  gateStatus: 'PASS' | 'CAUTION' | 'REJECTED';
}

export interface BtstSectorStrength {
  sector: string;
  change1D: number | null;
  change1W: number | null;
  rsVsNifty: number | null;
}

export type BtstScanRow = BtstSetupAnalysis;

export interface BtstExitPositionInput {
  id: string;
  symbol: string;
  ticker: string;
  entryPrice: number;
  cmp: number;
  target1: number;
  target2: number;
  target3?: number;
  stopLoss: number;
  vwap: number | null;
  quantity?: number;
}

export interface BtstExitMonitorItem {
  id: string;
  symbol: string;
  ticker: string;
  entryPrice: number;
  cmp: number;
  target1: number;
  target2: number;
  stopLoss: number;
  vwap: number | null;
  pnlPct: number;
  action: 'BOOK_PROFIT_GAP_UP' | 'EXIT_STOP_LOSS' | 'TRAIL_STOP_TO_COST' | 'EXIT_VWAP_BREAK' | 'HOLD_FOR_TARGET2' | 'TIME_EXIT_REVIEW';
  severity: 'HIGH' | 'MEDIUM' | 'INFO';
  message: string;
  dedupeKey: string;
  evaluatedAtIst: string;
}

export interface BtstBacktestRequest {
  symbol: string;
  range?: '2y' | '3y' | '5y';
  initialCapital: number;
  minClpPct: number;
  minRvol: number;
  stopLossPct: number;
  targetPct: number;
  maxGapFilterPct: number;
  slippageBps: number;
}

export interface BtstBacktestTrade {
  entryDate: string;
  exitDate: string;
  entryPrice: number;
  nextOpenPrice: number;
  exitPrice: number;
  overnightGapPct: number;
  shares: number;
  grossPnlInr: number;
  chargesInr: number;
  netPnlInr: number;
  returnPct: number;
  exitReason: 'GAP_UP_TARGET' | 'NEXT_DAY_TARGET' | 'GAP_DOWN_SL' | 'NEXT_DAY_SL' | 'EOD_CLOSE';
  regime: 'BULL' | 'SIDEWAYS' | 'HIGH_VOL';
}

export interface BtstBacktestResult {
  symbol: string;
  windowLabel: string;
  totalTrades: number;
  winRatePct: number;
  avgReturnPct: number;
  cagrPct: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  profitFactor: number;
  expectancyInr: number;
  worstOvernightGapPct: number;
  bestOvernightGapPct: number;
  totalChargesPaidInr: number;
  finalCapitalInr: number;
  equityCurve: Array<{ date: string; equity: number; drawdownPct: number }>;
  gapBuckets: Array<{ bucket: string; count: number; avgNetPct: number }>;
  regimeBreakdown: Array<{ regime: string; trades: number; winRatePct: number; netPnlInr: number }>;
  monthlyReturns: Array<{ month: string; trades: number; returnPct: number; netPnlInr: number }>;
  yearlyReturns: Array<{ year: string; trades: number; returnPct: number; netPnlInr: number }>;
  trades: BtstBacktestTrade[];
  biasWarnings: string[];
  dataTimestamp: string;
}
