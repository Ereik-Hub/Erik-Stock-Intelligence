import type { BtstScheduleState, BtstSectorStrength, BtstProviderStatus } from './btstTypes.js';
import type { Candle, Exchange, FiiDiiSummary, MarketDepthSnapshot, VerifiedNewsItem } from './types.js';

export type IntradayDirection = 'BUY' | 'SELL' | 'WAIT';

export type IntradayTimeframeId = '1d' | '1h' | '30m' | '15m' | '5m' | '3m' | '1m';

export type IntradayMarketRegime =
  | 'STRONG_BULLISH_TREND'
  | 'MODERATE_BULLISH_TREND'
  | 'STRONG_BEARISH_TREND'
  | 'MODERATE_BEARISH_TREND'
  | 'RANGE_BOUND'
  | 'HIGH_VOLATILITY'
  | 'LOW_VOLATILITY'
  | 'EVENT_DRIVEN';

export type IntradayStrategyId =
  | 'ORB'
  | 'VWAP_PULLBACK'
  | 'EMA_PULLBACK'
  | 'SR_BREAKOUT'
  | 'GAP_STRATEGY'
  | 'CPR_PIVOT'
  | 'BOLLINGER_STRATEGY'
  | 'MOMENTUM'
  | 'REVERSAL'
  | 'LIQUIDITY_STRUCTURE';

export type IntradaySignalStatus =
  | 'WATCHING'
  | 'AWAITING_CONFIRMATION'
  | 'ENTRY_TRIGGERED'
  | 'ENTRY_EXPIRED'
  | 'ACTIVE_PAPER_TRADE'
  | 'TARGET_ACHIEVED'
  | 'STOP_LOSS_TRIGGERED'
  | 'INVALIDATED'
  | 'CLOSED';

export type IntradayTrailingMethod =
  | 'FIXED_PCT'
  | 'ATR_TRAIL'
  | 'SWING_HL'
  | 'EMA_TRAIL'
  | 'VWAP_TRAIL'
  | 'BREAKEVEN'
  | 'R_MULTIPLE';

export type IntradayPatternId =
  // Bullish candlestick & chart patterns
  | 'BULLISH_ENGULFING'
  | 'HAMMER'
  | 'MORNING_STAR'
  | 'BULLISH_MARUBOZU'
  | 'THREE_WHITE_SOLDIERS'
  | 'BULL_FLAG'
  | 'ASCENDING_TRIANGLE'
  | 'DOUBLE_BOTTOM'
  | 'CUP_AND_HANDLE'
  | 'INVERSE_HEAD_SHOULDERS'
  // Bearish candlestick & chart patterns
  | 'BEARISH_ENGULFING'
  | 'SHOOTING_STAR'
  | 'EVENING_STAR'
  | 'BEARISH_MARUBOZU'
  | 'THREE_BLACK_CROWS'
  | 'BEAR_FLAG'
  | 'DESCENDING_TRIANGLE'
  | 'DOUBLE_TOP'
  | 'HEAD_AND_SHOULDERS'
  // Structural / bilateral patterns
  | 'INSIDE_BAR'
  | 'OUTSIDE_BAR'
  | 'NR4'
  | 'NR7'
  | 'CONSOLIDATION'
  | 'SYMMETRICAL_TRIANGLE'
  | 'RANGE_EXPANSION'
  | 'FAILED_BREAKOUT';

export interface IntradayScreenerConfig {
  universeMode: 'NIFTY_500_FNO' | 'NSE_ALL' | 'BSE_ALL' | 'ALL';
  minPrice: number; // default ₹50
  minMarketCapCr: number; // default ₹1,000 Cr
  minAvgDailyTradedValueCr: number; // default ₹20 Cr
  minRvol: number; // default 1.5x
  preferredRvol: number; // default 2.0x
  minAtrPct: number; // default 1.5%
  maxAtrPct: number; // default 5.0%
  maxSpreadPct: number; // default 0.15%
  minRewardToRisk: number; // default 1.5
  preferredRewardToRisk: number; // default 2.0
  minScore: number; // default 80
  requireIntradayBrokerEligibility: boolean;
  excludeRestrictedOrT2T: boolean;
  excludeNearCircuit: boolean;
  orbWindowMinutes: 5 | 15 | 30;
  maxEntryDeviationPct: number; // default 0.75%
  brokerEntryCutoffIst: string; // default '14:50'
  brokerSquareOffDeadlineIst: string; // default '15:10'
  trailingMethod: IntradayTrailingMethod;
  trailingParam: number; // e.g., 0.75% fixed, 1.2x ATR, or 1.0R
  strategyFilter: 'ALL' | IntradayStrategyId;
  directionFilter: 'ALL' | 'BUY' | 'SELL';
  sector: string;
  riskFilter: 'ALL' | 'LOW' | 'MEDIUM' | 'HIGH';
  query: string;
}

export const DEFAULT_INTRADAY_SCREENER_CONFIG: IntradayScreenerConfig = {
  universeMode: 'NIFTY_500_FNO',
  minPrice: 50,
  minMarketCapCr: 1000,
  minAvgDailyTradedValueCr: 20,
  minRvol: 1.5,
  preferredRvol: 2.0,
  minAtrPct: 1.5,
  maxAtrPct: 5.0,
  maxSpreadPct: 0.15,
  minRewardToRisk: 1.5,
  preferredRewardToRisk: 2.0,
  minScore: 80,
  requireIntradayBrokerEligibility: true,
  excludeRestrictedOrT2T: true,
  excludeNearCircuit: true,
  orbWindowMinutes: 15,
  maxEntryDeviationPct: 0.75,
  brokerEntryCutoffIst: '14:50',
  brokerSquareOffDeadlineIst: '15:10',
  trailingMethod: 'VWAP_TRAIL',
  trailingParam: 1.0,
  strategyFilter: 'ALL',
  directionFilter: 'ALL',
  sector: 'ALL',
  riskFilter: 'ALL',
  query: '',
};

export interface IntradayScoreWeights {
  priceActionStrategy: number; // 20
  trendEmaAlignment: number; // 15
  volumeRelativeVolume: number; // 15
  vwapStructure: number; // 10
  momentumIndicators: number; // 10
  marketSectorStrength: number; // 10
  fnoConfirmation: number; // 5
  marketDepthOrderFlow: number; // 5
  riskRewardExecution: number; // 5
  newsEventRisk: number; // 5
}

export const DEFAULT_INTRADAY_WEIGHTS: IntradayScoreWeights = {
  priceActionStrategy: 20,
  trendEmaAlignment: 15,
  volumeRelativeVolume: 15,
  vwapStructure: 10,
  momentumIndicators: 10,
  marketSectorStrength: 10,
  fnoConfirmation: 5,
  marketDepthOrderFlow: 5,
  riskRewardExecution: 5,
  newsEventRisk: 5,
};

export interface IntradayTechnicalProfile {
  latestPrice: number;
  ema: {
    ema5: number | null;
    ema9: number | null;
    ema13: number | null;
    ema20: number | null;
    ema50: number | null;
    ema200: number | null;
  };
  sma: {
    sma20: number | null;
    sma50: number | null;
    sma200: number | null;
  };
  rsi14: number | null;
  macd: {
    macdLine: number | null;
    signalLine: number | null;
    histogram: number | null;
    prevHistogram: number | null;
    direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  };
  sessionVwap: number | null;
  anchoredVwap: number | null;
  anchoredFromLabel: string | null;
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
  stochRsi: {
    k: number | null;
    d: number | null;
  };
  mfi14: number | null;
  obv: number | null;
  obvDirection: 'RISING' | 'FALLING' | 'FLAT';
  cmf20: number | null;
  roc14: number | null;
  cci20: number | null;
  volumeMa10: number | null;
  volumeMa20: number | null;
  rvol: number | null;
  rvolMethod: 'INTRADAY_TIME_NORMALIZED' | 'DAILY_BAR_RATIO' | 'UNAVAILABLE';
  clpPct: number | null;
  pivots: {
    pivot: number;
    bc: number;
    tc: number;
    r1: number;
    r2: number;
    r3: number;
    s1: number;
    s2: number;
    s3: number;
    cprWidthPct: number;
    isNarrowCpr: boolean;
    isWideCpr: boolean;
    isVirginCpr: boolean;
    cprTrend: 'ASCENDING' | 'DESCENDING' | 'INSIDE' | 'OVERLAPPING' | 'NEUTRAL';
  } | null;
  fibonacci: {
    swingHigh: number;
    swingLow: number;
    ret382: number;
    ret500: number;
    ret618: number;
    ret786: number;
    ext1272Bull: number;
    ext1618Bull: number;
    ext1272Bear: number;
    ext1618Bear: number;
  } | null;
  rsVsNiftyPct: number | null;
  rsVsSectorPct: number | null;
  bullishChecks: Array<{ label: string; passed: boolean; detail: string }>;
  bearishChecks: Array<{ label: string; passed: boolean; detail: string }>;
  missingIndicators: string[];
}

export interface IntradayTimeframeSnapshot {
  timeframe: IntradayTimeframeId;
  role: string;
  candleStatus: 'COMPLETED' | 'LIVE_INCOMPLETE' | 'UNAVAILABLE';
  trend: 'BULLISH' | 'BEARISH' | 'SIDEWAYS' | 'UNAVAILABLE';
  candleCount: number;
  latestClose: number | null;
  ema9: number | null;
  ema20: number | null;
  rsi14: number | null;
  vwap: number | null;
  summary: string;
}

export interface IntradayVolumeProfile {
  sourceKind: 'CANDLE_APPROXIMATED' | 'UNAVAILABLE';
  poc: number | null;
  vah: number | null;
  val: number | null;
  hvnLevels: number[];
  lvnLevels: number[];
  note: string;
}

export interface IntradayOrderFlowSnapshot {
  depthAvailable: boolean;
  bestBid: number | null;
  bestAsk: number | null;
  spreadPct: number | null;
  totalBidQty: number | null;
  totalAskQty: number | null;
  orderBookImbalance: number | null; // (Bid - Ask) / (Bid + Ask)
  tickCvdStatus: 'UNAVAILABLE_REQUIRES_SIGNED_TICK_STREAM';
  note: string;
}

export interface IntradayPatternMatch {
  id: IntradayPatternId;
  name: string;
  category: 'CANDLESTICK' | 'CHART_PATTERN';
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  timeframe: IntradayTimeframeId;
  definition: string;
  confidenceScore: number; // 0-100
  invalidationLevel: number | null;
  volumeConfirmed: boolean;
  measuredTarget: number | null;
  detail: string;
}

export interface IntradayStrategySignal {
  strategyId: IntradayStrategyId;
  strategyName: string;
  triggered: boolean;
  direction: IntradayDirection;
  confidenceScore: number; // 0-100
  regimeCompatible: boolean;
  entryLevel: number | null;
  invalidationLevel: number | null;
  targetProjection: number | null;
  reason: string;
  conflicts: string[];
}

export interface IntradayCategoryScore {
  key: keyof IntradayScoreWeights;
  label: string;
  configuredWeight: number;
  effectiveWeight: number;
  bullishPoints: number;
  bearishPoints: number;
  status: 'ACTIVE' | 'REDISTRIBUTED_UNAVAILABLE';
  evidence: string;
}

export interface IntradayFnoConfirmation {
  isFnoEligible: boolean;
  status: 'UNAVAILABLE';
  interpretation: 'LONG_BUILDUP' | 'SHORT_BUILDUP' | 'SHORT_COVERING' | 'LONG_UNWINDING' | 'UNAVAILABLE';
  futuresPrice: number | null;
  futuresPremiumPct: number | null;
  oi: number | null;
  oiChangePct: number | null;
  pcr: number | null;
  iv: number | null;
  redistributedWeight: number;
  note: string;
}

export interface IntradaySetupAnalysis {
  symbol: string;
  ticker: string;
  exchange: Exchange;
  companyName: string;
  sector: string;
  isin: string;
  marketCapCr: number | null;
  avgDailyTradedValueCr: number | null;
  isFnoEligible: boolean;
  intradayBrokerEligible: boolean;
  surveillanceFlag: 'NONE' | 'ASM_GSM_ESM' | 'T2T' | 'CIRCUIT_NEAR';
  cmp: number;
  dayOpen: number;
  dayHigh: number;
  dayLow: number;
  prevClose: number;
  dayChangePct: number;
  gapPct: number;
  direction: IntradayDirection;
  primaryStrategy: IntradayStrategyId | 'NONE';
  primaryStrategyLabel: string;
  strategySignals: IntradayStrategySignal[];
  marketRegime: IntradayMarketRegime;
  eligible: boolean;
  classification: 'EXCELLENT' | 'STRONG' | 'WATCHLIST' | 'WEAK' | 'REJECTED';
  signalStatus: IntradaySignalStatus;
  executionStatus: 'PAPER_ONLY' | 'BROKER_NOT_EXECUTED';
  entryPrice: number;
  entryRange: { low: number; high: number };
  entryDeviationPct: number;
  target1: number;
  target2: number;
  target3: number;
  stopLoss: number;
  trailingStopLoss: number;
  trailingMethod: IntradayTrailingMethod;
  supportLevels: number[];
  resistanceLevels: number[];
  expectedGrossReturnPct: number;
  expectedNetReturnPct: number;
  estimatedChargesPct: number;
  rewardToRisk: number;
  bullishScore: number;
  bearishScore: number;
  intradayScore: number;
  riskTier: 'LOW' | 'MEDIUM' | 'HIGH';
  recommendedQuantity: number;
  recommendedCapitalInr: number;
  categoryBreakdown: IntradayCategoryScore[];
  hardGatesTriggered: string[];
  exclusionReasons: string[];
  conflictingIndicators: string[];
  technicals: IntradayTechnicalProfile;
  multiTimeframe: IntradayTimeframeSnapshot[];
  patterns: IntradayPatternMatch[];
  volumeProfile: IntradayVolumeProfile;
  orderFlow: IntradayOrderFlowSnapshot;
  marketDepth: MarketDepthSnapshot | null;
  fnoConfirmation: IntradayFnoConfirmation;
  newsEvents: {
    items: VerifiedNewsItem[];
    sentiment: 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE';
    highImpactRestriction: boolean;
    warnings: string[];
  };
  marketSentimentSummary: string;
  sectorSentimentSummary: string;
  entryConfirmationNotes: string[];
  invalidationConditions: string[];
  detailedReasoning: string[];
  candles: Candle[];
  intradayCandles: Candle[];
  signalGeneratedAtIst: string;
  signalExpiresAtIst: string;
  dataSource: string;
  dataTimestamp: string;
  lastUpdatedIst: string;
  isStaleData: boolean;
}

export interface IntradayMarketOverviewResponse {
  nifty50: { price: number | null; changePct: number | null };
  niftyBank: { price: number | null; changePct: number | null };
  nifty500: { price: number | null; changePct: number | null };
  sensex: { price: number | null; changePct: number | null };
  indiaVix: { value: number | null; changePct: number | null; regime: 'CALM' | 'MODERATE' | 'ELEVATED' | 'UNKNOWN' };
  marketBreadth: {
    advances: number;
    declines: number;
    unchanged: number;
    adRatio: number | null;
    note: string;
  };
  marketRegime: {
    regime: IntradayMarketRegime;
    label: string;
    reason: string;
    enabledStrategies: IntradayStrategyId[];
    disabledStrategies: IntradayStrategyId[];
  };
  sectors: BtstSectorStrength[];
  strongestSector: string | null;
  weakestSector: string | null;
  globalCues: Array<{ symbol: string; name: string; price: number | null; changePct: number | null }>;
  fiiDii: FiiDiiSummary | null;
  schedule: BtstScheduleState & {
    brokerEntryCutoffIst: string;
    brokerSquareOffDeadlineIst: string;
    entryWindowOpen: boolean;
    squareOffAlertActive: boolean;
    activeMilestone: string;
    milestones: Array<{ slot: string; title: string; status: 'DONE' | 'ACTIVE' | 'UPCOMING' }>;
  };
  providers: BtstProviderStatus[];
  generatedAtIst: string;
}

export interface IntradayScanRow {
  rank: number;
  symbol: string;
  ticker: string;
  exchange: Exchange;
  companyName: string;
  sector: string;
  direction: IntradayDirection;
  strategy: IntradayStrategyId | 'NONE';
  strategyLabel: string;
  cmp: number;
  entryPrice: number;
  entryRange: { low: number; high: number };
  target1: number;
  target2: number;
  target3: number;
  stopLoss: number;
  trailingStopLoss: number;
  rewardToRisk: number;
  rvol: number | null;
  rsi14: number | null;
  adx14: number | null;
  intradayScore: number;
  bullishScore: number;
  bearishScore: number;
  expectedGrossReturnPct: number;
  expectedNetReturnPct: number;
  riskTier: 'LOW' | 'MEDIUM' | 'HIGH';
  signalStatus: IntradaySignalStatus;
  executionStatus: 'PAPER_ONLY' | 'BROKER_NOT_EXECUTED';
  classification: IntradaySetupAnalysis['classification'];
  eligible: boolean;
  exclusionReasons: string[];
  signalGeneratedAtIst: string;
  signalExpiresAtIst: string;
  dataTimestamp: string;
}

export interface IntradayScanResponse {
  totalScanned: number;
  qualifiedCount: number;
  rejectedCount: number;
  offset: number;
  nextOffset: number;
  marketRegime: IntradayMarketOverviewResponse['marketRegime'];
  topBullish: IntradayScanRow[];
  topBearish: IntradayScanRow[];
  items: IntradayScanRow[];
  rejectedSummary: Array<{ symbol: string; ticker: string; score: number; direction: IntradayDirection; reasons: string[] }>;
  evaluatedAt: string;
  evaluatedAtIst: string;
}

export interface IntradayRiskInput {
  accountCapitalInr: number;
  availableMarginInr: number;
  riskPerTradePct: number;
  direction: 'BUY' | 'SELL';
  entryPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  atr14: number | null;
  maxDailyLossPct: number;
  realizedDailyPnlInr: number;
  consecutiveLosses: number;
  maxConsecutiveLosses: number;
  tradesTakenToday: number;
  maxDailyTrades: number;
  openPositionsCount: number;
  maxSimultaneousPositions: number;
  sameSectorExposurePct: number;
  maxCorrelatedSectorPct: number;
  maxLeverageMultiple: number;
  slippagePct: number;
  killSwitchEngaged: boolean;
  recentSignalSymbols?: string[];
  symbol?: string;
}

export interface IntradayRiskResult {
  allowed: boolean;
  blockedReasons: string[];
  warnings: string[];
  riskBudgetInr: number;
  rawRiskPerShare: number;
  effectiveRiskPerShare: number;
  recommendedQuantity: number;
  requiredCapitalInr: number;
  leveragedMarginUsedInr: number;
  estimatedChargesInr: number;
  estimatedSlippageInr: number;
  totalFrictionInr: number;
  maxRiskLossInr: number;
  projectedNetTargetInr: number;
  rewardToRiskNet: number;
  cooldownActive: boolean;
  dailyLossBreached: boolean;
  killSwitchActive: boolean;
}

export interface IntradayExitPositionInput {
  id: string;
  symbol: string;
  ticker: string;
  direction: 'BUY' | 'SELL';
  entryPrice: number;
  currentPrice: number;
  stopLoss: number;
  trailingStopLoss: number;
  trailingMethod: IntradayTrailingMethod;
  target1: number;
  target2: number;
  target3: number;
  quantity: number;
  vwap: number | null;
  ema9: number | null;
  atr14: number | null;
  swingLevel: number | null;
  circuitHit?: boolean;
  negativeNewsAlert?: boolean;
}

export interface IntradayExitMonitorResult {
  id: string;
  symbol: string;
  ticker: string;
  direction: 'BUY' | 'SELL';
  unrealizedPnlInr: number;
  unrealizedPnlPct: number;
  updatedTrailingStop: number;
  action:
    | 'HOLD'
    | 'BOOK_T1_PARTIAL'
    | 'BOOK_T2_PARTIAL'
    | 'BOOK_FULL_TARGET'
    | 'EXIT_STOP_LOSS'
    | 'EXIT_TRAILING_SL'
    | 'EXIT_VWAP_REVERSAL'
    | 'EXIT_SQUARE_OFF_DEADLINE'
    | 'HIGH_RISK_WARNING';
  reason: string;
  dedupeKey: string;
  advisory: string;
}

export interface IntradayBacktestRequest {
  symbol: string;
  strategy: 'ALL' | IntradayStrategyId;
  interval: '1d' | '1h' | '30m' | '15m' | '5m';
  range: '1mo' | '3mo' | '6mo' | '1y' | '2y' | '5y';
  initialCapital: number;
  riskPerTradePct: number;
  slippageBps: number;
  minScoreThreshold: number;
  trailingMethod: IntradayTrailingMethod;
}

export interface IntradayBacktestResult {
  symbol: string;
  strategy: 'ALL' | IntradayStrategyId;
  interval: IntradayBacktestRequest['interval'];
  range: IntradayBacktestRequest['range'];
  candleCount: number;
  inSampleTrades: number;
  outOfSampleTrades: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRatePct: number;
  grossProfitInr: number;
  netProfitInr: number;
  totalCostsInr: number;
  costsPctOfGrossProfit: number | null;
  averageGainPct: number;
  averageLossPct: number;
  profitFactor: number;
  expectancyPct: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  finalEquityInr: number;
  strategyBreakdown: Array<{
    strategy: string;
    trades: number;
    winRatePct: number;
    netPnlInr: number;
    avgReturnPct: number;
  }>;
  timeOfDayBreakdown: Array<{
    bucket: string;
    trades: number;
    winRatePct: number;
    netPnlInr: number;
  }>;
  regimeBreakdown: Array<{
    regime: string;
    trades: number;
    winRatePct: number;
    netPnlInr: number;
  }>;
  longVsShort: {
    longTrades: number;
    longWinRatePct: number;
    longNetPnlInr: number;
    shortTrades: number;
    shortWinRatePct: number;
    shortNetPnlInr: number;
  };
  monthlyReturns: Array<{ month: string; trades: number; returnPct: number; netPnlInr: number }>;
  yearlyReturns: Array<{ year: string; trades: number; returnPct: number; netPnlInr: number }>;
  equityCurve: Array<{ date: string; equity: number; drawdownPct: number }>;
  trades: Array<{
    id: string;
    entryDate: string;
    exitDate: string;
    strategy: string;
    direction: 'BUY' | 'SELL';
    regime: string;
    timeBucket: string;
    entryPrice: number;
    exitPrice: number;
    grossReturnPct: number;
    netReturnPct: number;
    netPnlInr: number;
    exitReason: 'TARGET_1' | 'TARGET_2' | 'STOP_LOSS' | 'TRAILING_SL' | 'EOD_SQUARE_OFF';
  }>;
  disclaimer: string;
}
