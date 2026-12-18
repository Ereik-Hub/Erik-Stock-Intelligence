export type Exchange = 'NSE' | 'BSE';

export type HorizonId =
  | 'intraday'
  | 'btst'
  | 'swing'
  | 'short_term'
  | 'long_term'
  | 'multibagger';

export type GateStatus = 'APPROVED' | 'REJECTED_STALE' | 'REJECTED_RISK';

export type UserRole = 'viewer' | 'analyst' | 'admin';

export interface StockUniverseItem {
  symbol: string; // Yahoo/canonical symbol e.g. RELIANCE.NS or ABB.BO
  ticker: string; // Clean ticker e.g. RELIANCE
  exchange: Exchange;
  isin: string;
  companyName: string;
  sector: string;
  industry: string;
  scripCode?: string; // BSE numeric scrip code e.g. 500002
}

export interface Candle {
  timestamp: number; // Unix ms
  isoDate: string;
  open: number;
  high: number;
  low: number;
  close: number;
  adjClose: number;
  volume: number;
}

export interface QuoteSnapshot {
  symbol: string;
  ticker: string;
  exchange: Exchange;
  companyName: string;
  sector: string;
  industry: string;
  isin: string;
  currency: 'INR';
  price: number;
  previousClose: number;
  change: number;
  changePct: number;
  open: number;
  dayHigh: number;
  dayLow: number;
  volume: number;
  avgVolume20d: number;
  marketCapCr: number | null;
  fiftyTwoWeekHigh: number | null;
  fiftyTwoWeekLow: number | null;
  dataTimestamp: string; // ISO string of latest exchange bar
  fetchedAt: string;
  sourceName: string;
  sourceUrl: string;
  corporateActionAdjusted: boolean;
}

export interface FundamentalMetrics {
  symbol: string;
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
  fcfYieldPct: number | null;
  dividendYieldPct: number | null;
  eps: number | null;
  bookValuePerShare: number | null;
  grahamNumber: number | null;
  piotroskiFScore: {
    score: number;
    maxEvaluated: number;
    criteria: Array<{ label: string; passed: boolean | null; detail: string }>;
  };
  altmanZScore: {
    value: number | null;
    zone: 'Safe' | 'Grey' | 'Distress' | 'Not Applicable (Financials)';
    note: string;
  };
  dataTimestamp: string;
  sourceName: string;
  missingFields: string[];
}

export interface TechnicalSummary {
  latestClose: number;
  sma20: number | null;
  sma50: number | null;
  sma200: number | null;
  ema9: number | null;
  ema21: number | null;
  rsi14: number | null;
  macd: {
    macdLine: number | null;
    signalLine: number | null;
    histogram: number | null;
  };
  bollinger: {
    upper: number | null;
    middle: number | null;
    lower: number | null;
    bandwidthPct: number | null;
  };
  atr14: number | null;
  atrPct: number | null;
  adx14: number | null;
  plusDI: number | null;
  minusDI: number | null;
  vwap: number | null;
  supertrend: {
    value: number | null;
    direction: 'BULLISH' | 'BEARISH' | null;
  };
  pivots: {
    pivot: number;
    bc: number;
    tc: number;
    r1: number;
    r2: number;
    s1: number;
    s2: number;
  };
  fibonacci: {
    swingHigh: number;
    swingLow: number;
    retracement382: number;
    retracement500: number;
    retracement618: number;
  };
  supportLevels: number[];
  resistanceLevels: number[];
  relativeVolume: number | null;
  series: {
    sma20: Array<number | null>;
    sma50: Array<number | null>;
    ema9: Array<number | null>;
    ema21: Array<number | null>;
    rsi14: Array<number | null>;
    macdHist: Array<number | null>;
    bbUpper: Array<number | null>;
    bbLower: Array<number | null>;
    supertrend: Array<number | null>;
  };
}

export interface FactorScoreItem {
  factor: string;
  weightPct: number;
  rawValue: string;
  subscore: number; // 0-100
  stance: 'Positive' | 'Neutral' | 'Negative';
}

export interface HorizonResearchReport {
  symbol: string;
  ticker: string;
  exchange: Exchange;
  companyName: string;
  horizon: HorizonId;
  modelVersion: string;
  researchScore: number; // 0-100
  isCalibratedProbability: false;
  scoreBand: 'Strong' | 'Constructive' | 'Neutral' | 'Weak' | 'Halted';
  gateStatus: GateStatus;
  gateReasons: string[];
  entryCondition: string;
  entryPrice: number;
  targetScenarios: {
    conservative: number;
    base: number;
    stretch: number;
  };
  stopLoss: number;
  invalidationLevel: number;
  holdingPeriod: string;
  supportLevels: number[];
  resistanceLevels: number[];
  rewardToRisk: number;
  factorBreakdown: FactorScoreItem[];
  supportingEvidence: string[];
  contradictoryEvidence: string[];
  citations: Array<{ title: string; url: string; source: string; publishedAt?: string }>;
  dataTimestamp: string;
  disclaimer: string;
}

export interface HorizonScanRequest {
  horizon: HorizonId;
  query?: string;
  exchange?: 'ALL' | 'NSE' | 'BSE';
  sector?: string;
  minScore?: number;
  minRewardToRisk?: number;
  approvedOnly?: boolean;
  offset?: number;
  limit?: number;
}

export interface HorizonScanSetupRow {
  symbol: string;
  ticker: string;
  exchange: Exchange;
  companyName: string;
  sector: string;
  horizon: HorizonId;
  researchScore: number;
  scoreBand: HorizonResearchReport['scoreBand'];
  gateStatus: GateStatus;
  entryPrice: number;
  targetConservative: number;
  targetBase: number;
  targetStretch: number;
  stopLoss: number;
  stopLossPct: number;
  invalidationLevel: number;
  rewardToRisk: number;
  entryCondition: string;
  dataTimestamp: string;
}

export interface HorizonScanResponse {
  horizon: HorizonId;
  totalIndexed: number;
  matchedUniverseCount: number;
  scannedCount: number;
  qualifiedCount: number;
  offset: number;
  nextOffset: number | null;
  items: HorizonScanSetupRow[];
  evaluatedAt: string;
}


export interface ScoringModelDefinition {
  id: string;
  horizon: HorizonId;
  label: string;
  version: string;
  holdingWindow: string;
  maxStalenessSec: number;
  minCandles: number;
  isCalibrated: boolean;
  weights: Record<string, number>;
}

export interface IndexSnapshot {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePct: number;
  dayHigh: number;
  dayLow: number;
  timestamp: string;
  stale: boolean;
}

export interface SectorRotationRow {
  sector: string;
  indexSymbol: string;
  change1D: number | null;
  change1W: number | null;
  change1M: number | null;
  change3M: number | null;
  relativeStrengthVsNifty: number | null;
  quadrant: 'Leading' | 'Improving' | 'Weakening' | 'Lagging';
  timestamp: string;
}

export interface ScreenerResultRow {
  symbol: string;
  ticker: string;
  exchange: Exchange;
  companyName: string;
  sector: string;
  price: number;
  changePct: number;
  rsi14: number | null;
  pe: number | null;
  roePct: number | null;
  debtToEquity: number | null;
  swingScore: number;
  longTermScore: number;
  gateStatus: GateStatus;
  dataTimestamp: string;
}

export type BacktestStrategyId =
  | 'EMA_CROSSOVER'
  | 'RSI_MEAN_REVERSION'
  | 'MACD_MOMENTUM'
  | 'SUPERTREND_FOLLOW'
  | 'BOLLINGER_BREAKOUT';

export interface BacktestRequest {
  symbol: string;
  strategy: BacktestStrategyId;
  initialCapital: number;
  inSamplePct: number; // e.g. 70
  mode: 'DELIVERY' | 'INTRADAY';
  slippageBps: number;
  stopLossPct: number;
  takeProfitPct: number;
  range?: '1y' | '2y' | '5y';
}

export interface BacktestMetrics {
  totalReturnPct: number;
  cagrPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  maxDrawdownPct: number;
  winRatePct: number;
  profitFactor: number;
  totalTrades: number;
  totalCostsPaidInr: number;
  finalCapitalInr: number;
}

export interface BacktestTrade {
  entryDate: string;
  exitDate: string;
  entryPrice: number;
  exitPrice: number;
  shares: number;
  grossPnlInr: number;
  costsInr: number;
  netPnlInr: number;
  returnPct: number;
  exitReason: 'SIGNAL' | 'STOP_LOSS' | 'TAKE_PROFIT' | 'END_OF_WINDOW';
  segment: 'IN_SAMPLE' | 'OUT_OF_SAMPLE';
}

export interface BacktestResult {
  symbol: string;
  strategy: BacktestStrategyId;
  mode: 'DELIVERY' | 'INTRADAY';
  inSampleRange: string;
  outOfSampleRange: string;
  inSample: BacktestMetrics;
  outOfSample: BacktestMetrics;
  combined: BacktestMetrics;
  equityCurve: Array<{ date: string; equity: number; benchmark: number; segment: 'IN_SAMPLE' | 'OUT_OF_SAMPLE' }>;
  trades: BacktestTrade[];
  biasWarnings: string[];
  costAssumptions: {
    brokerageModel: string;
    sttPct: number;
    exchangeTxnPct: number;
    stampDutyPct: number;
    gstPct: number;
    slippageBps: number;
  };
  dataTimestamp: string;
}

export interface RiskCalculationInput {
  accountCapitalInr: number;
  riskPerTradePct: number;
  entryPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  atr14: number | null;
  existingPortfolioRiskInr: number;
  maxPortfolioHeatPct: number;
  winRateAssumptionPct?: number;
}

export interface RiskCalculationResult {
  recommendedShares: number;
  positionValueInr: number;
  positionExposurePct: number;
  riskPerShareInr: number;
  maxLossInr: number;
  potentialRewardInr: number;
  rewardToRisk: number;
  atrSuggestedStop: number | null;
  halfKellyPct: number | null;
  projectedPortfolioHeatPct: number;
  riskGateStatus: 'PASS' | 'CAUTION' | 'REJECTED';
  riskGateMessages: string[];
}

export interface CitationItem {
  title: string;
  url: string;
  source: string;
  publishedAt?: string;
}

export interface VerifiedNewsItem {
  headline: string;
  summary: string;
  sentiment: 'Positive' | 'Neutral' | 'Negative';
  impactHorizon: string;
  sourceName: string;
  url: string;
  publishedDate: string;
}

export interface FiiDiiSummary {
  asOfDate: string;
  fiiNetCashCr: string;
  diiNetCashCr: string;
  summary: string;
  drivers: string[];
  citations: CitationItem[];
  fetchedAt: string;
}

export interface MarketDepthLevel {
  price: number;
  quantity: number;
  orders: number;
}

export interface MarketDepthSnapshot {
  symbol: string;
  exchangeSegment: 'NSE' | 'BSE';
  tradingSymbol: string;
  ltp: number;
  change: number;
  changePct: number;
  volume: number;
  lowerCircuitLimit: number | null;
  upperCircuitLimit: number | null;
  totalBuyQty: number;
  totalSellQty: number;
  spreadInr: number | null;
  spreadBps: number | null;
  bids: MarketDepthLevel[];
  asks: MarketDepthLevel[];
  timestamp: string;
  sourceName: 'Angel One SmartAPI v1';
}

export interface AngelOneStatusSummary {
  configured: boolean;
  configuredKeys: string[];
  missingKeys: string[];
  autoTotpConfigured: boolean;
  connected: boolean;
  maskedClientCode: string | null;
  connectedAt: string | null;
  sessionExpiresAt: string | null;
  remainingSyncSeconds?: number;
  autoRenewEnabled?: boolean;
  lastRenewedAt?: string | null;
  renewalCount?: number;
  persistenceMode?: 'FIRESTORE_AND_TMP' | 'ENCRYPTED_TMP' | 'MEMORY_ONLY';
  scripMasterCount: number;
  feedMode: 'ANGEL_HYBRID' | 'YAHOO_FALLBACK';
  lastError: string | null;
}

export interface AdminDiagnosticsSummary {
  timestamp: string;
  angel: AngelOneStatusSummary;
  universe: {
    totalIndexed: number;
    nseCount: number;
    bseCount: number;
  };
  cache: {
    marketCacheEntries: number;
    angelQuoteCacheEntries: number;
    scripMasterAgeMinutes: number | null;
  };
  environment: {
    adminEmail: string;
    geminiConfigured: boolean;
    firebaseAdminDbConfigured: boolean;
    allowedAdminOrigins: string[];
    runtimeMode: 'vercel-serverless' | 'node-server';
  };
}

export type ChartInterval = '1m' | '5m' | '15m' | '30m' | '1h' | '1d' | '1wk';

export type ChartRange = '1d' | '5d' | '1mo' | '3mo' | '6mo' | '1y' | '2y' | '5y';

export interface ChartCandlesResponse {
  symbol: string;
  interval: ChartInterval;
  range: ChartRange;
  quote: QuoteSnapshot;
  candles: Candle[];
  marketDepth: MarketDepthSnapshot | null;
  feedMode: 'ANGEL_HYBRID' | 'YAHOO_FALLBACK';
  fetchedAt: string;
}
