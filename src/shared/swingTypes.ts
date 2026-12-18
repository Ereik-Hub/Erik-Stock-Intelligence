import type {
  Candle,
  Exchange,
  FundamentalMetrics,
  MarketDepthSnapshot,
  QuoteSnapshot,
  VerifiedNewsItem,
} from './types.js';

export type SwingHoldingCategory = 'SHORT_SWING' | 'MEDIUM_SWING' | 'EXTENDED_SWING';

export type SwingHoldingBucketLabel =
  | '2–5 trading days'
  | '5–10 trading days'
  | '10–15 trading days'
  | '15–30 trading days';

export type SwingTimeframeId = '1mo' | '1wk' | '1d' | '4h' | '1h' | '30m' | '15m';

export type SwingMarketRegimeId =
  | 'STRONG_BULLISH'
  | 'MODERATE_BULLISH'
  | 'BEARISH'
  | 'RANGE_BOUND'
  | 'ACCUMULATION'
  | 'DISTRIBUTION'
  | 'HIGH_VOLATILITY'
  | 'LOW_VOLATILITY'
  | 'CORRECTION'
  | 'RECOVERY';

export type SwingStrategyId =
  | 'BREAKOUT_TRADING'
  | 'BREAKOUT_RETEST'
  | 'EMA_PULLBACK'
  | 'FIBONACCI_PULLBACK'
  | 'VCP'
  | 'CUP_AND_HANDLE'
  | 'BULL_FLAG_PENNANT'
  | 'DOUBLE_BOTTOM_REVERSAL'
  | 'SECTOR_ROTATION_MOMENTUM'
  | 'DARVAS_BOX'
  | 'DONCHIAN_BREAKOUT'
  | 'BB_KELTNER_SQUEEZE'
  | 'EARNINGS_MOMENTUM'
  | 'RS_LEADERSHIP';

export const SWING_STRATEGY_LABELS: Record<SwingStrategyId, string> = {
  BREAKOUT_TRADING: 'Strategy A · Breakout Trading',
  BREAKOUT_RETEST: 'Strategy B · Breakout & Retest',
  EMA_PULLBACK: 'Strategy C · EMA Pullback',
  FIBONACCI_PULLBACK: 'Strategy D · Fibonacci Pullback',
  VCP: 'Strategy E · Volatility Contraction (VCP)',
  CUP_AND_HANDLE: 'Strategy F · Cup & Handle',
  BULL_FLAG_PENNANT: 'Strategy G · Bull Flag & Pennant',
  DOUBLE_BOTTOM_REVERSAL: 'Strategy H · Double Bottom & Reversal',
  SECTOR_ROTATION_MOMENTUM: 'Strategy I · Sector Rotation Momentum',
  DARVAS_BOX: 'Strategy J · Darvas Box Breakout',
  DONCHIAN_BREAKOUT: 'Strategy K · Donchian Channel Breakout',
  BB_KELTNER_SQUEEZE: 'Strategy L · BB & Keltner Squeeze',
  EARNINGS_MOMENTUM: 'Strategy M · Earnings Momentum',
  RS_LEADERSHIP: 'Strategy N · Relative Strength Leadership',
};

export type SwingBullishPatternId =
  | 'CUP_AND_HANDLE'
  | 'DOUBLE_BOTTOM'
  | 'TRIPLE_BOTTOM'
  | 'INVERSE_HEAD_SHOULDERS'
  | 'ASCENDING_TRIANGLE'
  | 'SYMMETRICAL_TRIANGLE'
  | 'BULL_FLAG'
  | 'BULL_PENNANT'
  | 'FALLING_WEDGE'
  | 'ROUNDING_BOTTOM'
  | 'VCP'
  | 'DARVAS_BOX'
  | 'RECTANGLE_BREAKOUT'
  | 'CHANNEL_BREAKOUT'
  | 'BASE_BREAKOUT'
  | 'HH_HL_FORMATION';

export type SwingBearishPatternId =
  | 'DOUBLE_TOP'
  | 'HEAD_AND_SHOULDERS'
  | 'RISING_WEDGE'
  | 'LH_LL_FORMATION'
  | 'SUPPORT_BREAKDOWN'
  | 'FAILED_BREAKOUT'
  | 'DISTRIBUTION_PATTERN';

export type SwingChartPatternId = SwingBullishPatternId | SwingBearishPatternId;

export type SwingCandlestickId =
  | 'BULLISH_ENGULFING'
  | 'HAMMER'
  | 'INVERTED_HAMMER'
  | 'MORNING_STAR'
  | 'BULLISH_HARAMI'
  | 'THREE_WHITE_SOLDIERS'
  | 'PIERCING_PATTERN'
  | 'BULLISH_MARUBOZU'
  | 'DRAGONFLY_DOJI'
  | 'INSIDE_BAR_BREAKOUT'
  | 'TWEEZER_BOTTOM'
  | 'BEARISH_ENGULFING'
  | 'SHOOTING_STAR'
  | 'EVENING_STAR'
  | 'DARK_CLOUD_COVER';

export interface SwingScreenerConfig {
  universeMode: 'NIFTY_500' | 'NSE_ALL' | 'BSE_ALL' | 'ALL';
  minPrice: number; // default ₹50
  minMarketCapCr: number; // default ₹1,000 Cr
  minAvgDailyTradedValueCr: number; // default ₹10 Cr
  minBreakoutRvol: number; // default 1.5x
  minAtrPct: number; // default 1.5%
  maxAtrPct: number; // default 6.0%
  minRewardToRisk: number; // default 1.5 (1:1.5)
  preferredRewardToRisk: number; // default 2.0 (1:2)
  minSwingScore: number; // default 80/100
  minTechnicalScore: number; // default 0
  minFundamentalScore: number; // default 0
  minExpectedReturnPct: number; // default 0
  holdingCategory: 'ALL' | SwingHoldingCategory;
  strategyFilter: 'ALL' | SwingStrategyId;
  sector: string; // 'ALL' or sector name
  marketCapTier: 'ALL' | 'LARGE_20K' | 'MID_5K_20K' | 'SMALL_1K_5K';
  newsRiskFilter: 'ALL' | 'LOW' | 'MEDIUM' | 'HIGH';
  liquidityFilter: 'ALL' | 'HIGH_25CR' | 'STANDARD_10CR';
  excludeSurveillanceAndRestricted: boolean;
  requireDeliveryConfirmWhenAvailable: boolean;
  allowLeveragedShortDerivatives: boolean; // MUST remain false by default (§22)
  fibLevelsPct: number[]; // default [23.6, 38.2, 50, 61.8, 78.6]
  donchianShortPeriod: number; // default 20
  donchianLongPeriod: number; // default 55
  query: string;
}

export const DEFAULT_SWING_SCREENER_CONFIG: SwingScreenerConfig = {
  universeMode: 'NIFTY_500',
  minPrice: 50,
  minMarketCapCr: 1000,
  minAvgDailyTradedValueCr: 10,
  minBreakoutRvol: 1.5,
  minAtrPct: 1.5,
  maxAtrPct: 6.0,
  minRewardToRisk: 1.5,
  preferredRewardToRisk: 2.0,
  minSwingScore: 80,
  minTechnicalScore: 0,
  minFundamentalScore: 0,
  minExpectedReturnPct: 0,
  holdingCategory: 'ALL',
  strategyFilter: 'ALL',
  sector: 'ALL',
  marketCapTier: 'ALL',
  newsRiskFilter: 'ALL',
  liquidityFilter: 'ALL',
  excludeSurveillanceAndRestricted: true,
  requireDeliveryConfirmWhenAvailable: false,
  allowLeveragedShortDerivatives: false,
  fibLevelsPct: [23.6, 38.2, 50, 61.8, 78.6],
  donchianShortPeriod: 20,
  donchianLongPeriod: 55,
  query: '',
};

export interface SwingScoreWeights {
  priceActionPatterns: number; // 20
  trendMultiTimeframe: number; // 15
  fundamentalQuality: number; // 15
  volumeDelivery: number; // 10
  relativeStrengthSector: number; // 10
  momentumIndicators: number; // 10
  marketRegimeSentiment: number; // 5
  institutionalFno: number; // 5
  rewardToRiskStructure: number; // 5
  newsCorporateEvents: number; // 5
}

export const DEFAULT_SWING_WEIGHTS: SwingScoreWeights = {
  priceActionPatterns: 20,
  trendMultiTimeframe: 15,
  fundamentalQuality: 15,
  volumeDelivery: 10,
  relativeStrengthSector: 10,
  momentumIndicators: 10,
  marketRegimeSentiment: 5,
  institutionalFno: 5,
  rewardToRiskStructure: 5,
  newsCorporateEvents: 5,
};

export interface SwingTechnicalProfile {
  latestClose: number;
  ema: {
    ema5: number | null;
    ema9: number | null;
    ema13: number | null;
    ema20: number | null;
    ema50: number | null;
    ema100: number | null;
    ema200: number | null;
  };
  sma: {
    sma20: number | null;
    sma50: number | null;
    sma100: number | null;
    sma200: number | null;
  };
  rsi14: number | null;
  macd: {
    macdLine: number | null;
    signalLine: number | null;
    histogram: number | null;
    prevHistogram: number | null;
    bullishCrossover: boolean;
    improvingHistogram: boolean;
  };
  adx14: number | null;
  plusDI: number | null;
  minusDI: number | null;
  atr14: number | null;
  atrPct: number | null;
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
  keltner: {
    upper: number | null;
    middle: number | null;
    lower: number | null;
    squeezeOn: boolean;
  };
  ichimoku: {
    tenkan: number | null;
    kijun: number | null;
    senkouA: number | null;
    senkouB: number | null;
    aboveCloud: boolean;
  };
  stochRsi: {
    k: number | null;
    d: number | null;
  };
  obv: number | null;
  obvRising: boolean;
  mfi14: number | null;
  cmf20: number | null;
  roc10: number | null;
  roc20: number | null;
  donchian20: {
    upper: number | null;
    middle: number | null;
    lower: number | null;
  };
  donchian55: {
    upper: number | null;
    middle: number | null;
    lower: number | null;
  };
  anchoredVwap: {
    value: number | null;
    anchorDate: string | null;
    anchorReason: string;
  };
  fibonacci: {
    swingHigh: number;
    swingLow: number;
    retracements: Array<{ pct: number; price: number }>;
    ext1272: number;
    ext1618: number;
  };
  weeklyPivots: {
    p: number;
    r1: number;
    r2: number;
    s1: number;
    s2: number;
  };
  monthlyPivots: {
    p: number;
    r1: number;
    r2: number;
    s1: number;
    s2: number;
  };
  historicalVolatilityPct: number | null;
  volumeProfile: {
    sourceKind: 'CANDLE_APPROXIMATED' | 'UNAVAILABLE';
    poc: number | null;
    vah: number | null;
    val: number | null;
    note: string;
  };
  volumeMa10: number | null;
  volumeMa20: number | null;
  rvol: number | null;
  higherHighsHigherLows: boolean;
  volumePriceDivergence: 'BULLISH_ACCUMULATION' | 'BEARISH_DISTRIBUTION' | 'NEUTRAL';
  returnsHorizon: {
    w1Pct: number | null;
    w2Pct: number | null;
    m1Pct: number | null;
    m3Pct: number | null;
    m6Pct: number | null;
    m12Pct: number | null;
  };
  rsVsNifty: {
    w1: number | null;
    w2: number | null;
    m1: number | null;
    m3: number | null;
    m6: number | null;
    m12: number | null;
  };
  rsVsSector: {
    w1: number | null;
    m1: number | null;
    m3: number | null;
  };
  bullishConditions: {
    aboveEma20: boolean;
    ema20Above50: boolean;
    ema50Above200: boolean;
    rsi50to70: boolean;
    adxAbove20: boolean;
    macdBullish: boolean;
    supertrendBullish: boolean;
    obvRising: boolean;
    positiveCmf: boolean;
    mfiAbove50: boolean;
    hhHlStructure: boolean;
    outperformingNifty: boolean;
  };
  warmupWarnings: string[];
}

export interface SwingTimeframeSnapshot {
  timeframe: SwingTimeframeId;
  label: string;
  responsibility: string;
  candleState: 'COMPLETED' | 'LIVE_INCOMPLETE' | 'UNAVAILABLE';
  candleCount: number;
  close: number | null;
  ema20: number | null;
  ema50: number | null;
  rsi14: number | null;
  supertrend: 'BULLISH' | 'BEARISH' | null;
  stance: 'BULLISH' | 'NEUTRAL' | 'BEARISH' | 'UNAVAILABLE';
  summary: string;
}

export interface SwingChartPatternMatch {
  id: SwingChartPatternId;
  name: string;
  direction: 'BULLISH' | 'BEARISH_RISK';
  formationDays: number;
  startIso: string;
  endIso: string;
  startTimestamp: number;
  endTimestamp: number;
  supportLevel: number;
  resistanceLevel: number;
  breakoutLevel: number;
  targetProjection: number;
  riskLevel: number;
  volumeConfirmed: boolean;
  qualityScore: number; // 0-100
  status: 'BREAKOUT_CONFIRMED' | 'RETEST_HOLD' | 'FORMING' | 'BREAKDOWN_RISK';
}

export interface SwingCandlestickMatch {
  id: SwingCandlestickId;
  name: string;
  polarity: 'BULLISH' | 'BEARISH_RISK';
  isoDate: string;
  timestamp: number;
  bodyPct: number;
  upperWickPct: number;
  lowerWickPct: number;
  priorTrend: 'UPTREND' | 'DOWNTREND' | 'SIDEWAYS';
  nearKeyLevel: boolean;
  volumeRatio: number;
  qualityScore: number;
}

export interface SwingStrategyEvaluation {
  strategyId: SwingStrategyId;
  name: string;
  category: 'MOMENTUM' | 'BREAKOUT' | 'PULLBACK' | 'REVERSAL' | 'ROTATION' | 'FUNDAMENTAL_CATALYST';
  triggered: boolean;
  regimePreferred: boolean;
  confidenceScore: number; // 0-100 deterministic fit
  suggestedHolding: SwingHoldingCategory;
  entryTriggerPrice: number | null;
  invalidationPrice: number | null;
  rationale: string;
  conflictingNotes: string[];
}

export interface SwingFundamentalAssessment {
  sectorClassification: 'FINANCIALS' | 'INDUSTRIAL_CORPORATE';
  scoreOutOf100: number;
  availableFieldsCount: number;
  totalChecks: number;
  passedChecks: Array<{ label: string; value: string; benchmark: string }>;
  failedChecks: Array<{ label: string; value: string; benchmark: string }>;
  unavailableChecks: string[];
  governanceRiskFlag: boolean;
  governanceNotes: string[];
  ownershipDisclosures: {
    promoterHoldingPct: number | null;
    institutionalHoldingPct: number | null;
    promoterPledgePct: number | null;
    recentInsiderSummary: string | null;
    publicationTimestamp: string | null;
    statusNote: string;
  };
  metrics: FundamentalMetrics;
}

export interface SwingCategoryScore {
  key: keyof SwingScoreWeights;
  label: string;
  baseMaxWeight: number;
  effectiveWeight: number;
  rawScore: number;
  deductedPoints: number;
  netScore: number;
  available: boolean;
  unavailableReason?: string;
  rationale: string;
}

export interface SwingCorporateEventItem {
  title: string;
  category:
    | 'RESULTS'
    | 'CORPORATE_ACTION'
    | 'ORDER_EXPANSION'
    | 'REGULATORY_POLICY'
    | 'INSIDER_PROMOTER'
    | 'NEWS';
  sentiment: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL' | 'UNCERTAIN';
  eventDate: string;
  withinHoldingWindow: boolean;
  highImpactFlag: boolean;
  sourceName: string;
  url: string;
}

export interface SwingMarketRegimeSummary {
  regime: SwingMarketRegimeId;
  label: string;
  breadthProxy: {
    nifty50Above50Ema: boolean | null;
    nifty50Above200Ema: boolean | null;
    nifty50Adx: number | null;
    indiaVix: number | null;
    nifty1MChangePct: number | null;
    nifty500ChangePct: number | null;
    sectorBreadthPctPositive: number | null;
    sampleAbove50EmaPct: number | null;
    sampleAbove200EmaPct: number | null;
    advanceDeclineRatio: number | null;
    new52wHighsCount: number | null;
    new52wLowsCount: number | null;
  };
  recommendedStrategies: SwingStrategyId[];
  avoidStrategies: SwingStrategyId[];
  guidance: string;
}

export interface SwingScheduleSlotStatus {
  id:
    | '09:00'
    | '09:30'
    | '11:00'
    | '13:00'
    | '15:00'
    | 'POST_CLOSE'
    | 'DELIVERY_REPORT'
    | 'WEEKLY_CLOSE'
    | 'MONTHLY_CLOSE';
  timeIst: string;
  label: string;
  purpose: string;
  active: boolean;
  completedToday: boolean;
}

export interface SwingScheduleState {
  istNow: string;
  istTimeShort: string;
  marketStatus: 'PRE_OPEN' | 'OPEN' | 'POST_MARKET' | 'CLOSED_WEEKEND' | 'CLOSED_HOLIDAY';
  isHoliday: boolean;
  holidayName: string | null;
  currentSlot: SwingScheduleSlotStatus['id'];
  slots: SwingScheduleSlotStatus[];
  note: string;
}

export interface SwingSetupAnalysis {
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
  marketCapTier: 'LARGE' | 'MID' | 'SMALL' | 'MICRO_OR_UNKNOWN';
  avgDailyTradedValueCr: number;
  isFnoEligible: boolean | null;

  swingScore: number; // 0-100 uncalibrated
  technicalScore: number; // 0-100 normalized
  fundamentalScore: number; // 0-100 normalized
  isCalibratedProbability: false;
  classification:
    | 'EXCELLENT_SWING'
    | 'STRONG_SWING'
    | 'WATCHLIST'
    | 'WEAK'
    | 'REJECT';
  status: 'QUALIFIED' | 'WATCHLIST' | 'AVOID' | 'BLOCKED';
  eligible: boolean;
  direction: 'DELIVERY_LONG' | 'BEARISH_EXIT_WARNING';
  primaryStrategy: SwingStrategyId;
  primaryStrategyLabel: string;
  strategies: SwingStrategyEvaluation[];

  holdingCategory: SwingHoldingCategory;
  holdingBucketLabel: SwingHoldingBucketLabel;
  estimatedHoldingDaysMin: number;
  estimatedHoldingDaysMax: number;
  holdingUncertainNote: string;

  entryRange: {
    low: number;
    ideal: number;
    high: number;
  };
  entryModes: {
    immediate: string;
    conditionalBreakout: number | null;
    pullbackZone: string;
    staggeredTranches: Array<{ tranche: string; pct: number; price: number }>;
    limitOrderPrice: number;
    staleEntryRejected: boolean;
    staleEntryReason: string | null;
  };
  signalExpiryDateIst: string;

  target1: number;
  target2: number;
  target3: number;
  stopLoss: number;
  trailingStopLoss: {
    method: 'ATR_TRAIL' | 'EMA20_TRAIL' | 'SUPERTREND_TRAIL' | 'SWING_LOW_TRAIL';
    level: number;
    rationale: string;
  };
  invalidationLevel: number;
  supportLevels: number[];
  resistanceLevels: number[];
  rewardToRisk: number;
  expectedGrossReturnPct: number;
  estimatedRoundTripCostPct: number;
  expectedNetReturnPct: number;

  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  newsRiskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  recommendedPositionSizeDefault: number; // based on ₹5L @ 1% risk & 3% gap stress

  rsPercentileUniverse: number | null; // filled across universe scan
  sectorStrengthSummary: string;
  sectorQuadrant: 'Leading' | 'Improving' | 'Weakening' | 'Lagging' | 'Unavailable';
  marketRegimeSummary: string;
  institutionalActivitySummary: string;

  categoryBreakdown: SwingCategoryScore[];
  scoreWeightRedistributed: boolean;
  unavailableCategories: string[];
  conflictingEvidence: string[];

  technicals: SwingTechnicalProfile;
  multiTimeframe: SwingTimeframeSnapshot[];
  chartPatterns: SwingChartPatternMatch[];
  candlestickPatterns: SwingCandlestickMatch[];
  fundamentals: SwingFundamentalAssessment;

  deliveryMetrics: {
    deliveryPct: number | null;
    deliveryQty: number | null;
    trend5d10d20d: string;
    status: 'AVAILABLE' | 'UNAVAILABLE_PRE_CLOSE_OR_FEED';
    note: string;
  };

  fnoMetrics: {
    available: boolean;
    futuresPrice: number | null;
    openInterest: number | null;
    oiChangePct: number | null;
    buildupType: 'LONG_BUILDUP' | 'SHORT_BUILDUP' | 'SHORT_COVERING' | 'LONG_UNWINDING' | 'UNAVAILABLE';
    pcr: number | null;
    expiryRiskNote: string;
    notice: string;
  };

  corporateEvents: SwingCorporateEventItem[];
  newsItems: VerifiedNewsItem[];
  marketDepth: MarketDepthSnapshot | null;

  tradeReasoning: string[];
  invalidationConditions: string[];
  exclusionReasons: string[];
  hardGatesTriggered: string[];

  dataSources: string[];
  dataTimestamp: string;
  dataTimestampIst: string;
  evaluatedAtIst: string;
  disclaimer: string;
}

export interface SwingScanRow {
  rank: number;
  symbol: string;
  ticker: string;
  exchange: Exchange;
  companyName: string;
  sector: string;
  cmp: number;
  changePct: number;
  marketCapCr: number | null;
  avgDailyTradedValueCr: number;
  strategyId: SwingStrategyId;
  strategyLabel: string;
  holdingCategory: SwingHoldingCategory;
  holdingDaysLabel: SwingHoldingBucketLabel;
  entryRange: { low: number; ideal: number; high: number };
  target1: number;
  target2: number;
  target3: number;
  stopLoss: number;
  trailingStopLevel: number;
  expectedGrossReturnPct: number;
  expectedNetReturnPct: number;
  rewardToRisk: number;
  technicalScore: number;
  fundamentalScore: number;
  swingScore: number;
  rsPercentile: number | null;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  newsRiskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  status: SwingSetupAnalysis['status'];
  eligible: boolean;
  setup: SwingSetupAnalysis;
}

export interface SwingSectorRotationExtended {
  sector: string;
  indexSymbol: string;
  change5D: number | null;
  change10D: number | null;
  change20D: number | null;
  change60D: number | null;
  rsVsNifty: number | null;
  quadrant: 'Leading' | 'Improving' | 'Weakening' | 'Lagging';
}

export interface SwingMarketContextResponse {
  regime: SwingMarketRegimeSummary;
  indiaVix: { value: number | null; changePct: number | null; regime: string };
  nifty50: { price: number | null; changePct: number | null; ema50: number | null; ema200: number | null };
  nifty500: { price: number | null; changePct: number | null };
  sensex: { price: number | null; changePct: number | null };
  sectorRotation: SwingSectorRotationExtended[];
  fiiDii: {
    asOfDate: string;
    fiiNetCashCr: string;
    diiNetCashCr: string;
    summary: string;
  } | null;
  globalCues: Array<{ symbol: string; name: string; price: number | null; changePct: number | null }>;
  schedule: SwingScheduleState;
  brokers: Array<{
    name: string;
    role: string;
    status: 'CONNECTED' | 'READY' | 'DEGRADED' | 'UNCONFIGURED';
    detail: string;
    autoOrderExecutionDisabled: boolean;
  }>;
  fetchedAt: string;
}

export interface SwingScanResponse {
  totalIndexed: number;
  matchedUniverseCount: number;
  scannedCount: number;
  qualifiedCount: number;
  offset: number;
  nextOffset: number | null;
  topShortSwing: SwingScanRow[];
  topMediumSwing: SwingScanRow[];
  topExtendedSwing: SwingScanRow[];
  items: SwingScanRow[];
  rejectedSummary: Array<{
    symbol: string;
    ticker: string;
    swingScore: number;
    reasons: string[];
  }>;
  emptyStateMessage: string | null; // "No qualified swing trading setup found."
  regime: SwingMarketRegimeSummary;
  schedule: SwingScheduleState;
  evaluatedAt: string;
  evaluatedAtIst: string;
}

export interface SwingRiskCalculationInput {
  accountCapitalInr: number;
  availableCashInr: number;
  riskPerTradePct: number;
  entryPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  overnightGapStressPct: number; // default 3.5%
  slippagePct: number; // default 0.10%
  maxSingleStockPct: number; // default 15%
  maxSectorExposurePct: number; // default 30%
  maxPortfolioHeatPct: number; // default 6%
  maxDrawdownGuardPct: number; // default 12%
  currentDrawdownPct: number;
  existingSectorExposureInr: number;
  existingPortfolioRiskInr: number;
  correlatedHoldingsCount: number;
  sector?: string;
}

export interface SwingRiskCalculationResult {
  recommendedShares: number;
  positionValueInr: number;
  positionAllocationPct: number;
  riskBudgetInr: number;
  effectiveRiskPerShareInr: number;
  stopDistanceInr: number;
  estimatedRoundTripChargesInr: number;
  estimatedDpChargeInr: number;
  slippageCostInr: number;
  stressedGapLossInr: number;
  netTargetPnlInr: number;
  rewardToRiskNet: number;
  projectedPortfolioHeatPct: number;
  projectedSectorExposurePct: number;
  riskGateStatus: 'PASS' | 'CAUTION' | 'REJECTED';
  riskGateMessages: string[];
}

export type SwingTrailingMethod =
  | 'ATR_TRAIL'
  | 'SWING_LOW_TRAIL'
  | 'EMA20_TRAIL'
  | 'EMA50_TRAIL'
  | 'SUPERTREND_TRAIL'
  | 'PCT_TRAIL'
  | 'BREAKEVEN_LOCK'
  | 'R_MULTIPLE_TRAIL'
  | 'PARTIAL_BOOKING'
  | 'TIME_BASED_EXIT';

export interface SwingPositionInput {
  id?: string;
  symbol: string;
  ticker: string;
  sector: string;
  strategyId: SwingStrategyId;
  quantity: number;
  entryPrice: number;
  cmp: number;
  stopLoss: number;
  target1: number;
  target2: number;
  target3: number;
  trailingMethod: SwingTrailingMethod;
  trailingStopLevel: number;
  atr14: number | null;
  ema20: number | null;
  ema50: number | null;
  supertrendLevel: number | null;
  supertrendDir: 'BULLISH' | 'BEARISH' | null;
  recentSwingLow: number | null;
  holdingDaysElapsed: number;
  maxHoldingDays: number;
  adverseNewsFlag?: boolean;
  rsDeclinedFlag?: boolean;
}

export interface SwingExitMonitorAlert {
  dedupeKey: string;
  symbol: string;
  ticker: string;
  action:
    | 'TARGET_1_PARTIAL_BOOK'
    | 'TARGET_2_BOOK'
    | 'TARGET_3_EXIT'
    | 'STOP_LOSS_EXIT'
    | 'TRAILING_STOP_EXIT'
    | 'TRAIL_STOP_RAISED'
    | 'BREAKOUT_FAILURE_EXIT'
    | 'TREND_OR_RS_EXIT'
    | 'ADVERSE_NEWS_EXIT'
    | 'MAX_HOLDING_TIME_EXIT'
    | 'HOLD';
  severity: 'CRITICAL' | 'WARNING' | 'POSITIVE' | 'INFO';
  recommendedTrailingStop: number;
  unrealizedPnlPct: number;
  message: string;
  neverConvertRule: string;
}

export interface SwingBacktestRequest {
  symbol: string;
  strategy: 'COMBINED_SCORE' | SwingStrategyId;
  range: '2y' | '5y' | '10y';
  initialCapital: number;
  riskPerTradePct: number;
  slippageBps: number;
  stopLossAtrMult: number;
  targetRMultiple: number;
  maxHoldingDays: number;
  trailingMethod: SwingTrailingMethod;
  inSamplePct: number;
}

export interface SwingBacktestResult {
  symbol: string;
  strategy: SwingBacktestRequest['strategy'];
  range: SwingBacktestRequest['range'];
  inSampleRange: string;
  outOfSampleRange: string;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRatePct: number;
  netReturnPct: number;
  cagrPct: number;
  benchmarkCagrPct: number;
  avgHoldingDays: number;
  avgWinPct: number;
  avgLossPct: number;
  profitFactor: number;
  expectancyPct: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  calmarRatio: number;
  ulcerIndex: number;
  avgMaePct: number;
  avgMfePct: number;
  worstOvernightGapPct: number;
  capitalUtilizationPct: number;
  totalCostsPaidInr: number;
  finalCapitalInr: number;
  inSampleCagrPct: number;
  outOfSampleCagrPct: number;
  outOfSampleWinRatePct: number;
  outOfSampleProfitFactor: number;
  regimeBreakdown: Array<{ regime: string; trades: number; winRatePct: number; netPnlInr: number }>;
  annualReturns: Array<{ year: string; returnPct: number; benchmarkPct: number; trades: number }>;
  equityCurve: Array<{ date: string; equity: number; benchmark: number; segment: 'IN_SAMPLE' | 'OUT_OF_SAMPLE' }>;
  trades: Array<{
    entryDate: string;
    exitDate: string;
    entryPrice: number;
    exitPrice: number;
    shares: number;
    holdingDays: number;
    netPnlInr: number;
    returnPct: number;
    maePct: number;
    mfePct: number;
    exitReason: string;
    segment: 'IN_SAMPLE' | 'OUT_OF_SAMPLE';
  }>;
  biasWarnings: string[];
  dataTimestamp: string;
}

export interface SwingPaperPosition {
  id: string;
  symbol: string;
  ticker: string;
  exchange: Exchange;
  sector: string;
  strategyId: SwingStrategyId;
  openedAtIst: string;
  entryPrice: number;
  initialShares: number;
  remainingShares: number;
  stopLoss: number;
  trailingStop: number;
  trailingMethod: SwingTrailingMethod;
  target1: number;
  target2: number;
  target3: number;
  maxHoldingDays: number;
  holdingDaysElapsed: number;
  entryChargesInr: number;
  realizedPnlInr: number;
  status: 'OPEN' | 'PARTIAL_BOOKED' | 'CLOSED';
  closeReason?: string;
  notes?: string;
}

export interface SwingJournalEntry {
  id: string;
  symbol: string;
  strategyLabel: string;
  timestampIst: string;
  action: 'BUY_DELIVERY' | 'PARTIAL_EXIT' | 'FULL_EXIT' | 'SL_BREACH' | 'NOTE';
  price: number;
  shares: number;
  pnlInr: number;
  thesisNote: string;
}
