import {
  DEFAULT_BTST_SCREENER_CONFIG,
  DEFAULT_BTST_WEIGHTS,
  type BtstCandlestickMatch,
  type BtstCategoryScore,
  type BtstChartPatternMatch,
  type BtstExitMonitorItem,
  type BtstScheduleSlotStatus,
  type BtstScheduleState,
  type BtstScoreWeights,
  type BtstScreenerConfig,
  type BtstSetupAnalysis,
  type BtstTechnicalProfile,
  type BtstTimeframeSignal,
} from '../shared/btstTypes.js';
import type {
  Candle,
  MarketDepthSnapshot,
  QuoteSnapshot,
  VerifiedNewsItem,
} from '../shared/types.js';
import {
  buildBtstTechnicalProfile,
  buildMultiTimeframeAnalysis,
} from './btstIndicators.js';
import {
  detectBtstCandlestickPatterns,
  detectBtstChartPatterns,
} from './btstPatterns.js';
import { round2 } from './indicators.js';

// NSE India major trading holidays (YYYY-MM-DD) for schedule gating
const NSE_HOLIDAYS: Record<string, string> = {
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

export function roundToTick(price: number, tickSize = 0.05): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  const effTick = price < 1 ? 0.01 : tickSize;
  return round2(Math.round(price / effTick) * effTick);
}

export function formatIstTimestamp(dateInput: Date | string | number = new Date()): string {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }) + ' IST';
}

export function computeBtstScheduleState(nowMs = Date.now()): BtstScheduleState {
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
  const holidayName = NSE_HOLIDAYS[isoDate] ?? null;
  const isHoliday = holidayName !== null;

  let marketStatus: BtstScheduleState['marketStatus'] = 'POST_MARKET';
  if (isHoliday) marketStatus = 'CLOSED_HOLIDAY';
  else if (isWeekend) marketStatus = 'CLOSED_WEEKEND';
  else if (mins < 9 * 60) marketStatus = 'PRE_OPEN';
  else if (mins >= 9 * 60 && mins < 9 * 60 + 15) marketStatus = 'PRE_OPEN';
  else if (mins >= 9 * 60 + 15 && mins < 15 * 60 + 30) marketStatus = 'OPEN';
  else marketStatus = 'POST_MARKET';

  const slotDefs: Array<{
    id: BtstScheduleSlotStatus['id'];
    timeIst: string;
    minTrigger: number;
    label: string;
    purpose: string;
  }> = [
    { id: '09:15', timeIst: '09:15 IST', minTrigger: 9 * 60 + 15, label: 'Market Open & Gap Audit', purpose: 'Monitor prior BTST exit triggers & ORB leaders' },
    { id: '12:00', timeIst: '12:00 IST', minTrigger: 12 * 60, label: 'Mid-Session Strength', purpose: 'Screen sustained VWAP & sector leadership' },
    { id: '14:30', timeIst: '14:30 IST', minTrigger: 14 * 60 + 30, label: 'BTST Shortlist Scan', purpose: 'Build top liquid F&O / Nifty 500 candidates' },
    { id: '15:00', timeIst: '15:00 IST', minTrigger: 15 * 60, label: 'Closing Breakout Confirm', purpose: 'Verify RVOL surge & 15m/30m volume spikes' },
    { id: '15:15', timeIst: '15:15 IST', minTrigger: 15 * 60 + 15, label: 'Execution Readiness', purpose: 'Final CLP > 80% & bid-ask spread validation' },
    { id: '15:25', timeIst: '15:25 IST', minTrigger: 15 * 60 + 25, label: 'Final Pre-Close Audit', purpose: 'Confirm institutional closing accumulation' },
    { id: 'POST_MARKET', timeIst: '16:15 IST', minTrigger: 16 * 60 + 15, label: 'Post-Market Settlement', purpose: 'Review NSE delivery report & corporate filings' },
    { id: 'NEXT_PREOPEN', timeIst: '09:00 IST (T+1)', minTrigger: 24 * 60, label: 'Next-Day Exit Prep', purpose: 'Check GIFT Nifty, global futures & pre-open' },
  ];

  let currentOrNextSlot: BtstScheduleSlotStatus['id'] = '09:15';
  if (!isWeekend && !isHoliday) {
    const active = [...slotDefs].reverse().find((s) => mins >= s.minTrigger);
    currentOrNextSlot = active ? active.id : '09:15';
  } else {
    currentOrNextSlot = 'NEXT_PREOPEN';
  }

  const slots: BtstScheduleSlotStatus[] = slotDefs.map((s) => ({
    id: s.id,
    timeIst: s.timeIst,
    label: s.label,
    purpose: s.purpose,
    active: currentOrNextSlot === s.id,
    completedToday: !isWeekend && !isHoliday && mins >= s.minTrigger && s.id !== 'NEXT_PREOPEN',
  }));

  const note = isHoliday
    ? `NSE/BSE closed for ${holidayName}. Scheduled intraday scans paused; manual historical evaluation active.`
    : isWeekend
      ? 'Weekend market recess. Showing latest verified session setup with manual evaluation.'
      : marketStatus === 'OPEN'
        ? 'NSE/BSE live session active. Intraday candles marked live/incomplete until bar close.'
        : 'Market outside 09:15–15:30 IST live hours. Latest completed session bars evaluated.';

  return {
    istNow: formatIstTimestamp(now),
    istTimeShort: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} IST`,
    marketStatus,
    isHoliday,
    holidayName,
    currentOrNextSlot,
    slots,
    note,
  };
}

const EVENT_RISK_KEYWORDS: Array<{ pattern: RegExp; tag: string; severity: 'HIGH' | 'CRITICAL' }> = [
  { pattern: /\b(quarterly results|q[1-4]\s*results|earnings|board meeting)\b/i, tag: 'Earnings / Board Meeting', severity: 'HIGH' },
  { pattern: /\b(sebi\s*(order|probe|ban|penalty|notice)|ed raid|fraud|default|insolvency)\b/i, tag: 'Regulatory / Legal Shock', severity: 'CRITICAL' },
  { pattern: /\b(ex-dividend|record date|bonus|stock split|rights issue|buyback)\b/i, tag: 'Corporate Action Ex-Date', severity: 'HIGH' },
  { pattern: /\b(pledge|promoter selling|block deal discount|downgrade)\b/i, tag: 'Promoter / Rating Risk', severity: 'HIGH' },
  { pattern: /\b(rbi\s*(policy|mpc|rate decision))\b/i, tag: 'RBI Policy Event', severity: 'HIGH' },
];

export function classifyBtstNewsEvents(items: VerifiedNewsItem[]): {
  eventTags: string[];
  overnightEventRisk: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  blackoutFlag: boolean;
  negativeShockFlag: boolean;
  pointsDelta: number;
} {
  const tags = new Set<string>();
  let criticalCount = 0;
  let highCount = 0;
  let negCount = 0;
  let posCount = 0;

  for (const item of items) {
    const text = `${item.headline} ${item.summary}`;
    if (item.sentiment === 'Negative') negCount++;
    if (item.sentiment === 'Positive') posCount++;
    for (const rule of EVENT_RISK_KEYWORDS) {
      if (rule.pattern.test(text)) {
        tags.add(rule.tag);
        if (rule.severity === 'CRITICAL') criticalCount++;
        else highCount++;
      }
    }
  }

  const blackoutFlag = criticalCount > 0;
  const negativeShockFlag = negCount >= 2 && negCount > posCount;
  const overnightEventRisk: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' =
    blackoutFlag
      ? 'CRITICAL'
      : highCount > 0 || negativeShockFlag
        ? 'HIGH'
        : negCount === 1
          ? 'MEDIUM'
          : 'LOW';

  const pointsDelta = blackoutFlag ? -5 : negativeShockFlag ? -3 : posCount > negCount ? 4 : 2;
  return {
    eventTags: Array.from(tags),
    overnightEventRisk,
    blackoutFlag,
    negativeShockFlag,
    pointsDelta,
  };
}

export interface BtstEvaluateParams {
  quote: QuoteSnapshot;
  dailyCandles: Candle[];
  intradayCandles?: Candle[];
  seriesByTf?: Partial<Record<'1wk' | '1d' | '1h' | '30m' | '15m' | '5m', Candle[]>>;
  niftyDailyCandles?: Candle[];
  sectorDailyCandles?: Candle[];
  marketDepth?: MarketDepthSnapshot | null;
  newsItems?: VerifiedNewsItem[];
  indiaVix?: number | null;
  niftyChangePct?: number | null;
  sectorChangePct?: number | null;
  isFnoEligible?: boolean | null;
  config?: Partial<BtstScreenerConfig>;
  weights?: Partial<BtstScoreWeights>;
  nowMs?: number;
  simulateStale?: boolean;
}

export function evaluateBtstSetup(params: BtstEvaluateParams): BtstSetupAnalysis {
  const {
    quote,
    dailyCandles,
    intradayCandles = [],
    seriesByTf = {},
    niftyDailyCandles = [],
    sectorDailyCandles = [],
    marketDepth = null,
    newsItems = [],
    indiaVix = null,
    niftyChangePct = null,
    sectorChangePct = null,
    isFnoEligible = null,
    nowMs = Date.now(),
    simulateStale = false,
  } = params;

  const cfg: BtstScreenerConfig = { ...DEFAULT_BTST_SCREENER_CONFIG, ...(params.config ?? {}) };
  const rawWeights: BtstScoreWeights = { ...DEFAULT_BTST_WEIGHTS, ...(params.weights ?? {}) };

  const technicals: BtstTechnicalProfile = buildBtstTechnicalProfile({
    dailyCandles,
    intradayCandles,
    currentPrice: quote.price,
    dayHigh: quote.dayHigh,
    dayLow: quote.dayLow,
    niftyDailyCandles,
    sectorDailyCandles,
    nowMs,
  });

  const multiTimeframe: BtstTimeframeSignal[] = buildMultiTimeframeAnalysis(
    {
      '1wk': seriesByTf['1wk'],
      '1d': seriesByTf['1d'] ?? dailyCandles,
      '1h': seriesByTf['1h'],
      '30m': seriesByTf['30m'],
      '15m': seriesByTf['15m'] ?? intradayCandles,
      '5m': seriesByTf['5m'],
    },
    nowMs,
  );

  const chartPatterns: BtstChartPatternMatch[] = detectBtstChartPatterns(dailyCandles, intradayCandles);
  const candlestickPatterns: BtstCandlestickMatch[] = detectBtstCandlestickPatterns(dailyCandles);

  // Compute liquidity / ADTV in Crores (avgVolume20d * price / 1e7)
  const avgVol = quote.avgVolume20d > 0 ? quote.avgVolume20d : technicals.volumeMa20 ?? 0;
  const avgDailyTradedValueCr =
    avgVol > 0 && quote.price > 0 ? round2((avgVol * quote.price) / 1e7) : 0;

  // Bid-Ask spread % & depth buying pressure when Angel One / broker depth is active
  const spreadPct =
    marketDepth && marketDepth.spreadInr !== null && quote.price > 0
      ? round2((marketDepth.spreadInr / quote.price) * 100)
      : null;
  const totalDepthQty = marketDepth ? marketDepth.totalBuyQty + marketDepth.totalSellQty : 0;
  const buyingPressurePct =
    marketDepth && totalDepthQty > 0
      ? round2((marketDepth.totalBuyQty / totalDepthQty) * 100)
      : null;

  // Freshness & stale detection (4 days covers weekends cleanly; simulateStale tests rejection)
  const dataTsMs = Date.parse(quote.dataTimestamp);
  const ageSec = Number.isFinite(dataTsMs) ? Math.max(0, (nowMs - dataTsMs) / 1000) : Infinity;
  const staleDetected = simulateStale || !Number.isFinite(dataTsMs) || ageSec > 5 * 86_400;

  // Circuit-bound guard when broker depth provides circuit limits
  const nearUpperCircuit =
    marketDepth?.upperCircuitLimit != null &&
    marketDepth.upperCircuitLimit > 0 &&
    quote.price >= marketDepth.upperCircuitLimit * 0.996;
  const nearLowerCircuit =
    marketDepth?.lowerCircuitLimit != null &&
    marketDepth.lowerCircuitLimit > 0 &&
    quote.price <= marketDepth.lowerCircuitLimit * 1.004;

  // --- Levels Calculation (Entry range, T1/T2/T3, Stop-Loss, Invalidation, R:R, Net Return) ---
  const cmp = quote.price;
  const atr = technicals.atr14 ?? round2(Math.max(cmp * 0.018, 0.5));
  const bestPattern = chartPatterns[0];

  const entryLow = roundToTick(Math.max(0.05, Math.min(cmp * 0.996, technicals.vwap ?? cmp * 0.996)));
  const entryIdeal = roundToTick(cmp);
  const entryHigh = roundToTick(cmp * 1.004);

  // Stop-loss: tighter of 1.25x ATR below entry or nearest pivot/swing support
  const candSupport =
    bestPattern?.invalidationLevel && bestPattern.invalidationLevel < cmp
      ? bestPattern.invalidationLevel
      : technicals.standardPivots.s1 > 0 && technicals.standardPivots.s1 < cmp
        ? technicals.standardPivots.s1
        : cmp - atr * 1.25;
  const atrStop = cmp - atr * 1.25;
  const rawStop = Math.max(cmp * 0.94, Math.min(atrStop, candSupport));
  const stopLoss = roundToTick(Math.max(0.05, Math.min(rawStop, cmp - Math.max(0.1, cmp * 0.008))));
  const invalidationLevel = roundToTick(Math.max(0.05, stopLoss - atr * 0.3));

  const riskPerShare = Math.max(0.05, entryIdeal - stopLoss);
  const minT1ForPreferred = entryIdeal + riskPerShare * Math.max(1.5, cfg.minRewardToRisk);
  const target1 = roundToTick(
    Math.max(
      entryIdeal + atr * 1.35,
      technicals.standardPivots.r1 > entryIdeal * 1.01 ? technicals.standardPivots.r1 : minT1ForPreferred,
    ),
  );
  const target2 = roundToTick(
    Math.max(
      target1 + atr * 0.9,
      entryIdeal + riskPerShare * Math.max(2.0, cfg.preferredRewardToRisk),
      bestPattern && bestPattern.measuredTarget > target1 ? bestPattern.measuredTarget : target1 * 1.015,
    ),
  );
  const target3 = roundToTick(Math.max(target2 + atr * 1.0, entryIdeal + riskPerShare * 2.8));

  const rewardToRisk = round2((target2 - entryIdeal) / riskPerShare);
  const expectedGrossReturnPct = entryIdeal > 0 ? round2(((target2 - entryIdeal) / entryIdeal) * 100) : 0;
  // Indian delivery round-trip statutory charges (~0.225% STT/Txn/Stamp/GST) + 10 bps slippage + DP charge amort.
  const estimatedChargesPct = 0.35;
  const expectedNetReturnPct = round2(expectedGrossReturnPct - estimatedChargesPct);

  // Support & resistance levels sorted
  const supportLevels = Array.from(
    new Set(
      [
        stopLoss,
        technicals.standardPivots.s1,
        technicals.ema.ema20 ?? 0,
        technicals.standardPivots.s2,
      ]
        .filter((v) => v > 0 && v < cmp)
        .map((v) => roundToTick(v)),
    ),
  )
    .sort((a, b) => b - a)
    .slice(0, 3);

  const resistanceLevels = Array.from(
    new Set(
      [
        technicals.standardPivots.r1,
        target1,
        target2,
        technicals.standardPivots.r2,
      ]
        .filter((v) => v > cmp)
        .map((v) => roundToTick(v)),
    ),
  )
    .sort((a, b) => a - b)
    .slice(0, 3);

  // News & overnight event classification
  const newsEval = classifyBtstNewsEvents(newsItems);

  // --- Hard Eligibility & Screening Checks (Spec §3 & §12) ---
  const exclusionReasons: string[] = [];
  const hardGatesTriggered: string[] = [];

  if (staleDetected) {
    hardGatesTriggered.push('Stale or missing market feed timestamp.');
  }
  if (dailyCandles.length < 30) {
    hardGatesTriggered.push(`Insufficient historical OHLCV bars (${dailyCandles.length}/30 required).`);
  }
  if (cmp < cfg.minPrice) {
    exclusionReasons.push(`Price ₹${cmp.toFixed(2)} below minimum ₹${cfg.minPrice}.`);
  }
  if (quote.marketCapCr !== null && quote.marketCapCr < cfg.minMarketCapCr) {
    exclusionReasons.push(`Market cap ₹${quote.marketCapCr.toFixed(0)} Cr below ₹${cfg.minMarketCapCr} Cr.`);
  }
  if (avgDailyTradedValueCr < cfg.minAvgDailyTradedValueCr) {
    exclusionReasons.push(
      `Avg daily traded value ₹${avgDailyTradedValueCr.toFixed(2)} Cr below ₹${cfg.minAvgDailyTradedValueCr} Cr.`,
    );
  }
  const effectiveRvol = technicals.intradayCumRvol ?? technicals.rvol ?? 0;
  if (effectiveRvol < cfg.minRvol) {
    exclusionReasons.push(`Relative volume ${effectiveRvol.toFixed(2)}x below ${cfg.minRvol}x threshold.`);
  }
  if (quote.changePct < cfg.minDailyMovePct || quote.changePct > cfg.maxDailyMovePct) {
    exclusionReasons.push(
      `Daily move ${quote.changePct.toFixed(2)}% outside +${cfg.minDailyMovePct}% to +${cfg.maxDailyMovePct}% window.`,
    );
  }
  if (technicals.atrPct !== null && (technicals.atrPct < cfg.minAtrPct || technicals.atrPct > cfg.maxAtrPct)) {
    exclusionReasons.push(
      `ATR% ${technicals.atrPct.toFixed(2)}% outside ${cfg.minAtrPct}%–${cfg.maxAtrPct}% window.`,
    );
  }
  if (technicals.clpPct !== null && technicals.clpPct < cfg.minClpPct) {
    exclusionReasons.push(`Closing Location % ${technicals.clpPct.toFixed(1)}% below ${cfg.minClpPct}% cutoff.`);
  }
  if (spreadPct !== null && spreadPct > cfg.maxSpreadPct) {
    hardGatesTriggered.push(`Bid-ask spread ${spreadPct.toFixed(2)}% exceeds ${cfg.maxSpreadPct}% limit.`);
  }
  if (nearUpperCircuit || nearLowerCircuit) {
    hardGatesTriggered.push('Stock is trading near exchange circuit band (illiquid execution risk).');
  }
  if (rewardToRisk < cfg.minRewardToRisk) {
    hardGatesTriggered.push(`Reward-to-risk ${rewardToRisk.toFixed(2)}x below minimum 1:${cfg.minRewardToRisk}.`);
  }
  if (newsEval.blackoutFlag) {
    hardGatesTriggered.push(`Critical overnight event blackout: ${newsEval.eventTags.join(', ')}.`);
  }
  if (cfg.requireBrokerEligibility && quote.exchange === 'BSE' && avgDailyTradedValueCr < 5) {
    hardGatesTriggered.push('Broker BTST illiquidity / T2T risk guard triggered.');
  }

  // --- 9-Category Quantitative Scoring Model (Spec §12) ---
  // Note: F&O feed requires authenticated NSE/broker derivatives OI subscription;
  // when unavailable or non-F&O, its weight is proportionally redistributed across active categories!
  const fnoAvailable = false; // Strict honesty: never fabricate OI / PCR until live OI feed is wired

  const activeBaseWeightSum =
    rawWeights.priceActionBreakout +
    rawWeights.volumeDelivery +
    rawWeights.trendEmaAlignment +
    rawWeights.momentumIndicators +
    rawWeights.marketSectorStrength +
    (fnoAvailable ? rawWeights.fnoPositioning : 0) +
    rawWeights.closingStrengthVwap +
    rawWeights.newsOvernightRisk +
    rawWeights.rewardToRiskRatio;

  const scale = (base: number, isAvailable = true): number => {
    if (!isAvailable || activeBaseWeightSum <= 0) return 0;
    return round2((base / activeBaseWeightSum) * 100);
  };

  // Compute normalized 0..1 ratio for each category, then multiply by effectiveWeight
  // 1. Price action & breakout (base 20)
  const confirmedPatterns = chartPatterns.filter((p) => p.status === 'BREAKOUT_CONFIRMED').length;
  const topCandleQ = candlestickPatterns[0]?.qualityScore ?? 0;
  const priceActionRatio = Math.min(
    1,
    0.2 +
      (confirmedPatterns >= 2 ? 0.5 : confirmedPatterns === 1 ? 0.35 : chartPatterns.length > 0 ? 0.2 : 0) +
      (topCandleQ >= 75 ? 0.3 : topCandleQ >= 65 ? 0.18 : 0),
  );

  // 2. Volume & delivery (base 15) — uses RVOL, last 15m/30m surge, OBV rising, CMF > 0 (no fabricated delivery)
  const volRatioScore = Math.min(
    1,
    (effectiveRvol >= 2.0 ? 0.45 : effectiveRvol >= 1.5 ? 0.35 : effectiveRvol >= 1.1 ? 0.2 : 0.05) +
      (technicals.bullishChecks.risingObv ? 0.22 : 0) +
      (technicals.bullishChecks.positiveCmf ? 0.2 : 0) +
      ((technicals.last30mVolRatio ?? 1) >= 1.3 ? 0.13 : 0.04),
  );

  // 3. Trend & EMA alignment (base 15)
  const trendRatio = Math.min(
    1,
    (technicals.bullishChecks.priceAboveEmaStack ? 0.45 : technicals.ema.ema9 && cmp > technicals.ema.ema9 ? 0.25 : 0.05) +
      (technicals.bullishChecks.above200Ema ? 0.25 : 0.05) +
      (technicals.bullishChecks.bullishSupertrend ? 0.2 : 0) +
      (technicals.bullishChecks.adxAbove20 && technicals.bullishChecks.plusDiAboveMinusDi ? 0.1 : 0),
  );

  // 4. Momentum indicators (base 10)
  const momRatio = Math.min(
    1,
    (technicals.bullishChecks.rsi55to70 ? 0.42 : technicals.rsi14 && technicals.rsi14 >= 50 ? 0.24 : 0.06) +
      (technicals.bullishChecks.bullishMacd ? 0.3 : 0.06) +
      (technicals.mfi14 !== null && technicals.mfi14 >= 55 ? 0.16 : 0.05) +
      (technicals.stochRsi.k !== null && technicals.stochRsi.k > (technicals.stochRsi.d ?? 50) ? 0.12 : 0.04),
  );

  // 5. Market & sector strength (base 10)
  const vixSafe = indiaVix === null || indiaVix <= 18;
  const niftyOk = niftyChangePct === null || niftyChangePct >= -0.35;
  const sectorOk = sectorChangePct === null || sectorChangePct >= 0;
  const rsOk = (technicals.rsVsNiftyPct ?? 0) > 0;
  const mktSecRatio = Math.min(
    1,
    (vixSafe ? 0.3 : 0.08) + (niftyOk ? 0.25 : 0.06) + (sectorOk ? 0.25 : 0.08) + (rsOk ? 0.2 : 0.05),
  );

  // 7. Closing strength & VWAP (base 10)
  const clp = technicals.clpPct ?? 50;
  const closeVwapRatio = Math.min(
    1,
    (clp >= 85 ? 0.58 : clp >= 75 ? 0.44 : clp >= 60 ? 0.26 : 0.08) +
      (technicals.bullishChecks.aboveVwap ? 0.42 : 0.1),
  );

  // 8. News & overnight risk (base 5)
  const newsRatio = newsEval.blackoutFlag
    ? 0
    : newsEval.overnightEventRisk === 'HIGH'
      ? 0.35
      : newsEval.overnightEventRisk === 'MEDIUM'
        ? 0.65
        : 0.92;

  // 9. Risk-to-reward ratio (base 5)
  const rrRatio =
    rewardToRisk >= 2.2 ? 1 : rewardToRisk >= 1.8 ? 0.85 : rewardToRisk >= 1.5 ? 0.7 : 0.2;

  const makeCat = (
    key: keyof BtstScoreWeights,
    label: string,
    baseWeight: number,
    ratio: number,
    available: boolean,
    rationale: string,
  ): BtstCategoryScore => {
    const effW = scale(baseWeight, available);
    const awarded = available ? round2(effW * Math.max(0, Math.min(1, ratio))) : 0;
    const deducted = available ? round2(Math.max(0, effW - awarded)) : 0;
    return {
      key,
      label,
      baseWeight,
      effectiveWeight: effW,
      pointsAwarded: awarded,
      pointsDeducted: deducted,
      netScore: awarded,
      available,
      rationale,
    };
  };

  const categoryBreakdown: BtstCategoryScore[] = [
    makeCat(
      'priceActionBreakout',
      'Price Action & Breakout',
      rawWeights.priceActionBreakout,
      priceActionRatio,
      true,
      chartPatterns.length > 0
        ? `${confirmedPatterns} confirmed chart breakout(s); top candlestick ${candlestickPatterns[0]?.name ?? 'N/A'}.`
        : 'No verified chart breakout pattern detected in lookback window.',
    ),
    makeCat(
      'volumeDelivery',
      'Volume & Accumulation',
      rawWeights.volumeDelivery,
      volRatioScore,
      true,
      `RVOL ${effectiveRvol.toFixed(2)}x · OBV ${technicals.obvRising ? 'rising' : 'flat'} · CMF ${technicals.cmf20 ?? 'N/A'} (EOD delivery not yet published).`,
    ),
    makeCat(
      'trendEmaAlignment',
      'Trend & EMA Alignment',
      rawWeights.trendEmaAlignment,
      trendRatio,
      true,
      `EMA9/20/50 stack ${technicals.bullishChecks.priceAboveEmaStack ? 'bullish' : 'partial'} · Supertrend ${technicals.supertrend.direction ?? 'N/A'}.`,
    ),
    makeCat(
      'momentumIndicators',
      'Momentum Indicators',
      rawWeights.momentumIndicators,
      momRatio,
      true,
      `RSI(14) ${technicals.rsi14 ?? 'N/A'} · MACD ${technicals.bullishChecks.bullishMacd ? 'bullish' : 'neutral'} · MFI ${technicals.mfi14 ?? 'N/A'}.`,
    ),
    makeCat(
      'marketSectorStrength',
      'Market & Sector Strength',
      rawWeights.marketSectorStrength,
      mktSecRatio,
      true,
      `RS vs Nifty ${technicals.rsVsNiftyPct !== null ? `${technicals.rsVsNiftyPct}%` : 'N/A'} · India VIX ${indiaVix ?? 'N/A'}.`,
    ),
    makeCat(
      'fnoPositioning',
      'F&O Positioning',
      rawWeights.fnoPositioning,
      0,
      fnoAvailable,
      'F&O option-chain OI feed unavailable; weight proportionally redistributed across active categories.',
    ),
    makeCat(
      'closingStrengthVwap',
      'Closing Strength & VWAP',
      rawWeights.closingStrengthVwap,
      closeVwapRatio,
      true,
      `CLP ${clp.toFixed(1)}% · Price ${technicals.bullishChecks.aboveVwap ? 'above' : 'below'} VWAP ₹${technicals.vwap ?? 'N/A'}.`,
    ),
    makeCat(
      'newsOvernightRisk',
      'News & Overnight Risk',
      rawWeights.newsOvernightRisk,
      newsRatio,
      true,
      newsEval.eventTags.length > 0
        ? `Flagged events: ${newsEval.eventTags.join(', ')}`
        : 'No negative overnight regulatory or earnings blackout flags in scanned headlines.',
    ),
    makeCat(
      'rewardToRiskRatio',
      'Risk-to-Reward Ratio',
      rawWeights.rewardToRiskRatio,
      rrRatio,
      true,
      `Net reward-to-risk ${rewardToRisk.toFixed(2)}R (Target 2 ₹${target2} vs SL ₹${stopLoss}).`,
    ),
  ];

  const rawTotalScore = Math.round(
    categoryBreakdown.reduce((s, c) => s + c.netScore, 0),
  );
  const btstScore = Math.max(0, Math.min(100, rawTotalScore));

  // Hard gates block actionable signal regardless of score
  const hardBlocked = hardGatesTriggered.length > 0;
  let classification: BtstSetupAnalysis['classification'] = 'WEAK';
  if (hardBlocked || btstScore < 60) classification = 'REJECTED';
  else if (btstScore >= 90) classification = 'EXCELLENT';
  else if (btstScore >= 80) classification = 'STRONG';
  else if (btstScore >= 70) classification = 'WATCHLIST';
  else classification = 'WEAK';

  const eligible = !hardBlocked && exclusionReasons.length === 0 && btstScore >= cfg.minScore;

  let signal: BtstSetupAnalysis['signal'] = 'AVOID';
  if (hardBlocked) signal = 'BLOCKED';
  else if (btstScore >= 90 && exclusionReasons.length === 0) signal = 'STRONG_BUY';
  else if (btstScore >= 80 && exclusionReasons.length === 0) signal = 'BUY';
  else if (btstScore >= 70) signal = 'WATCHLIST';
  else signal = 'AVOID';

  const atrVal = technicals.atrPct ?? 2.5;
  const riskLevel: BtstSetupAnalysis['riskLevel'] =
    newsEval.overnightEventRisk === 'CRITICAL' || newsEval.overnightEventRisk === 'HIGH' || atrVal > 4.2 || (indiaVix !== null && indiaVix > 20)
      ? 'HIGH'
      : atrVal > 2.8 || (indiaVix !== null && indiaVix > 15)
        ? 'MEDIUM'
        : 'LOW';

  const setupReasoning: string[] = [];
  if (chartPatterns.length > 0) {
    const p = chartPatterns[0];
    setupReasoning.push(
      `Detected ${p.name} (quality ${p.qualityScore}/100) breaking ₹${p.breakoutPrice.toFixed(2)} with measured target ₹${p.measuredTarget.toFixed(2)}.`,
    );
  }
  if (candlestickPatterns.length > 0) {
    const c = candlestickPatterns[0];
    setupReasoning.push(
      `Candlestick confirmation: ${c.name} (body ${c.bodyPct}%, volume ${c.volumeRatio}x 20D avg).`,
    );
  }
  if (technicals.clpPct !== null) {
    setupReasoning.push(
      `Closing Location Percentage (CLP) at ${technicals.clpPct.toFixed(1)}%${
        technicals.bullishChecks.aboveVwap ? ' while holding above session VWAP' : ''
      }.`,
    );
  }
  if (technicals.bullishChecks.priceAboveEmaStack) {
    setupReasoning.push('Bullish short/medium EMA stack confirmed (Price > EMA9 > EMA20 > EMA50).');
  }
  if (setupReasoning.length === 0) {
    setupReasoning.push('Evaluated deterministically across 18 technical indicators and 6 timeframes.');
  }

  const overnightRiskAssessment: string[] = [
    `Volatility profile: ATR(14) is ${technicals.atrPct?.toFixed(2) ?? 'N/A'}% (Risk tier: ${riskLevel}).`,
    `Overnight news/event posture: ${newsEval.overnightEventRisk}${
      newsEval.eventTags.length > 0 ? ` (${newsEval.eventTags.join(', ')})` : ' (no event blackout detected)'
    }.`,
    'F&O OI derivatives & pre-close NSE final delivery reports are excluded until live exchange settlement.',
  ];

  const invalidationConditions: string[] = [
    `Hard Stop-Loss breach below ₹${stopLoss.toFixed(2)} or Thesis Invalidation below ₹${invalidationLevel.toFixed(2)}.`,
    `Immediate exit review if T+1 opens below VWAP ₹${(technicals.vwap ?? cmp).toFixed(2)} with heavy selling pressure.`,
    ...hardGatesTriggered,
  ];

  const volumePriceDivergence: BtstSetupAnalysis['volumeDelivery']['volumePriceDivergence'] =
    quote.changePct > 0.5 && effectiveRvol >= 1.3 && technicals.obvRising
      ? 'POSITIVE'
      : quote.changePct > 1.0 && effectiveRvol < 0.85
        ? 'BEARISH_DIVERGENCE'
        : 'NEUTRAL';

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
    marketCapCr: quote.marketCapCr,
    avgDailyTradedValueCr,
    entryRange: {
      low: entryLow,
      ideal: entryIdeal,
      high: entryHigh,
    },
    target1,
    target2,
    target3,
    stopLoss,
    invalidationLevel,
    supportLevels,
    resistanceLevels,
    expectedGrossReturnPct,
    expectedNetReturnPct,
    estimatedChargesPct,
    rewardToRisk,
    btstScore,
    classification,
    riskLevel,
    signal,
    eligible,
    exclusionReasons,
    hardGatesTriggered,
    categoryBreakdown,
    fnoWeightRedistributed: !fnoAvailable,
    marketSentimentSummary: `India VIX ${indiaVix ?? 'Unavailable'} · NIFTY 50 ${
      niftyChangePct !== null ? `${niftyChangePct >= 0 ? '+' : ''}${niftyChangePct.toFixed(2)}%` : 'Unavailable'
    }`,
    sectorSentimentSummary: `${quote.sector} ${
      sectorChangePct !== null ? `${sectorChangePct >= 0 ? '+' : ''}${sectorChangePct.toFixed(2)}%` : '1D neutral'
    } · RS vs Nifty ${
      technicals.rsVsNiftyPct !== null ? `${technicals.rsVsNiftyPct >= 0 ? '+' : ''}${technicals.rsVsNiftyPct.toFixed(2)}%` : 'N/A'
    }`,
    setupReasoning,
    overnightRiskAssessment,
    invalidationConditions,
    technicals,
    multiTimeframe,
    chartPatterns,
    candlestickPatterns,
    volumeDelivery: {
      rvol: technicals.rvol,
      intradayCumRvol: technicals.intradayCumRvol,
      last15mVolRatio: technicals.last15mVolRatio,
      last30mVolRatio: technicals.last30mVolRatio,
      obvRising: technicals.obvRising,
      volumePriceDivergence,
      spreadPct,
      depthAvailable: marketDepth !== null,
      buyingPressurePct,
      deliveryPct: null,
      deliveryQty: null,
      deliveryTrend: 'Awaiting post-market NSE Bhavcopy / Delivery publication',
      deliveryStatus: 'Post-market official NSE delivery data is not fabricated pre-close.',
    },
    fnoMetrics: {
      isFnoEligible,
      feedStatus: 'UNAVAILABLE_UNCONFIGURED',
      notice: 'Authenticated NSE/Broker F&O option chain feed unconfigured; F&O category weight proportionally redistributed.',
      oiChangePct: null,
      pcr: null,
      longBuildupDetected: null,
    },
    newsAndEvents: {
      items: newsItems.slice(0, 6),
      eventTags: newsEval.eventTags,
      overnightEventRisk: newsEval.overnightEventRisk,
      blackoutFlag: newsEval.blackoutFlag,
      negativeShockFlag: newsEval.negativeShockFlag,
    },
    dataSource: quote.sourceName,
    dataTimestamp: quote.dataTimestamp,
    lastUpdatedIst: formatIstTimestamp(quote.dataTimestamp),
    staleDetected,
    marketDepth,
    candlesDaily: dailyCandles.slice(-90),
  };
}

/**
 * Evaluate Next-Day Exit Monitoring rules (Spec §16) with deterministic dedupe keys.
 */
export function evaluateBtstExitSignals(
  positions: Array<{
    symbol: string;
    ticker: string;
    entryPrice: number;
    target1: number;
    target2: number;
    stopLoss: number;
    cmp: number;
    vwap: number | null;
  }>,
  nowMs = Date.now(),
): BtstExitMonitorItem[] {
  const istNow = new Date(nowMs);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(istNow);
  const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? '10');
  const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const mins = hh * 60 + mm;
  const dateKey = istNow.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

  const alerts: BtstExitMonitorItem[] = [];

  for (const pos of positions) {
    const pnlPct = pos.entryPrice > 0 ? round2(((pos.cmp - pos.entryPrice) / pos.entryPrice) * 100) : 0;
    let action: BtstExitMonitorItem['action'] = 'HOLD_FOR_TARGET2';
    let severity: BtstExitMonitorItem['severity'] = 'INFO';
    let message = `Holding ₹${pos.cmp.toFixed(2)} (${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}%) toward Target 2 ₹${pos.target2.toFixed(2)}.`;

    if (pos.cmp <= pos.stopLoss) {
      action = 'EXIT_STOP_LOSS';
      severity = 'HIGH';
      message = `Stop-loss ₹${pos.stopLoss.toFixed(2)} breached at CMP ₹${pos.cmp.toFixed(2)} (${pnlPct.toFixed(2)}%). Exit immediately.`;
    } else if (pos.cmp >= pos.target2) {
      action = 'BOOK_PROFIT_GAP_UP';
      severity = 'HIGH';
      message = `Target 2 ₹${pos.target2.toFixed(2)} achieved (+${pnlPct.toFixed(2)}%). Book full profit or trail tight.`;
    } else if (pos.cmp >= pos.target1) {
      action = 'TRAIL_STOP_TO_COST';
      severity = 'MEDIUM';
      message = `Target 1 ₹${pos.target1.toFixed(2)} hit (+${pnlPct.toFixed(2)}%). Trail stop-loss up to entry cost ₹${pos.entryPrice.toFixed(2)}.`;
    } else if (pos.vwap !== null && pos.cmp < pos.vwap && pnlPct < 0.2 && mins >= 9 * 60 + 30) {
      action = 'EXIT_VWAP_BREAK';
      severity = 'MEDIUM';
      message = `Price ₹${pos.cmp.toFixed(2)} slipped below intraday VWAP ₹${pos.vwap.toFixed(2)}. Review early exit.`;
    } else if (mins >= 14 * 60 + 45) {
      action = 'TIME_EXIT_REVIEW';
      severity = 'MEDIUM';
      message = `Late-session T+1 time exit review (${hh}:${String(mm).padStart(2, '0')} IST): decide profit booking vs roll.`;
    }

    const dedupeKey = `${dateKey}:${pos.symbol}:${action}`;
    alerts.push({
      id: dedupeKey,
      symbol: pos.symbol,
      ticker: pos.ticker,
      entryPrice: pos.entryPrice,
      cmp: pos.cmp,
      target1: pos.target1,
      target2: pos.target2,
      stopLoss: pos.stopLoss,
      vwap: pos.vwap,
      pnlPct,
      action,
      severity,
      message,
      dedupeKey,
      evaluatedAtIst: formatIstTimestamp(nowMs),
    });
  }

  return alerts;
}
