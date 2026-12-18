import {
  DEFAULT_SWING_SCREENER_CONFIG,
  DEFAULT_SWING_WEIGHTS,
  SWING_STRATEGY_LABELS,
  type SwingCategoryScore,
  type SwingCorporateEventItem,
  type SwingFundamentalAssessment,
  type SwingHoldingBucketLabel,
  type SwingHoldingCategory,
  type SwingMarketRegimeId,
  type SwingMarketRegimeSummary,
  type SwingScheduleSlotStatus,
  type SwingScheduleState,
  type SwingScoreWeights,
  type SwingScreenerConfig,
  type SwingSectorRotationExtended,
  type SwingSetupAnalysis,
  type SwingStrategyId,
  type SwingTimeframeId,
} from '../shared/swingTypes.js';
import type {
  Candle,
  FundamentalMetrics,
  MarketDepthSnapshot,
  QuoteSnapshot,
  VerifiedNewsItem,
} from '../shared/types.js';
import { formatIstTimestamp, roundToTick } from './btstEngine.js';
import { applyAdjustedCloseRatio, computeADX, computeEMA, round2 } from './indicators.js';
import {
  aggregateCandlesToMonthly,
  aggregateCandlesToSession4h,
  buildSwingMultiTimeframeAnalysis,
  buildSwingTechnicalProfile,
} from './swingIndicators.js';
import {
  detectSwingCandlestickPatterns,
  detectSwingChartPatterns,
  evaluateAllSwingStrategies,
} from './swingPatternsAndStrategies.js';

const NSE_HOLIDAYS_2026: Record<string, string> = {
  '2026-01-26': 'Republic Day',
  '2026-03-03': 'Holi',
  '2026-03-26': 'Ram Navami',
  '2026-03-31': 'Mahavir Jayanti',
  '2026-04-03': 'Good Friday',
  '2026-04-14': 'Dr. Babasaheb Ambedkar Jayanti',
  '2026-05-01': 'Maharashtra Day',
  '2026-05-28': 'Bakri Id',
  '2026-06-26': 'Muharram',
  '2026-09-14': 'Ganesh Chaturthi',
  '2026-10-02': 'Mahatma Gandhi Jayanti',
  '2026-10-20': 'Dussehra',
  '2026-11-08': 'Diwali Laxmi Pujan',
  '2026-11-10': 'Diwali Balipratipada',
  '2026-11-24': 'Gurunanak Jayanti',
  '2026-12-25': 'Christmas',
};

function addTradingDaysIst(startMs: number, tradingDays: number): string {
  let cursor = startMs;
  let added = 0;
  while (added < tradingDays) {
    cursor += 86_400_000;
    const d = new Date(cursor);
    const iso = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const wd = d.toLocaleDateString('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' });
    if (wd !== 'Sat' && wd !== 'Sun' && !NSE_HOLIDAYS_2026[iso]) {
      added++;
    }
  }
  return new Date(cursor).toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }) + ' IST';
}

export function computeSwingScheduleState(nowMs = Date.now()): SwingScheduleState {
  const now = new Date(nowMs);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const isoDate = `${get('year')}-${get('month')}-${get('day')}`;
  const weekday = get('weekday');
  const hh = Number(get('hour'));
  const mm = Number(get('minute'));
  const mins = hh * 60 + mm;

  const isWeekend = weekday === 'Sat' || weekday === 'Sun';
  const holidayName = NSE_HOLIDAYS_2026[isoDate] ?? null;
  const isHoliday = holidayName !== null;

  let marketStatus: SwingScheduleState['marketStatus'] = 'POST_MARKET';
  if (isHoliday) marketStatus = 'CLOSED_HOLIDAY';
  else if (isWeekend) marketStatus = 'CLOSED_WEEKEND';
  else if (mins < 9 * 60 + 15) marketStatus = 'PRE_OPEN';
  else if (mins >= 9 * 60 + 15 && mins < 15 * 60 + 30) marketStatus = 'OPEN';
  else marketStatus = 'POST_MARKET';

  const slotDefs: Array<{
    id: SwingScheduleSlotStatus['id'];
    timeIst: string;
    minTrigger: number;
    label: string;
    purpose: string;
  }> = [
    { id: '09:00', timeIst: '09:00 IST', minTrigger: 9 * 60, label: 'Pre-Market Audit', purpose: 'Review overnight news, corporate filings & open swing trailing stops' },
    { id: '09:30', timeIst: '09:30 IST', minTrigger: 9 * 60 + 30, label: 'Opening Trend & Gaps', purpose: 'Assess opening gaps, India VIX & early sector flow' },
    { id: '11:00', timeIst: '11:00 IST', minTrigger: 11 * 60, label: 'Breakout & Pullback Scan', purpose: 'Screen 1h/4h breakouts & EMA pullback confirmations' },
    { id: '13:00', timeIst: '13:00 IST', minTrigger: 13 * 60, label: 'Mid-Session Re-Check', purpose: 'Monitor institutional accumulation & RS leadership' },
    { id: '15:00', timeIst: '15:00 IST', minTrigger: 15 * 60, label: 'Pre-Close Execution', purpose: 'Validate closing candle strength & next-day limit triggers' },
    { id: 'POST_CLOSE', timeIst: '15:45 IST', minTrigger: 15 * 60 + 45, label: 'Completed Daily Scan', purpose: 'Evaluate finalised daily candles for next-session execution' },
    { id: 'DELIVERY_REPORT', timeIst: '18:30 IST', minTrigger: 18 * 60 + 30, label: 'Delivery Sync', purpose: 'Verify NSE end-of-day delivery trends when published' },
    { id: 'WEEKLY_CLOSE', timeIst: 'Fri 16:00', minTrigger: 24 * 60, label: 'Weekly Sector Audit', purpose: 'Full weekly trend & 5d/20d/60d sector rotation pass' },
    { id: 'MONTHLY_CLOSE', timeIst: 'Month End', minTrigger: 24 * 60 + 1, label: 'Monthly Structure', purpose: 'Long-term monthly pivot & macro regime recalibration' },
  ];

  let currentSlot: SwingScheduleSlotStatus['id'] = '09:00';
  if (!isWeekend && !isHoliday) {
    const active = [...slotDefs]
      .filter((s) => s.minTrigger <= 24 * 60 - 1)
      .reverse()
      .find((s) => mins >= s.minTrigger);
    currentSlot = active ? active.id : '09:00';
    if (weekday === 'Fri' && mins >= 16 * 60 && mins < 18 * 60 + 30) {
      currentSlot = 'WEEKLY_CLOSE';
    }
  } else {
    currentSlot = 'POST_CLOSE';
  }

  const slots: SwingScheduleSlotStatus[] = slotDefs.map((s) => ({
    id: s.id,
    timeIst: s.timeIst,
    label: s.label,
    purpose: s.purpose,
    active: currentSlot === s.id,
    completedToday:
      !isWeekend && !isHoliday && s.minTrigger < 24 * 60 && mins >= s.minTrigger,
  }));

  const note = isHoliday
    ? `NSE/BSE holiday (${holidayName}). Manual historical swing analysis active; EOD signals queue for next trading open.`
    : isWeekend
      ? 'Weekend recess. Showing completed daily/weekly swing setups; next execution begins Monday 09:15 IST.'
      : marketStatus === 'OPEN'
        ? 'NSE/BSE live market active. Live daily/intraday bars are tagged incomplete until session close.'
        : 'Post-close session. Signals reflect completed daily candles and must be executed at next realistic open/limit opportunity.';

  return {
    istNow: formatIstTimestamp(now),
    istTimeShort: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} IST`,
    marketStatus,
    isHoliday,
    holidayName,
    currentSlot,
    slots,
    note,
  };
}

/**
 * 10-Class Market Regime Classifier (§6)
 */
export function classifySwingMarketRegime(params: {
  niftyCandles: Candle[];
  indiaVix: number | null;
  nifty500ChangePct: number | null;
  sectorRotation: SwingSectorRotationExtended[];
  sampleAbove50EmaPct?: number | null;
  sampleAbove200EmaPct?: number | null;
  advanceDeclineRatio?: number | null;
  new52wHighsCount?: number | null;
  new52wLowsCount?: number | null;
}): SwingMarketRegimeSummary {
  const nifty = applyAdjustedCloseRatio(params.niftyCandles);
  const closes = nifty.map((c) => c.close);
  const last = closes[closes.length - 1] ?? 0;
  const e50Arr = computeEMA(closes, 50);
  const e200Arr = computeEMA(closes, 200);
  const adxArr = computeADX(nifty, 14).adx;

  const e50 = e50Arr[e50Arr.length - 1] ?? null;
  const e200 = e200Arr[e200Arr.length - 1] ?? null;
  const niftyAdx = adxArr[adxArr.length - 1] ?? null;
  const nifty1M =
    closes.length > 21 && closes[closes.length - 22] > 0
      ? round2(((last - closes[closes.length - 22]) / closes[closes.length - 22]) * 100)
      : null;

  const above50 = e50 !== null ? last >= e50 : null;
  const above200 = e200 !== null ? last >= e200 : null;
  const vix = params.indiaVix;

  const secPosPct =
    params.sectorRotation.length > 0
      ? round2(
          (params.sectorRotation.filter((s) => (s.change20D ?? 0) > 0).length /
            params.sectorRotation.length) *
            100,
        )
      : null;

  let regime: SwingMarketRegimeId = 'MODERATE_BULLISH';
  let label = 'Moderate Bullish';

  if (vix !== null && vix >= 22) {
    regime = 'HIGH_VOLATILITY';
    label = 'High-Volatility Phase';
  } else if (above50 === false && above200 === false && (nifty1M ?? 0) <= -3) {
    regime = 'BEARISH';
    label = 'Bearish Downtrend';
  } else if (above50 === false && above200 === true && (nifty1M ?? 0) <= -2) {
    regime = 'CORRECTION';
    label = 'Market Correction';
  } else if (above50 === true && above200 === true && (niftyAdx ?? 0) >= 24 && (nifty1M ?? 0) >= 2.5) {
    regime = 'STRONG_BULLISH';
    label = 'Strong Bullish Trend';
  } else if (above50 === true && above200 === false && (nifty1M ?? 0) >= 1.5) {
    regime = 'RECOVERY';
    label = 'Recovery Phase';
  } else if (above50 === true && (secPosPct ?? 60) < 40 && (nifty1M ?? 0) < 1) {
    regime = 'DISTRIBUTION';
    label = 'Distribution Phase';
  } else if (above50 === false && (secPosPct ?? 40) >= 55 && (nifty1M ?? 0) > -1) {
    regime = 'ACCUMULATION';
    label = 'Accumulation Phase';
  } else if (vix !== null && vix <= 12.2 && (niftyAdx ?? 20) < 18) {
    regime = 'LOW_VOLATILITY';
    label = 'Low-Volatility Squeeze';
  } else if ((niftyAdx ?? 20) < 18) {
    regime = 'RANGE_BOUND';
    label = 'Range-Bound Consolidation';
  } else if (above50 === true) {
    regime = 'MODERATE_BULLISH';
    label = 'Moderate Bullish';
  }

  let recommendedStrategies: SwingStrategyId[] = [];
  let avoidStrategies: SwingStrategyId[] = [];

  if (regime === 'STRONG_BULLISH' || regime === 'MODERATE_BULLISH') {
    recommendedStrategies = [
      'BREAKOUT_TRADING',
      'VCP',
      'BULL_FLAG_PENNANT',
      'EMA_PULLBACK',
      'RS_LEADERSHIP',
      'SECTOR_ROTATION_MOMENTUM',
      'DONCHIAN_BREAKOUT',
    ];
    avoidStrategies = [];
  } else if (regime === 'RECOVERY' || regime === 'ACCUMULATION') {
    recommendedStrategies = [
      'DOUBLE_BOTTOM_REVERSAL',
      'BREAKOUT_RETEST',
      'CUP_AND_HANDLE',
      'FIBONACCI_PULLBACK',
      'EARNINGS_MOMENTUM',
    ];
    avoidStrategies = [];
  } else if (regime === 'LOW_VOLATILITY' || regime === 'RANGE_BOUND') {
    recommendedStrategies = [
      'BB_KELTNER_SQUEEZE',
      'DARVAS_BOX',
      'BREAKOUT_RETEST',
      'VCP',
      'FIBONACCI_PULLBACK',
    ];
    avoidStrategies = ['DONCHIAN_BREAKOUT'];
  } else {
    // BEARISH / CORRECTION / DISTRIBUTION / HIGH_VOLATILITY
    recommendedStrategies = [
      'RS_LEADERSHIP',
      'BREAKOUT_RETEST',
      'DOUBLE_BOTTOM_REVERSAL',
      'SECTOR_ROTATION_MOMENTUM',
    ];
    avoidStrategies = ['BREAKOUT_TRADING', 'BULL_FLAG_PENNANT'];
  }

  const guidanceMap: Record<SwingMarketRegimeId, string> = {
    STRONG_BULLISH: 'Broad trend expansion — prioritize high-RS breakouts, VCPs, and 20 EMA pullbacks.',
    MODERATE_BULLISH: 'Constructive uptrend — blend EMA pullbacks, breakout retests, and leading sectors.',
    BEARISH: 'Defensive capital preservation — reject weak breakouts; enforce tight ATR stops and high fundamental quality.',
    RANGE_BOUND: 'Sideways index tape — favor Bollinger/Keltner squeezes, Darvas boxes, and verified support retests.',
    ACCUMULATION: 'Early institutional base-building — focus on double bottoms, cup bases, and rising RS leaders.',
    DISTRIBUTION: 'Narrowing breadth — tighten trailing stops and avoid extended late-stage breakouts.',
    HIGH_VOLATILITY: 'Elevated India VIX — widen stop buffers or halve position sizes; avoid chasing wide candles.',
    LOW_VOLATILITY: 'Compressed index volatility — prioritize Bollinger/Keltner Squeeze and VCP tight pivots.',
    CORRECTION: 'Healthy pullback above 200 EMA — monitor 50/100 EMA & Fibonacci retracements in strong fundamentals.',
    RECOVERY: 'Reclaiming 50 EMA — favor Double Bottom reversals, Earnings Momentum, and leading sector rotation.',
  };

  return {
    regime,
    label,
    breadthProxy: {
      nifty50Above50Ema: above50,
      nifty50Above200Ema: above200,
      nifty50Adx: niftyAdx,
      indiaVix: vix,
      nifty1MChangePct: nifty1M,
      nifty500ChangePct: params.nifty500ChangePct,
      sectorBreadthPctPositive: secPosPct,
      sampleAbove50EmaPct: params.sampleAbove50EmaPct ?? null,
      sampleAbove200EmaPct: params.sampleAbove200EmaPct ?? null,
      advanceDeclineRatio: params.advanceDeclineRatio ?? null,
      new52wHighsCount: params.new52wHighsCount ?? null,
      new52wLowsCount: params.new52wLowsCount ?? null,
    },
    recommendedStrategies,
    avoidStrategies,
    guidance: guidanceMap[regime],
  };
}

/**
 * Sector-aware Fundamental Quality Assessment (§11):
 * Properly treats Banks / NBFCs / Insurance differently from Industrial Corporates.
 */
export function evaluateSwingFundamentals(params: {
  metrics: FundamentalMetrics;
  sector: string;
  industry: string;
  ownership?: {
    promoterHoldingPct?: number | null;
    institutionalHoldingPct?: number | null;
    promoterPledgePct?: number | null;
    recentInsiderSummary?: string | null;
    publicationTimestamp?: string | null;
  };
  newsItems?: VerifiedNewsItem[];
}): SwingFundamentalAssessment {
  const { metrics, sector, industry, ownership, newsItems = [] } = params;
  const isFinancial = /\b(bank|nbfc|financial|insurance|housing finance|fintech)\b/i.test(
    `${sector} ${industry}`,
  );

  const passedChecks: SwingFundamentalAssessment['passedChecks'] = [];
  const failedChecks: SwingFundamentalAssessment['failedChecks'] = [];
  const unavailableChecks: string[] = [];

  const evalMetric = (
    label: string,
    val: number | null,
    passFn: (v: number) => boolean,
    fmt: (v: number) => string,
    benchmark: string,
  ) => {
    if (val === null || !Number.isFinite(val)) {
      unavailableChecks.push(label);
      return;
    }
    if (passFn(val)) {
      passedChecks.push({ label, value: fmt(val), benchmark });
    } else {
      failedChecks.push({ label, value: fmt(val), benchmark });
    }
  };

  evalMetric('Revenue Growth YoY', metrics.revenueGrowthYoYPct, (v) => v > 0, (v) => `${v.toFixed(1)}%`, '> 0%');
  evalMetric('Earnings / Profit Growth YoY', metrics.earningsGrowthYoYPct, (v) => v > 0, (v) => `${v.toFixed(1)}%`, '> 0%');
  evalMetric('Return on Equity (ROE)', metrics.roePct, (v) => v >= 12, (v) => `${v.toFixed(1)}%`, '>= 12%');
  evalMetric('Operating / Net Margin', metrics.operatingMarginPct ?? metrics.netMarginPct, (v) => v >= 10, (v) => `${v.toFixed(1)}%`, '>= 10%');

  if (!isFinancial) {
    evalMetric('ROCE (Capital Efficiency)', metrics.rocePct, (v) => v >= 15, (v) => `${v.toFixed(1)}%`, '>= 15%');
    evalMetric('Debt-to-Equity (Industrial)', metrics.debtToEquity, (v) => v <= 1.0, (v) => `${v.toFixed(2)}x`, '<= 1.0x');
    evalMetric('Free Cash Flow (Cr)', metrics.freeCashFlowCr, (v) => v > 0, (v) => `₹${v.toFixed(0)} Cr`, '> 0');
    evalMetric('Interest Coverage', metrics.interestCoverage, (v) => v >= 3, (v) => `${v.toFixed(1)}x`, '>= 3.0x');
  } else {
    // Financials: use Price-to-Book & Net Profit Margin instead of industrial Debt/Equity & OCF
    evalMetric('Price-to-Book (Financials)', metrics.priceToBook, (v) => v > 0 && v <= 4.5, (v) => `${v.toFixed(2)}x`, '<= 4.5x');
    unavailableChecks.push('CAR / GNPA / NIM (Verify quarterly RBI/exchange banking filing)');
  }

  evalMetric('Trailing P/E Valuation', metrics.trailingPE, (v) => v > 0 && v <= 55, (v) => `${v.toFixed(1)}x`, '<= 55x');

  // Promoter pledge & governance red flags
  const pledgePct = ownership?.promoterPledgePct ?? null;
  const govKeywords = /\b(sebi\s*(ban|order|probe|penalty)|fraud|default|auditor\s*resign|insolvency|asm|gsm|esm|suspension)\b/i;
  const govNewsHits = newsItems
    .filter((n) => govKeywords.test(`${n.headline} ${n.summary}`))
    .map((n) => `${n.sourceName}: ${n.headline}`);
  const governanceRiskFlag = govNewsHits.length > 0 || (pledgePct !== null && pledgePct > 25);

  const governanceNotes = [
    ...govNewsHits,
    ...(pledgePct !== null && pledgePct > 25
      ? [`Elevated promoter pledge ${pledgePct.toFixed(1)}% (>25% caution threshold).`]
      : []),
  ];

  const evaluatedCount = passedChecks.length + failedChecks.length;
  let baseRatio = evaluatedCount > 0 ? passedChecks.length / evaluatedCount : 0.45;
  if (metrics.piotroskiFScore.maxEvaluated >= 4) {
    const fRatio = metrics.piotroskiFScore.score / metrics.piotroskiFScore.maxEvaluated;
    baseRatio = baseRatio * 0.65 + fRatio * 0.35;
  }
  let score = Math.round(baseRatio * 100);
  if (governanceRiskFlag) score = Math.max(0, score - 25);

  return {
    sectorClassification: isFinancial ? 'FINANCIALS' : 'INDUSTRIAL_CORPORATE',
    scoreOutOf100: Math.min(100, Math.max(0, score)),
    availableFieldsCount: evaluatedCount,
    totalChecks: evaluatedCount + unavailableChecks.length,
    passedChecks,
    failedChecks,
    unavailableChecks,
    governanceRiskFlag,
    governanceNotes,
    ownershipDisclosures: {
      promoterHoldingPct: ownership?.promoterHoldingPct ?? null,
      institutionalHoldingPct: ownership?.institutionalHoldingPct ?? null,
      promoterPledgePct: pledgePct,
      recentInsiderSummary: ownership?.recentInsiderSummary ?? null,
      publicationTimestamp: ownership?.publicationTimestamp ?? null,
      statusNote:
        ownership?.promoterHoldingPct != null || ownership?.institutionalHoldingPct != null
          ? 'Latest disclosed ownership snapshot (exchange shareholding disclosures carry quarterly reporting lag, not live intraday flows).'
          : 'Detailed promoter pledge / insider shareholding table unavailable from current feed.',
    },
    metrics,
  };
}

export function classifySwingCorporateEvents(
  newsItems: VerifiedNewsItem[],
  maxHoldingDays = 20,
): {
  events: SwingCorporateEventItem[];
  newsRiskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  criticalBlackout: boolean;
  pointsOutOf5: number;
} {
  const events: SwingCorporateEventItem[] = newsItems.slice(0, 12).map((item) => {
    const text = `${item.headline} ${item.summary}`;
    let category: SwingCorporateEventItem['category'] = 'NEWS';
    if (/\b(q[1-4]\s*results|quarterly results|annual results|earnings|guidance)\b/i.test(text)) {
      category = 'RESULTS';
    } else if (/\b(dividend|split|bonus|rights issue|buyback|record date|ex-date)\b/i.test(text)) {
      category = 'CORPORATE_ACTION';
    } else if (/\b(order win|contract|capacity|expansion|commissioning|merger|acquisition)\b/i.test(text)) {
      category = 'ORDER_EXPANSION';
    } else if (/\b(sebi|rbi|policy|approval|usfda|regulatory|tax|tariff|rating)\b/i.test(text)) {
      category = 'REGULATORY_POLICY';
    } else if (/\b(promoter|insider|bulk deal|block deal|pledge)\b/i.test(text)) {
      category = 'INSIDER_PROMOTER';
    }

    const sentiment: SwingCorporateEventItem['sentiment'] =
      item.sentiment === 'Positive'
        ? 'POSITIVE'
        : item.sentiment === 'Negative'
          ? 'NEGATIVE'
          : /\b(probe|penalty|uncertain|volatile|mixed)\b/i.test(text)
            ? 'UNCERTAIN'
            : 'NEUTRAL';

    const highImpactFlag =
      category === 'RESULTS' ||
      category === 'REGULATORY_POLICY' ||
      /\b(sebi|fraud|default|downgrade|insolvency|asm|gsm)\b/i.test(text);

    return {
      title: item.headline,
      category,
      sentiment,
      eventDate: item.publishedDate || 'Recent',
      withinHoldingWindow: maxHoldingDays >= 2,
      highImpactFlag,
      sourceName: item.sourceName,
      url: item.url,
    };
  });

  const criticalBlackout = events.some((e) =>
    /\b(sebi\s*(ban|order|probe|penalty)|fraud|default|insolvency|trading suspension|asm stage|gsm stage)\b/i.test(
      e.title,
    ),
  );
  const negCount = events.filter((e) => e.sentiment === 'NEGATIVE').length;
  const posCount = events.filter((e) => e.sentiment === 'POSITIVE').length;
  const hasHighRisk = events.some((e) => e.highImpactFlag && e.sentiment !== 'POSITIVE');

  const newsRiskLevel: 'LOW' | 'MEDIUM' | 'HIGH' =
    criticalBlackout || negCount >= 2 || hasHighRisk
      ? 'HIGH'
      : negCount === 1 || events.some((e) => e.category === 'CORPORATE_ACTION')
        ? 'MEDIUM'
        : 'LOW';

  const pointsOutOf5 = criticalBlackout ? 0 : negCount >= 2 ? 1.5 : posCount > negCount ? 4.5 : 3.2;

  return { events, newsRiskLevel, criticalBlackout, pointsOutOf5 };
}

export interface SwingEvaluateParams {
  quote: QuoteSnapshot;
  dailyCandles: Candle[];
  weeklyCandles?: Candle[];
  monthlyCandles?: Candle[];
  hourlyCandles?: Candle[];
  candles30m?: Candle[];
  candles15m?: Candle[];
  niftyDailyCandles?: Candle[];
  sectorDailyCandles?: Candle[];
  fundamentals: FundamentalMetrics;
  ownership?: {
    promoterHoldingPct?: number | null;
    institutionalHoldingPct?: number | null;
    promoterPledgePct?: number | null;
    recentInsiderSummary?: string | null;
    publicationTimestamp?: string | null;
  };
  marketDepth?: MarketDepthSnapshot | null;
  newsItems?: VerifiedNewsItem[];
  regimeSummary: SwingMarketRegimeSummary;
  sectorRow?: SwingSectorRotationExtended | null;
  isFnoEligible?: boolean | null;
  fiiDiiNetPositive?: boolean | null;
  config?: Partial<SwingScreenerConfig>;
  weights?: Partial<SwingScoreWeights>;
  nowMs?: number;
  simulateStale?: boolean;
}

export function evaluateSwingSetup(params: SwingEvaluateParams): SwingSetupAnalysis {
  const {
    quote,
    dailyCandles,
    weeklyCandles = [],
    monthlyCandles = [],
    hourlyCandles = [],
    candles30m = [],
    candles15m = [],
    niftyDailyCandles = [],
    sectorDailyCandles = [],
    fundamentals: rawFundamentals,
    ownership,
    marketDepth = null,
    newsItems = [],
    regimeSummary,
    sectorRow = null,
    isFnoEligible = null,
    fiiDiiNetPositive = null,
    nowMs = Date.now(),
    simulateStale = false,
  } = params;

  const cfg: SwingScreenerConfig = { ...DEFAULT_SWING_SCREENER_CONFIG, ...(params.config ?? {}) };
  const rawWeights: SwingScoreWeights = { ...DEFAULT_SWING_WEIGHTS, ...(params.weights ?? {}) };

  const monthlyAgg = monthlyCandles.length >= 4 ? monthlyCandles : aggregateCandlesToMonthly(dailyCandles);
  const fourHourAgg = aggregateCandlesToSession4h(hourlyCandles);

  const technicals = buildSwingTechnicalProfile({
    dailyCandles,
    weeklyCandles,
    monthlyCandles: monthlyAgg,
    niftyDailyCandles,
    sectorDailyCandles,
    currentPrice: quote.price,
    config: cfg,
  });

  const mtfSeries: Partial<Record<SwingTimeframeId, Candle[]>> = {
    '1mo': monthlyAgg,
    '1wk': weeklyCandles.length >= 10 ? weeklyCandles : undefined,
    '1d': dailyCandles,
    '4h': fourHourAgg,
    '1h': hourlyCandles,
    '30m': candles30m,
    '15m': candles15m,
  };
  const multiTimeframe = buildSwingMultiTimeframeAnalysis(mtfSeries, nowMs);
  const chartPatterns = detectSwingChartPatterns(dailyCandles, technicals);
  const candlestickPatterns = detectSwingCandlestickPatterns(dailyCandles, technicals);
  const fundamentalAssessment = evaluateSwingFundamentals({
    metrics: rawFundamentals,
    sector: quote.sector,
    industry: quote.industry,
    ownership,
    newsItems,
  });

  const strategies = evaluateAllSwingStrategies({
    dailyCandles,
    tech: technicals,
    chartPatterns,
    fundamentals: rawFundamentals,
    sectorRow,
    newsItems,
    recommendedStrategies: regimeSummary.recommendedStrategies,
    config: cfg,
  });

  const triggeredStrategies = strategies
    .filter((s) => s.triggered)
    .sort((a, b) => {
      const aPref = a.regimePreferred ? 6 : 0;
      const bPref = b.regimePreferred ? 6 : 0;
      return b.confidenceScore + bPref - (a.confidenceScore + aPref);
    });

  const bestStrategy =
    triggeredStrategies[0] ??
    [...strategies].sort((a, b) => b.confidenceScore - a.confidenceScore)[0];

  const bearishChartPatterns = chartPatterns.filter((p) => p.direction === 'BEARISH_RISK');
  const bearishCandles = candlestickPatterns.filter((c) => c.polarity === 'BEARISH_RISK');

  // --- Direction Rule (§22): Default Delivery Long; Bearish signals serve ONLY as exit warnings/avoidance ---
  const trendBearish =
    !technicals.bullishConditions.aboveEma20 &&
    !technicals.bullishConditions.ema20Above50 &&
    (bearishChartPatterns.length > 0 || technicals.supertrend.direction === 'BEARISH');
  const direction: SwingSetupAnalysis['direction'] =
    triggeredStrategies.length === 0 && trendBearish ? 'BEARISH_EXIT_WARNING' : 'DELIVERY_LONG';

  // --- Liquidity & Market Cap Tier ---
  const cmp = quote.price;
  const avgVol = quote.avgVolume20d > 0 ? quote.avgVolume20d : technicals.volumeMa20 ?? 0;
  const avgDailyTradedValueCr = avgVol > 0 && cmp > 0 ? round2((avgVol * cmp) / 1e7) : 0;
  const mcap = quote.marketCapCr ?? rawFundamentals.marketCapCr ?? null;
  const marketCapTier: SwingSetupAnalysis['marketCapTier'] =
    mcap === null ? 'MICRO_OR_UNKNOWN' : mcap >= 20_000 ? 'LARGE' : mcap >= 5_000 ? 'MID' : 'SMALL';

  // --- Freshness & Circuit Check ---
  const dataTsMs = Date.parse(quote.dataTimestamp);
  const ageSec = Number.isFinite(dataTsMs) ? Math.max(0, (nowMs - dataTsMs) / 1000) : Infinity;
  const staleDetected = simulateStale || !Number.isFinite(dataTsMs) || ageSec > 5 * 86_400;

  const nearCircuit =
    (marketDepth?.upperCircuitLimit != null &&
      marketDepth.upperCircuitLimit > 0 &&
      cmp >= marketDepth.upperCircuitLimit * 0.996) ||
    (marketDepth?.lowerCircuitLimit != null &&
      marketDepth.lowerCircuitLimit > 0 &&
      cmp <= marketDepth.lowerCircuitLimit * 1.004);

  // --- Entry Price, Stale Chase Rejection, Stop-Loss, Trailing SL, and Targets (§17 & §18) ---
  const atr = technicals.atr14 ?? round2(Math.max(1, cmp * 0.024));
  const bestBullPattern = chartPatterns.find((p) => p.direction === 'BULLISH');
  const anchorLevel =
    bestStrategy.entryTriggerPrice ??
    bestBullPattern?.breakoutLevel ??
    technicals.ema.ema20 ??
    cmp;

  const entryIdeal = roundToTick(cmp);
  const entryLow = roundToTick(Math.max(0.05, Math.min(cmp * 0.985, anchorLevel * 0.995)));
  const entryHigh = roundToTick(cmp * 1.012);

  // Reject stale chases (> 1.75x ATR or > 5.5% above breakout pivot)
  const distAboveTrigger = anchorLevel > 0 ? (cmp - anchorLevel) / anchorLevel : 0;
  const staleEntryRejected =
    bestStrategy.category === 'BREAKOUT' &&
    bestStrategy.triggered &&
    (cmp - anchorLevel > atr * 1.85 || distAboveTrigger > 0.06);
  const staleEntryReason = staleEntryRejected
    ? `CMP ₹${cmp.toFixed(2)} is ${(distAboveTrigger * 100).toFixed(1)}% above breakout pivot ₹${anchorLevel.toFixed(2)} (>1.85x ATR chase). Wait for pullback.`
    : null;

  // Stop-loss: tighter structural support vs 1.75x ATR volatility buffer
  const structLow = Math.min(
    ...dailyCandles.slice(-15).map((c) => c.low),
  );
  const candidateStop = Math.max(
    cmp * 0.89,
    Math.min(
      cmp - atr * 1.65,
      bestStrategy.invalidationPrice ?? structLow,
      bestBullPattern?.riskLevel ?? structLow,
    ),
  );
  const stopLoss = roundToTick(Math.max(0.05, Math.min(candidateStop, cmp - Math.max(0.5, cmp * 0.018))));
  const invalidationLevel = roundToTick(Math.max(0.05, stopLoss - atr * 0.35));

  const riskPerShare = Math.max(0.1, entryIdeal - stopLoss);

  // Targets backed by valid technical levels (weekly/monthly pivots, resistance, Fib extensions, pattern targets)
  const technicalResistances = [
    technicals.weeklyPivots.r1,
    technicals.weeklyPivots.r2,
    technicals.monthlyPivots.r1,
    technicals.monthlyPivots.r2,
    technicals.fibonacci.ext1272,
    technicals.fibonacci.ext1618,
    bestBullPattern?.targetProjection ?? 0,
  ]
    .filter((v) => v > entryIdeal * 1.015)
    .sort((a, b) => a - b);

  const t1Floor = roundToTick(entryIdeal + riskPerShare * Math.max(1.5, cfg.minRewardToRisk));
  const target1 = roundToTick(
    Math.max(
      t1Floor,
      technicalResistances.find((r) => r >= entryIdeal + riskPerShare * 1.45) ?? t1Floor,
    ),
  );
  const target2Floor = roundToTick(Math.max(target1 + atr * 1.1, entryIdeal + riskPerShare * Math.max(2.0, cfg.preferredRewardToRisk)));
  const target2 = roundToTick(
    Math.max(
      target2Floor,
      technicalResistances.find((r) => r >= target2Floor * 0.98) ?? target2Floor,
    ),
  );
  const target3Floor = roundToTick(Math.max(target2 + atr * 1.3, entryIdeal + riskPerShare * 3.0));
  const target3 = roundToTick(
    Math.max(
      target3Floor,
      technicalResistances.find((r) => r >= target3Floor * 0.98) ?? target3Floor,
    ),
  );

  const rewardToRisk = round2((target2 - entryIdeal) / riskPerShare);
  const expectedGrossReturnPct = entryIdeal > 0 ? round2(((target2 - entryIdeal) / entryIdeal) * 100) : 0;
  // Indian delivery round-trip statutory costs (0.1% STT buy + 0.1% STT sell + stamp + txn + GST + slippage + DP amort ~ 0.38%)
  const estimatedRoundTripCostPct = 0.38;
  const expectedNetReturnPct = round2(expectedGrossReturnPct - estimatedRoundTripCostPct);

  const supportLevels = Array.from(
    new Set(
      [
        stopLoss,
        technicals.ema.ema20 ?? 0,
        technicals.ema.ema50 ?? 0,
        technicals.weeklyPivots.s1,
        technicals.anchoredVwap.value ?? 0,
      ]
        .filter((v) => v > 0 && v < cmp)
        .map((v) => roundToTick(v)),
    ),
  )
    .sort((a, b) => b - a)
    .slice(0, 4);

  const resistanceLevels = Array.from(
    new Set(
      [
        target1,
        target2,
        target3,
        technicals.weeklyPivots.r1,
        technicals.monthlyPivots.r1,
      ]
        .filter((v) => v > cmp)
        .map((v) => roundToTick(v)),
    ),
  )
    .sort((a, b) => a - b)
    .slice(0, 4);

  // Trailing Stop-Loss default selection (§21)
  const trailingMethod: SwingSetupAnalysis['trailingStopLoss']['method'] =
    technicals.supertrend.direction === 'BULLISH' && technicals.supertrend.value
      ? 'SUPERTREND_TRAIL'
      : technicals.ema.ema20
        ? 'EMA20_TRAIL'
        : 'ATR_TRAIL';
  const trailingVal = roundToTick(
    Math.max(
      stopLoss,
      trailingMethod === 'SUPERTREND_TRAIL'
        ? technicals.supertrend.value!
        : trailingMethod === 'EMA20_TRAIL'
          ? technicals.ema.ema20! * 0.992
          : cmp - atr * 1.5,
    ),
  );

  // --- Holding Period Estimation (§19 — explicitly uncertain) ---
  let holdingCategory: SwingHoldingCategory = bestStrategy.suggestedHolding;
  const atrPctEff = technicals.atrPct ?? 2.2;
  const targetDistPct = entryIdeal > 0 ? ((target2 - entryIdeal) / entryIdeal) * 100 : 6;
  const estimatedDaysRaw = Math.max(2, Math.min(30, Math.round((targetDistPct / Math.max(0.8, atrPctEff * 0.55)))));
  if (estimatedDaysRaw <= 5) holdingCategory = 'SHORT_SWING';
  else if (estimatedDaysRaw <= 15) holdingCategory = 'MEDIUM_SWING';
  else holdingCategory = 'EXTENDED_SWING';

  const holdingBucketLabel: SwingHoldingBucketLabel =
    estimatedDaysRaw <= 5
      ? '2–5 trading days'
      : estimatedDaysRaw <= 10
        ? '5–10 trading days'
        : estimatedDaysRaw <= 15
          ? '10–15 trading days'
          : '15–30 trading days';

  const estimatedHoldingDaysMin =
    holdingBucketLabel === '2–5 trading days'
      ? 2
      : holdingBucketLabel === '5–10 trading days'
        ? 5
        : holdingBucketLabel === '10–15 trading days'
          ? 10
          : 15;
  const estimatedHoldingDaysMax =
    holdingBucketLabel === '2–5 trading days'
      ? 5
      : holdingBucketLabel === '5–10 trading days'
        ? 10
        : holdingBucketLabel === '10–15 trading days'
          ? 15
          : 30;

  // --- News & Corporate Events (§15) ---
  const newsEval = classifySwingCorporateEvents(newsItems, estimatedHoldingDaysMax);

  // --- 10-Category Deterministic Scoring (§16) ---
  // Note: Honest F&O / institutional disclosure availability check (never fabricate OI/PCR)
  const fnoAvailable = false;
  const fiiAvailable = fiiDiiNetPositive !== null || ownership?.institutionalHoldingPct != null;
  const institutionalFnoAvailable = fnoAvailable || fiiAvailable;
  const fundamentalAvailable = fundamentalAssessment.availableFieldsCount > 0;

  const unavailableCategories: string[] = [];
  if (!institutionalFnoAvailable) unavailableCategories.push('Institutional & F&O Activity');
  if (!fundamentalAvailable) unavailableCategories.push('Fundamental Quality');

  const activeWeightSum =
    rawWeights.priceActionPatterns +
    rawWeights.trendMultiTimeframe +
    (fundamentalAvailable ? rawWeights.fundamentalQuality : 0) +
    rawWeights.volumeDelivery +
    rawWeights.relativeStrengthSector +
    rawWeights.momentumIndicators +
    rawWeights.marketRegimeSentiment +
    (institutionalFnoAvailable ? rawWeights.institutionalFno : 0) +
    rawWeights.rewardToRiskStructure +
    rawWeights.newsCorporateEvents;

  const scale = (w: number, avail = true) =>
    avail && activeWeightSum > 0 ? round2((w / activeWeightSum) * 100) : 0;

  const effW = {
    priceActionPatterns: scale(rawWeights.priceActionPatterns),
    trendMultiTimeframe: scale(rawWeights.trendMultiTimeframe),
    fundamentalQuality: scale(rawWeights.fundamentalQuality, fundamentalAvailable),
    volumeDelivery: scale(rawWeights.volumeDelivery),
    relativeStrengthSector: scale(rawWeights.relativeStrengthSector),
    momentumIndicators: scale(rawWeights.momentumIndicators),
    marketRegimeSentiment: scale(rawWeights.marketRegimeSentiment),
    institutionalFno: scale(rawWeights.institutionalFno, institutionalFnoAvailable),
    rewardToRiskStructure: scale(rawWeights.rewardToRiskStructure),
    newsCorporateEvents: scale(rawWeights.newsCorporateEvents),
  };

  // Sub-scores normalized 0..1 without redundant double-counting across correlated oscillators
  const bullPatBonus = chartPatterns.some((p) => p.direction === 'BULLISH' && p.status === 'BREAKOUT_CONFIRMED')
    ? 0.45
    : chartPatterns.some((p) => p.direction === 'BULLISH')
      ? 0.3
      : 0.1;
  const stratRatio = Math.min(1, bestStrategy.confidenceScore / 100) * 0.45;
  const candleSupportRatio = candlestickPatterns.some((c) => c.polarity === 'BULLISH') ? 0.12 : 0.03;
  const bearPatternPenalty = bearishChartPatterns.length > 0 ? 0.25 : 0;
  const paRatio = Math.max(0, Math.min(1, bullPatBonus + stratRatio + candleSupportRatio - bearPatternPenalty));

  const mtfBullCount = multiTimeframe.filter((t) => t.stance === 'BULLISH').length;
  const mtfAvailCount = Math.max(1, multiTimeframe.filter((t) => t.stance !== 'UNAVAILABLE').length);
  const emaAlignRatio =
    ((technicals.bullishConditions.aboveEma20 ? 1 : 0) +
      (technicals.bullishConditions.ema20Above50 ? 1 : 0) +
      (technicals.bullishConditions.ema50Above200 ? 1 : 0) +
      (technicals.bullishConditions.hhHlStructure ? 1 : 0)) /
    4;
  const trendRatio = Math.min(1, emaAlignRatio * 0.65 + (mtfBullCount / mtfAvailCount) * 0.35);

  const fundRatio = fundamentalAvailable ? fundamentalAssessment.scoreOutOf100 / 100 : 0;

  const rvolEff = technicals.rvol ?? 1;
  const volRatio = Math.min(
    1,
    (rvolEff >= 1.5 ? 0.45 : rvolEff >= 1.1 ? 0.28 : 0.12) +
      (technicals.bullishConditions.obvRising ? 0.25 : 0.05) +
      (technicals.bullishConditions.positiveCmf ? 0.18 : 0.03) +
      (technicals.bullishConditions.mfiAbove50 ? 0.12 : 0.02),
  );

  const rsM1 = technicals.rsVsNifty.m1 ?? 0;
  const rsM3 = technicals.rsVsNifty.m3 ?? 0;
  const secBoost =
    sectorRow?.quadrant === 'Leading'
      ? 0.32
      : sectorRow?.quadrant === 'Improving'
        ? 0.24
        : 0.08;
  const rsRatio = Math.max(
    0,
    Math.min(1, secBoost + (rsM1 > 3 ? 0.36 : rsM1 > 0 ? 0.24 : 0.06) + (rsM3 > 5 ? 0.32 : rsM3 > 0 ? 0.2 : 0.05)),
  );

  const momRatio = Math.min(
    1,
    (technicals.bullishConditions.rsi50to70 ? 0.32 : (technicals.rsi14 ?? 50) > 70 ? 0.18 : 0.08) +
      (technicals.bullishConditions.adxAbove20 ? 0.26 : 0.08) +
      (technicals.bullishConditions.macdBullish ? 0.24 : 0.05) +
      (technicals.bullishConditions.supertrendBullish ? 0.18 : 0),
  );

  const regRatio =
    regimeSummary.regime === 'STRONG_BULLISH'
      ? 0.96
      : regimeSummary.regime === 'MODERATE_BULLISH' || regimeSummary.regime === 'RECOVERY'
        ? 0.82
        : regimeSummary.regime === 'RANGE_BOUND' || regimeSummary.regime === 'LOW_VOLATILITY' || regimeSummary.regime === 'ACCUMULATION'
          ? 0.62
          : 0.32;

  const instRatio = institutionalFnoAvailable
    ? Math.min(
        1,
        (fiiDiiNetPositive === true ? 0.55 : fiiDiiNetPositive === false ? 0.25 : 0.4) +
          ((ownership?.institutionalHoldingPct ?? 0) >= 15 ? 0.45 : 0.25),
      )
    : 0;

  const rrRatio =
    rewardToRisk >= 2.5 ? 1.0 : rewardToRisk >= 2.0 ? 0.88 : rewardToRisk >= 1.5 ? 0.72 : 0.25;

  const newsRatio = Math.min(1, newsEval.pointsOutOf5 / 5);

  const mkCat = (
    key: keyof SwingScoreWeights,
    label: string,
    baseMax: number,
    effMax: number,
    ratio: number,
    avail: boolean,
    rationale: string,
    unavailableReason?: string,
  ): SwingCategoryScore => {
    const net = avail ? round2(effMax * ratio) : 0;
    const deducted = avail ? round2(Math.max(0, effMax - net)) : 0;
    return {
      key,
      label,
      baseMaxWeight: baseMax,
      effectiveWeight: effMax,
      rawScore: round2(ratio * 100),
      deductedPoints: deducted,
      netScore: net,
      available: avail,
      unavailableReason,
      rationale,
    };
  };

  const categoryBreakdown: SwingCategoryScore[] = [
    mkCat(
      'priceActionPatterns',
      'Price Action & Chart Patterns',
      rawWeights.priceActionPatterns,
      effW.priceActionPatterns,
      paRatio,
      true,
      `Primary strategy: ${bestStrategy.name}; ${chartPatterns.filter((p) => p.direction === 'BULLISH').length} bullish patterns, ${bearishChartPatterns.length} bearish risk warnings.`,
    ),
    mkCat(
      'trendMultiTimeframe',
      'Trend & Multi-Timeframe Alignment',
      rawWeights.trendMultiTimeframe,
      effW.trendMultiTimeframe,
      trendRatio,
      true,
      `${mtfBullCount}/${mtfAvailCount} active timeframes bullish; EMA20>EMA50: ${technicals.bullishConditions.ema20Above50 ? 'Yes' : 'No'}.`,
    ),
    mkCat(
      'fundamentalQuality',
      'Fundamental Quality',
      rawWeights.fundamentalQuality,
      effW.fundamentalQuality,
      fundRatio,
      fundamentalAvailable,
      fundamentalAvailable
        ? `${fundamentalAssessment.passedChecks.length}/${fundamentalAssessment.availableFieldsCount} ${fundamentalAssessment.sectorClassification === 'FINANCIALS' ? 'financials' : 'corporate'} benchmarks passed.`
        : 'Fundamental filing fields unavailable; weight redistributed.',
      fundamentalAvailable ? undefined : 'Fundamental disclosures unavailable.',
    ),
    mkCat(
      'volumeDelivery',
      'Volume & Delivery',
      rawWeights.volumeDelivery,
      effW.volumeDelivery,
      volRatio,
      true,
      `Daily RVOL ${rvolEff.toFixed(2)}x · OBV ${technicals.obvRising ? 'Rising' : 'Flat/Falling'} · EOD delivery report unavailable until post-market NSE file.`,
    ),
    mkCat(
      'relativeStrengthSector',
      'Relative Strength & Sector Rotation',
      rawWeights.relativeStrengthSector,
      effW.relativeStrengthSector,
      rsRatio,
      true,
      `1M RS vs Nifty: ${rsM1.toFixed(1)}% · 3M RS: ${rsM3.toFixed(1)}% · Sector ${sectorRow?.quadrant ?? 'Neutral'}.`,
    ),
    mkCat(
      'momentumIndicators',
      'Momentum Indicators',
      rawWeights.momentumIndicators,
      effW.momentumIndicators,
      momRatio,
      true,
      `RSI ${technicals.rsi14?.toFixed(1) ?? 'N/A'} · ADX ${technicals.adx14?.toFixed(1) ?? 'N/A'} · MACD ${technicals.bullishConditions.macdBullish ? 'Bullish' : 'Neutral'}.`,
    ),
    mkCat(
      'marketRegimeSentiment',
      'Market Regime & Sentiment',
      rawWeights.marketRegimeSentiment,
      effW.marketRegimeSentiment,
      regRatio,
      true,
      `Regime: ${regimeSummary.label} (VIX ${regimeSummary.breadthProxy.indiaVix?.toFixed(1) ?? 'N/A'}).`,
    ),
    mkCat(
      'institutionalFno',
      'Institutional & F&O Activity',
      rawWeights.institutionalFno,
      effW.institutionalFno,
      instRatio,
      institutionalFnoAvailable,
      institutionalFnoAvailable
        ? `Macro FII/DII & disclosed institutional ownership context (F&O OI feed pending subscription).`
        : 'No live NSE F&O OI or shareholding disclosure available — weight redistributed.',
      institutionalFnoAvailable ? undefined : 'F&O OI & institutional disclosures unavailable.',
    ),
    mkCat(
      'rewardToRiskStructure',
      'Risk-to-Reward & Trade Structure',
      rawWeights.rewardToRiskStructure,
      effW.rewardToRiskStructure,
      rrRatio,
      true,
      `Net Target 2 R:R 1:${rewardToRisk.toFixed(2)} after estimated delivery statutory costs.`,
    ),
    mkCat(
      'newsCorporateEvents',
      'News & Corporate Event Risk',
      rawWeights.newsCorporateEvents,
      effW.newsCorporateEvents,
      newsRatio,
      true,
      `Event risk: ${newsEval.newsRiskLevel} (${newsEval.events.length} verified items audited).`,
    ),
  ];

  const swingScore = Math.min(
    100,
    Math.max(0, Math.round(categoryBreakdown.reduce((s, c) => s + c.netScore, 0))),
  );
  const technicalScore = Math.min(
    100,
    Math.max(
      0,
      Math.round(
        (paRatio * 0.35 + trendRatio * 0.25 + momRatio * 0.2 + volRatio * 0.1 + rsRatio * 0.1) * 100,
      ),
    ),
  );
  const fundamentalScore = fundamentalAssessment.scoreOutOf100;

  // --- Mandatory Screening & Risk Exclusions (§3 & §16) ---
  const hardGatesTriggered: string[] = [];
  const exclusionReasons: string[] = [];

  if (staleDetected) {
    hardGatesTriggered.push('Stale or missing market feed timestamp.');
  }
  if (dailyCandles.length < 50) {
    hardGatesTriggered.push(`Insufficient historical daily OHLCV bars (${dailyCandles.length}/50 minimum).`);
  }
  if (cmp < cfg.minPrice) {
    exclusionReasons.push(`CMP ₹${cmp.toFixed(2)} below ₹${cfg.minPrice} penny-stock floor.`);
  }
  if (mcap !== null && mcap < cfg.minMarketCapCr) {
    exclusionReasons.push(`Market cap ₹${mcap.toFixed(0)} Cr below ₹${cfg.minMarketCapCr} Cr minimum.`);
  }
  if (avgDailyTradedValueCr < cfg.minAvgDailyTradedValueCr) {
    exclusionReasons.push(`Avg daily traded value ₹${avgDailyTradedValueCr.toFixed(2)} Cr below ₹${cfg.minAvgDailyTradedValueCr} Cr.`);
  }
  if (technicals.atrPct !== null && (technicals.atrPct < cfg.minAtrPct || technicals.atrPct > cfg.maxAtrPct)) {
    exclusionReasons.push(`ATR% ${technicals.atrPct.toFixed(2)}% outside ${cfg.minAtrPct}%–${cfg.maxAtrPct}% swing band.`);
  }
  if (rewardToRisk < cfg.minRewardToRisk) {
    hardGatesTriggered.push(`Reward-to-risk 1:${rewardToRisk.toFixed(2)} below minimum 1:${cfg.minRewardToRisk}.`);
  }
  if (nearCircuit && cfg.excludeSurveillanceAndRestricted) {
    hardGatesTriggered.push('Trading near exchange circuit band (illiquid execution/exit risk).');
  }
  if (newsEval.criticalBlackout || fundamentalAssessment.governanceRiskFlag) {
    hardGatesTriggered.push('Regulatory / ASM-GSM / Governance risk disclosure flagged.');
  }
  if (staleEntryRejected && staleEntryReason) {
    hardGatesTriggered.push(staleEntryReason);
  }
  if (bestStrategy.category === 'BREAKOUT' && (technicals.rvol ?? 0) < cfg.minBreakoutRvol) {
    exclusionReasons.push(`Breakout RVOL ${(technicals.rvol ?? 0).toFixed(2)}x below ${cfg.minBreakoutRvol}x requirement.`);
  }
  if (direction === 'BEARISH_EXIT_WARNING') {
    hardGatesTriggered.push('Bearish trend/breakdown structure — delivery swing longs blocked (exit warning only).');
  }

  const classification: SwingSetupAnalysis['classification'] =
    swingScore >= 90
      ? 'EXCELLENT_SWING'
      : swingScore >= 80
        ? 'STRONG_SWING'
        : swingScore >= 70
          ? 'WATCHLIST'
          : swingScore >= 60
            ? 'WEAK'
            : 'REJECT';

  const eligible =
    hardGatesTriggered.length === 0 &&
    exclusionReasons.length === 0 &&
    swingScore >= cfg.minSwingScore;

  const status: SwingSetupAnalysis['status'] =
    hardGatesTriggered.length > 0
      ? 'BLOCKED'
      : eligible
        ? 'QUALIFIED'
        : swingScore >= 70 && exclusionReasons.length <= 1
          ? 'WATCHLIST'
          : 'AVOID';

  // Conflicting evidence surfaced transparently (§16 & §26)
  const conflictingEvidence: string[] = [
    ...bestStrategy.conflictingNotes,
    ...bearishChartPatterns.map((p) => `Bearish risk pattern: ${p.name} (${p.status})`),
    ...bearishCandles.map((c) => `Bearish candle alert (${c.isoDate}): ${c.name}`),
    ...(technicals.rsi14 !== null && technicals.rsi14 > 73
      ? [`RSI-14 elevated at ${technicals.rsi14.toFixed(1)} — pullback before entry advisable.`]
      : []),
    ...(fundamentalAssessment.failedChecks.map(
      (f) => `Fundamental check missed: ${f.label} (${f.value}, benchmark ${f.benchmark})`,
    )),
  ];

  // Default illustrative size on ₹5L capital @ 1% risk with 3.5% overnight gap stress (§20)
  const effGapRiskPerShare = Math.max(riskPerShare, entryIdeal * 0.035) + entryIdeal * 0.004;
  const riskBudgetDefault = 500_000 * 0.01;
  const recommendedPositionSizeDefault = Math.max(
    0,
    Math.min(
      Math.floor((500_000 * 0.15) / Math.max(1, entryIdeal)),
      Math.floor(riskBudgetDefault / Math.max(0.5, effGapRiskPerShare)),
    ),
  );

  const riskLevel: SwingSetupAnalysis['riskLevel'] =
    (technicals.atrPct ?? 2.5) >= 4.2 || newsEval.newsRiskLevel === 'HIGH' || regimeSummary.regime === 'HIGH_VOLATILITY'
      ? 'HIGH'
      : (technicals.atrPct ?? 2.5) <= 2.6 && newsEval.newsRiskLevel === 'LOW'
        ? 'LOW'
        : 'MEDIUM';

  const tradeReasoning: string[] = [
    `${bestStrategy.name}: ${bestStrategy.rationale}`,
    `Trend & MTF: ${mtfBullCount}/${mtfAvailCount} timeframes bullish; EMA 20/50/200 alignment (${technicals.ema.ema20?.toFixed(1) ?? 'N/A'} / ${technicals.ema.ema50?.toFixed(1) ?? 'N/A'} / ${technicals.ema.ema200?.toFixed(1) ?? 'N/A'}).`,
    `Relative Strength: 1M ${technicals.rsVsNifty.m1?.toFixed(1) ?? 'N/A'}%, 3M ${technicals.rsVsNifty.m3?.toFixed(1) ?? 'N/A'}% vs Nifty 50; Sector quadrant: ${sectorRow?.quadrant ?? 'Neutral'}.`,
    `Fundamental Quality: ${fundamentalAssessment.scoreOutOf100}/100 (${fundamentalAssessment.passedChecks.length}/${fundamentalAssessment.availableFieldsCount} verified checks passed).`,
  ];

  const invalidationConditions: string[] = [
    `Daily close below Stop-Loss ₹${stopLoss.toFixed(2)} or Hard Invalidation ₹${invalidationLevel.toFixed(2)} exits trade.`,
    `Failed breakout back below ₹${(bestStrategy.entryTriggerPrice ?? entryLow).toFixed(2)} or Supertrend reversal invalidates thesis.`,
    `Adverse earnings surprise, regulatory shock, or holding period expiry (${estimatedHoldingDaysMax} sessions without target follow-through) triggers exit — never average down or convert into an involuntary long-term hold.`,
  ];

  const signalExpiryDateIst = addTradingDaysIst(nowMs, 5);
  const dataSources = Array.from(
    new Set([
      quote.sourceName,
      rawFundamentals.sourceName,
      ...(marketDepth ? [marketDepth.sourceName] : []),
      ...(newsItems.length > 0 ? ['Verified Financial RSS / Search Disclosures'] : []),
    ]),
  );

  return {
    symbol: quote.symbol,
    ticker: quote.ticker,
    exchange: quote.exchange,
    companyName: quote.companyName,
    sector: quote.sector,
    industry: quote.industry,
    isin: quote.isin,
    cmp: round2(cmp),
    changePct: round2(quote.changePct),
    marketCapCr: mcap,
    marketCapTier,
    avgDailyTradedValueCr,
    isFnoEligible,

    swingScore,
    technicalScore,
    fundamentalScore,
    isCalibratedProbability: false,
    classification,
    status,
    eligible,
    direction,
    primaryStrategy: bestStrategy.strategyId,
    primaryStrategyLabel: SWING_STRATEGY_LABELS[bestStrategy.strategyId],
    strategies,

    holdingCategory,
    holdingBucketLabel,
    estimatedHoldingDaysMin,
    estimatedHoldingDaysMax,
    holdingUncertainNote:
      'Uncertain statistical horizon estimate only (ATR & historical volatility dependent); target timing is never guaranteed.',

    entryRange: { low: entryLow, ideal: entryIdeal, high: entryHigh },
    entryModes: {
      immediate: eligible
        ? `Immediate delivery confirmation between ₹${entryLow.toFixed(2)} and ₹${entryHigh.toFixed(2)}.`
        : 'Conditions not yet met — hold off immediate entry.',
      conditionalBreakout: bestStrategy.entryTriggerPrice,
      pullbackZone: `₹${(technicals.ema.ema20 ?? entryLow).toFixed(2)} – ₹${entryIdeal.toFixed(2)}`,
      staggeredTranches: [
        { tranche: 'Tranche 1 (Initial Confirmation)', pct: 50, price: entryIdeal },
        { tranche: 'Tranche 2 (Pullback / Breakout Add)', pct: 50, price: entryLow },
      ],
      limitOrderPrice: entryLow,
      staleEntryRejected,
      staleEntryReason,
    },
    signalExpiryDateIst,

    target1,
    target2,
    target3,
    stopLoss,
    trailingStopLoss: {
      method: trailingMethod,
      level: trailingVal,
      rationale: `${trailingMethod} tracks upside trend without premature stop-outs while locking gains.`,
    },
    invalidationLevel,
    supportLevels,
    resistanceLevels,
    rewardToRisk,
    expectedGrossReturnPct,
    estimatedRoundTripCostPct,
    expectedNetReturnPct,

    riskLevel,
    newsRiskLevel: newsEval.newsRiskLevel,
    recommendedPositionSizeDefault,

    rsPercentileUniverse: null,
    sectorStrengthSummary: sectorRow
      ? `${sectorRow.sector} (${sectorRow.quadrant} · 5D ${sectorRow.change5D?.toFixed(1) ?? 'N/A'}% / 20D ${sectorRow.change20D?.toFixed(1) ?? 'N/A'}% / 60D ${sectorRow.change60D?.toFixed(1) ?? 'N/A'}%)`
      : `${quote.sector} benchmark unavailable`,
    sectorQuadrant: sectorRow?.quadrant ?? 'Unavailable',
    marketRegimeSummary: `${regimeSummary.label} — ${regimeSummary.guidance}`,
    institutionalActivitySummary: fundamentalAssessment.ownershipDisclosures.statusNote,

    categoryBreakdown,
    scoreWeightRedistributed: unavailableCategories.length > 0,
    unavailableCategories,
    conflictingEvidence,

    technicals,
    multiTimeframe,
    chartPatterns,
    candlestickPatterns,
    fundamentals: fundamentalAssessment,

    deliveryMetrics: {
      deliveryPct: null,
      deliveryQty: null,
      trend5d10d20d: 'Unavailable (requires NSE post-close EOD MTO CSV publication)',
      status: 'UNAVAILABLE_PRE_CLOSE_OR_FEED',
      note: 'Delivery % is never fabricated and is never interpreted as standalone proof of institutional buying.',
    },

    fnoMetrics: {
      available: false,
      futuresPrice: null,
      openInterest: null,
      oiChangePct: null,
      buildupType: 'UNAVAILABLE',
      pcr: null,
      expiryRiskNote: isFnoEligible
        ? 'F&O derivative expiry week requires tighter position monitoring.'
        : 'Cash delivery equity evaluation.',
      notice:
        'Live NSE/broker F&O OI & PCR feed unsubscribed; Institutional & F&O category weight proportionally redistributed where unavailable.',
    },

    corporateEvents: newsEval.events,
    newsItems,
    marketDepth,

    tradeReasoning,
    invalidationConditions,
    exclusionReasons,
    hardGatesTriggered,

    dataSources,
    dataTimestamp: quote.dataTimestamp,
    dataTimestampIst: formatIstTimestamp(quote.dataTimestamp),
    evaluatedAtIst: formatIstTimestamp(nowMs),
    disclaimer:
      'Uncalibrated quantitative swing research only. Not SEBI-registered investment advice; delivery & gap risks apply and no return or timing is guaranteed.',
  };
}
