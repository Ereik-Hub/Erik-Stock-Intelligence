import { GoogleGenAI } from '@google/genai';
import { formatIstTimestamp } from '../src/quant/btstEngine.js';
import { computeEMA, round2 } from '../src/quant/indicators.js';
import {
  classifySwingMarketRegime,
  computeSwingScheduleState,
  evaluateSwingSetup,
} from '../src/quant/swingEngine.js';
import { aggregateCandlesToMonthly } from '../src/quant/swingIndicators.js';
import {
  DEFAULT_SWING_SCREENER_CONFIG,
  DEFAULT_SWING_WEIGHTS,
  type SwingBacktestRequest,
  type SwingMarketContextResponse,
  type SwingScanResponse,
  type SwingScanRow,
  type SwingScoreWeights,
  type SwingScreenerConfig,
  type SwingSectorRotationExtended,
  type SwingSetupAnalysis,
} from '../src/shared/swingTypes.js';
import type { Candle, ChartRange, VerifiedNewsItem } from '../src/shared/types.js';
import { SECTOR_INDICES } from '../src/shared/universe.js';
import { fetchBtstMarketSentiment, getBtstProviderStatuses } from './btstService.js';
import { GeminiServiceError } from './geminiService.js';
import { fetchChartCandles, fetchFullStockBundle } from './marketData.js';
import { fetchRssIndianMarketNews } from './newsFeed.js';
import { getHorizonScanCandidates, resolveSymbolInput } from './universeRegistry.js';

let cachedSwingContext: { data: SwingMarketContextResponse; expiresAt: number } | null = null;
let cachedSectorRot60d: { data: SwingSectorRotationExtended[]; expiresAt: number } | null = null;

function resolveSectorIndexSymbol(sector: string): string | null {
  const upper = sector.toUpperCase();
  const match = SECTOR_INDICES.find((s) => upper.includes(s.sector.toUpperCase()));
  return match?.indexSymbol ?? null;
}

function calcReturnBars(candles: Candle[], bars: number): number | null {
  if (candles.length <= bars) return null;
  const last = candles[candles.length - 1]?.close ?? 0;
  const base = candles[candles.length - 1 - bars]?.close ?? 0;
  return base > 0 ? round2(((last - base) / base) * 100) : null;
}

async function fetchExtendedSectorRotation(nifty60dReturn: number | null): Promise<SwingSectorRotationExtended[]> {
  if (cachedSectorRot60d && Date.now() < cachedSectorRot60d.expiresAt) {
    return cachedSectorRot60d.data;
  }

  const settled = await Promise.allSettled(
    SECTOR_INDICES.map(async (s): Promise<SwingSectorRotationExtended> => {
      const { candles } = await fetchChartCandles(s.indexSymbol, '6mo', '1d');
      const change5D = calcReturnBars(candles, 5);
      const change10D = calcReturnBars(candles, 10);
      const change20D = calcReturnBars(candles, 20);
      const change60D = calcReturnBars(candles, 60);
      const rsVsNifty =
        change60D !== null && nifty60dReturn !== null
          ? round2(change60D - nifty60dReturn)
          : change20D;

      let quadrant: SwingSectorRotationExtended['quadrant'] = 'Lagging';
      if ((rsVsNifty ?? 0) >= 0 && (change20D ?? 0) >= 0) quadrant = 'Leading';
      else if ((rsVsNifty ?? 0) < 0 && (change10D ?? change5D ?? 0) > 0) quadrant = 'Improving';
      else if ((rsVsNifty ?? 0) >= 0 && (change10D ?? change5D ?? 0) < 0) quadrant = 'Weakening';

      return {
        sector: s.sector,
        indexSymbol: s.indexSymbol,
        change5D,
        change10D,
        change20D,
        change60D,
        rsVsNifty,
        quadrant,
      };
    }),
  );

  const rows = settled
    .filter((r): r is PromiseFulfilledResult<SwingSectorRotationExtended> => r.status === 'fulfilled')
    .map((r) => r.value)
    .sort((a, b) => (b.rsVsNifty ?? -999) - (a.rsVsNifty ?? -999));

  if (rows.length > 0) {
    cachedSectorRot60d = { data: rows, expiresAt: Date.now() + 90_000 };
  }
  return rows;
}

export async function fetchSwingMarketContext(): Promise<SwingMarketContextResponse> {
  const schedule = computeSwingScheduleState();
  if (cachedSwingContext && Date.now() < cachedSwingContext.expiresAt) {
    return {
      ...cachedSwingContext.data,
      schedule,
    };
  }

  const [btstSentiment, nifty1y] = await Promise.all([
    fetchBtstMarketSentiment(),
    fetchChartCandles('^NSEI', '1y', '1d').catch(() => null),
  ]);

  const niftyCandles = nifty1y?.candles ?? [];
  const nifty60dReturn = calcReturnBars(niftyCandles, 60);
  const sectorRotation = await fetchExtendedSectorRotation(nifty60dReturn);

  const regime = classifySwingMarketRegime({
    niftyCandles,
    indiaVix: btstSentiment.indiaVix.value,
    nifty500ChangePct: btstSentiment.nifty500.changePct,
    sectorRotation,
  });

  const niftyCloses = niftyCandles.map((c) => c.close);
  const e50Arr = computeEMA(niftyCloses, 50);
  const e200Arr = computeEMA(niftyCloses, 200);
  const ema50 = e50Arr[e50Arr.length - 1] ?? null;
  const ema200 = e200Arr[e200Arr.length - 1] ?? null;

  const baseProviders = getBtstProviderStatuses();
  const brokers: SwingMarketContextResponse['brokers'] = baseProviders.map((p) => ({
    name: p.name,
    role: p.role,
    status: p.status,
    detail: p.detail,
    autoOrderExecutionDisabled: true,
  }));

  const payload: SwingMarketContextResponse = {
    regime,
    indiaVix: btstSentiment.indiaVix,
    nifty50: {
      price: btstSentiment.nifty50.price,
      changePct: btstSentiment.nifty50.changePct,
      ema50: ema50 !== null ? round2(ema50) : null,
      ema200: ema200 !== null ? round2(ema200) : null,
    },
    nifty500: btstSentiment.nifty500,
    sensex: btstSentiment.sensex,
    sectorRotation,
    fiiDii: btstSentiment.fiiDii,
    globalCues: btstSentiment.globalCues,
    schedule,
    brokers,
    fetchedAt: new Date().toISOString(),
  };

  cachedSwingContext = { data: payload, expiresAt: Date.now() + 45_000 };
  return payload;
}

export async function analyzeSingleSwingStock(params: {
  rawSymbol: string;
  config?: Partial<SwingScreenerConfig>;
  weights?: Partial<SwingScoreWeights>;
  simulateStale?: boolean;
  includeAllTimeframes?: boolean;
}): Promise<SwingSetupAnalysis> {
  const symbol = await resolveSymbolInput(params.rawSymbol);
  const includeAllTf = params.includeAllTimeframes ?? true;

  const [bundle, context, niftyRes, newsRes] = await Promise.all([
    fetchFullStockBundle(symbol, { includeBrokerDepth: true }),
    fetchSwingMarketContext().catch(() => null),
    fetchChartCandles('^NSEI', '1y', '1d').catch(() => null),
    fetchRssIndianMarketNews(`${symbol.replace(/\.(NS|BO)$/i, '')} NSE BSE`).catch(() => ({
      items: [] as VerifiedNewsItem[],
      citations: [],
    })),
  ]);

  const sectorIdxSym = resolveSectorIndexSymbol(bundle.quote.sector);
  const sectorRes = sectorIdxSym
    ? await fetchChartCandles(sectorIdxSym, '6mo', '1d').catch(() => null)
    : null;

  let weeklyCandles: Candle[] = [];
  let monthlyCandles: Candle[] = [];
  let hourlyCandles: Candle[] = [];
  let candles30m: Candle[] = [];

  if (includeAllTf) {
    const [wk, mo, hr, m30] = await Promise.allSettled([
      fetchChartCandles(symbol, '5y', '1wk'),
      fetchChartCandles(symbol, '5y', '1d'),
      fetchChartCandles(symbol, '3mo', '1h'),
      fetchChartCandles(symbol, '1mo', '30m'),
    ]);
    if (wk.status === 'fulfilled') weeklyCandles = wk.value.candles;
    if (mo.status === 'fulfilled') monthlyCandles = aggregateCandlesToMonthly(mo.value.candles);
    if (hr.status === 'fulfilled') hourlyCandles = hr.value.candles;
    if (m30.status === 'fulfilled') candles30m = m30.value.candles;
  }

  const sectorRow =
    context?.sectorRotation.find((s) =>
      bundle.quote.sector.toUpperCase().includes(s.sector.toUpperCase()),
    ) ?? null;

  const defaultRegime = classifySwingMarketRegime({
    niftyCandles: niftyRes?.candles ?? [],
    indiaVix: context?.indiaVix.value ?? null,
    nifty500ChangePct: context?.nifty500.changePct ?? null,
    sectorRotation: context?.sectorRotation ?? [],
  });

  const fiiNetRaw = context?.fiiDii?.fiiNetCashCr ?? '';
  const fiiDiiNetPositive = fiiNetRaw.startsWith('+') ? true : fiiNetRaw.startsWith('-') ? false : null;

  return evaluateSwingSetup({
    quote: bundle.quote,
    dailyCandles: bundle.candles,
    weeklyCandles,
    monthlyCandles,
    hourlyCandles,
    candles30m,
    candles15m: bundle.intradayCandles,
    niftyDailyCandles: niftyRes?.candles ?? [],
    sectorDailyCandles: sectorRes?.candles ?? [],
    fundamentals: bundle.fundamentals,
    marketDepth: bundle.marketDepth,
    newsItems: newsRes.items,
    regimeSummary: context?.regime ?? defaultRegime,
    sectorRow,
    fiiDiiNetPositive,
    config: params.config,
    weights: params.weights,
    simulateStale: params.simulateStale,
  });
}

function toScanRow(setup: SwingSetupAnalysis, rank: number): SwingScanRow {
  return {
    rank,
    symbol: setup.symbol,
    ticker: setup.ticker,
    exchange: setup.exchange,
    companyName: setup.companyName,
    sector: setup.sector,
    cmp: setup.cmp,
    changePct: setup.changePct,
    marketCapCr: setup.marketCapCr,
    avgDailyTradedValueCr: setup.avgDailyTradedValueCr,
    strategyId: setup.primaryStrategy,
    strategyLabel: setup.primaryStrategyLabel,
    holdingCategory: setup.holdingCategory,
    holdingDaysLabel: setup.holdingBucketLabel,
    entryRange: setup.entryRange,
    target1: setup.target1,
    target2: setup.target2,
    target3: setup.target3,
    stopLoss: setup.stopLoss,
    trailingStopLevel: setup.trailingStopLoss.level,
    expectedGrossReturnPct: setup.expectedGrossReturnPct,
    expectedNetReturnPct: setup.expectedNetReturnPct,
    rewardToRisk: setup.rewardToRisk,
    technicalScore: setup.technicalScore,
    fundamentalScore: setup.fundamentalScore,
    swingScore: setup.swingScore,
    rsPercentile: setup.rsPercentileUniverse,
    riskLevel: setup.riskLevel,
    newsRiskLevel: setup.newsRiskLevel,
    status: setup.status,
    eligible: setup.eligible,
    setup,
  };
}

export async function runSwingUniverseScan(params: {
  config?: Partial<SwingScreenerConfig>;
  weights?: Partial<SwingScoreWeights>;
  offset?: number;
  limit?: number;
}): Promise<SwingScanResponse> {
  const cfg: SwingScreenerConfig = { ...DEFAULT_SWING_SCREENER_CONFIG, ...(params.config ?? {}) };
  const weights: SwingScoreWeights = { ...DEFAULT_SWING_WEIGHTS, ...(params.weights ?? {}) };

  const exchangeArg =
    cfg.universeMode === 'NSE_ALL' || cfg.universeMode === 'NIFTY_500'
      ? 'NSE'
      : cfg.universeMode === 'BSE_ALL'
        ? 'BSE'
        : 'ALL';

  const offset = Math.max(0, Math.floor(params.offset ?? 0));
  const limit = Math.min(24, Math.max(8, Math.floor(params.limit ?? 18)));

  const [candRes, context, niftyRes] = await Promise.all([
    getHorizonScanCandidates({
      exchange: exchangeArg,
      sector: cfg.sector,
      query: cfg.query,
      offset,
      limit,
    }),
    fetchSwingMarketContext().catch(() => null),
    fetchChartCandles('^NSEI', '1y', '1d').catch(() => null),
  ]);

  const defaultRegime = classifySwingMarketRegime({
    niftyCandles: niftyRes?.candles ?? [],
    indiaVix: context?.indiaVix.value ?? null,
    nifty500ChangePct: context?.nifty500.changePct ?? null,
    sectorRotation: context?.sectorRotation ?? [],
  });
  const regimeSummary = context?.regime ?? defaultRegime;

  const fiiNetRaw = context?.fiiDii?.fiiNetCashCr ?? '';
  const fiiDiiNetPositive = fiiNetRaw.startsWith('+') ? true : fiiNetRaw.startsWith('-') ? false : null;

  const evaluated: SwingSetupAnalysis[] = [];
  const chunkSize = 6;
  for (let i = 0; i < candRes.candidates.length; i += chunkSize) {
    const chunk = candRes.candidates.slice(i, i + chunkSize);
    const settled = await Promise.allSettled(
      chunk.map(async (item) => {
        const bundle = await fetchFullStockBundle(item.symbol, { includeBrokerDepth: false });
        const sectorRow =
          context?.sectorRotation.find((s) =>
            (bundle.quote.sector || item.sector).toUpperCase().includes(s.sector.toUpperCase()),
          ) ?? null;

        return evaluateSwingSetup({
          quote: bundle.quote,
          dailyCandles: bundle.candles,
          candles15m: bundle.intradayCandles,
          niftyDailyCandles: niftyRes?.candles ?? [],
          fundamentals: bundle.fundamentals,
          marketDepth: bundle.marketDepth,
          regimeSummary,
          sectorRow,
          fiiDiiNetPositive,
          config: cfg,
          weights,
        });
      }),
    );

    for (const r of settled) {
      if (r.status === 'fulfilled') evaluated.push(r.value);
    }
  }

  // Assign RS Percentile across evaluated candidate cohort cleanly
  const rsValues = evaluated.map((s) => ({
    symbol: s.symbol,
    composite: (s.technicals.rsVsNifty.m1 ?? 0) * 0.4 + (s.technicals.rsVsNifty.m3 ?? 0) * 0.6,
  }));
  rsValues.sort((a, b) => a.composite - b.composite);
  const rankMap = new Map<string, number>();
  rsValues.forEach((entry, idx) => {
    const pct = rsValues.length > 1 ? Math.round((idx / (rsValues.length - 1)) * 100) : 50;
    rankMap.set(entry.symbol, pct);
  });
  for (const s of evaluated) {
    s.rsPercentileUniverse = rankMap.get(s.symbol) ?? null;
  }

  // Update sampled breadth proxies transparently
  if (evaluated.length > 0) {
    const above50 = evaluated.filter((s) => s.technicals.ema.ema50 !== null && s.cmp >= s.technicals.ema.ema50).length;
    const above200 = evaluated.filter((s) => s.technicals.ema.ema200 !== null && s.cmp >= s.technicals.ema.ema200).length;
    const adv = evaluated.filter((s) => s.changePct > 0).length;
    const dec = evaluated.filter((s) => s.changePct < 0).length;
    regimeSummary.breadthProxy = {
      ...regimeSummary.breadthProxy,
      sampleAbove50EmaPct: round2((above50 / evaluated.length) * 100),
      sampleAbove200EmaPct: round2((above200 / evaluated.length) * 100),
      advanceDeclineRatio: dec > 0 ? round2(adv / dec) : adv > 0 ? adv : 1,
    };
  }

  // Apply all §25 filters strictly — never force recommendations!
  const qualified = evaluated.filter((item) => {
    if (!item.eligible) return false;
    if (item.swingScore < cfg.minSwingScore) return false;
    if (item.technicalScore < cfg.minTechnicalScore) return false;
    if (item.fundamentalScore < cfg.minFundamentalScore) return false;
    if (item.expectedNetReturnPct < cfg.minExpectedReturnPct) return false;
    if (cfg.holdingCategory !== 'ALL' && item.holdingCategory !== cfg.holdingCategory) return false;
    if (cfg.strategyFilter !== 'ALL' && !item.strategies.some((s) => s.strategyId === cfg.strategyFilter && s.triggered)) {
      return false;
    }
    if (cfg.marketCapTier === 'LARGE_20K' && item.marketCapTier !== 'LARGE') return false;
    if (cfg.marketCapTier === 'MID_5K_20K' && item.marketCapTier !== 'MID') return false;
    if (cfg.marketCapTier === 'SMALL_1K_5K' && item.marketCapTier !== 'SMALL') return false;
    if (cfg.newsRiskFilter !== 'ALL' && item.newsRiskLevel !== cfg.newsRiskFilter) return false;
    if (cfg.liquidityFilter === 'HIGH_25CR' && item.avgDailyTradedValueCr < 25) return false;
    if (cfg.liquidityFilter === 'STANDARD_10CR' && item.avgDailyTradedValueCr < 10) return false;
    return true;
  });

  qualified.sort((a, b) => {
    if (b.swingScore !== a.swingScore) return b.swingScore - a.swingScore;
    return b.rewardToRisk - a.rewardToRisk;
  });

  const rows: SwingScanRow[] = qualified.map((s, idx) => toScanRow(s, idx + 1));

  const topShortSwing = rows.filter((r) => r.holdingCategory === 'SHORT_SWING').slice(0, 5);
  const topMediumSwing = rows.filter((r) => r.holdingCategory === 'MEDIUM_SWING').slice(0, 5);
  const topExtendedSwing = rows.filter((r) => r.holdingCategory === 'EXTENDED_SWING').slice(0, 5);

  const rejectedSummary = evaluated
    .filter((item) => !qualified.some((q) => q.symbol === item.symbol))
    .slice(0, 12)
    .map((item) => ({
      symbol: item.symbol,
      ticker: item.ticker,
      swingScore: item.swingScore,
      reasons:
        item.hardGatesTriggered.length > 0
          ? item.hardGatesTriggered
          : item.exclusionReasons.length > 0
            ? item.exclusionReasons
            : [`Swing Score ${item.swingScore}/100 or filter criteria did not meet configured thresholds.`],
    }));

  return {
    totalIndexed: candRes.totalIndexed,
    matchedUniverseCount: candRes.matchedUniverseCount,
    scannedCount: evaluated.length,
    qualifiedCount: rows.length,
    offset: candRes.offset,
    nextOffset: candRes.nextOffset,
    topShortSwing,
    topMediumSwing,
    topExtendedSwing,
    items: rows,
    rejectedSummary,
    emptyStateMessage: rows.length === 0 ? 'No qualified swing trading setup found.' : null,
    regime: regimeSummary,
    schedule: context?.schedule ?? computeSwingScheduleState(),
    evaluatedAt: new Date().toISOString(),
    evaluatedAtIst: formatIstTimestamp(),
  };
}

export async function fetchSwingBacktestCandles(
  symbol: string,
  range: SwingBacktestRequest['range'],
): Promise<{ stockCandles: Candle[]; niftyCandles: Candle[] }> {
  const safeRange = range === '2y' || range === '5y' || range === '10y' ? range : '5y';
  const [stockRes, niftyRes] = await Promise.all([
    fetchChartCandles(symbol, safeRange as ChartRange, '1d').catch(() =>
      fetchChartCandles(symbol, '5y', '1d'),
    ),
    fetchChartCandles('^NSEI', safeRange as ChartRange, '1d').catch(() =>
      fetchChartCandles('^NSEI', '5y', '1d'),
    ),
  ]);
  return {
    stockCandles: stockRes.candles,
    niftyCandles: niftyRes?.candles ?? [],
  };
}

/**
 * Grounded Swing Explainability Engine (§29) using server-side Gemini Interactions API.
 */
export async function generateSwingAiExplanation(setup: SwingSetupAnalysis): Promise<{
  whySelectedForSwing: string;
  marketRegimeAndStructure: string;
  fundamentalAndVolumeBacking: string;
  favorableCatalysts: string[];
  unfavorableAndConflictingRisks: string[];
  entryStopAndTargetsPlan: string;
  invalidationAndDiscipline: string;
  generatedAt: string;
}> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiServiceError('GEMINI_API_KEY is not configured in Settings > Secrets.', 400);
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' }, timeout: 9500 },
  });

  const groundedPayload = {
    symbol: setup.symbol,
    companyName: setup.companyName,
    cmp: setup.cmp,
    direction: setup.direction,
    status: setup.status,
    eligible: setup.eligible,
    swingScore: setup.swingScore,
    isCalibratedProbability: false,
    technicalScore: setup.technicalScore,
    fundamentalScore: setup.fundamentalScore,
    primaryStrategy: setup.primaryStrategyLabel,
    holdingBucket: setup.holdingBucketLabel,
    entryRange: setup.entryRange,
    stopLoss: setup.stopLoss,
    trailingStop: setup.trailingStopLoss,
    target1: setup.target1,
    target2: setup.target2,
    target3: setup.target3,
    rewardToRisk: setup.rewardToRisk,
    expectedNetReturnPct: setup.expectedNetReturnPct,
    marketRegime: setup.marketRegimeSummary,
    sectorStrength: setup.sectorStrengthSummary,
    chartPatterns: setup.chartPatterns.slice(0, 6).map((p) => `${p.name} (${p.direction}, ${p.status})`),
    candlestickPatterns: setup.candlestickPatterns.slice(0, 4).map((c) => `${c.name} (${c.polarity})`),
    fundamentalHighlights: {
      passed: setup.fundamentals.passedChecks.slice(0, 4),
      failed: setup.fundamentals.failedChecks.slice(0, 4),
      governanceRiskFlag: setup.fundamentals.governanceRiskFlag,
    },
    conflictingEvidence: setup.conflictingEvidence,
    hardGatesTriggered: setup.hardGatesTriggered,
    unavailableCategories: setup.unavailableCategories,
    verifiedNews: setup.newsItems.slice(0, 5).map((n) => `[${n.sentiment}] ${n.headline} (${n.sourceName})`),
    dataTimestamp: setup.dataTimestampIst,
  };

  const prompt = `You are ERIK Stock Intelligence's senior Indian swing-trading quantitative analyst.
Analyze the following VERIFIED swing setup and respond strictly in JSON.

RULES:
1. Reference ONLY the exact numbers, prices, levels, scores, patterns, and verified news inside SWING_DATA. Never fabricate prices, quarterly EPS, delivery %, F&O OI, or win probabilities.
2. Clarify that Swing Score (${setup.swingScore}/100) is an uncalibrated deterministic research score, never a guaranteed profit probability.
3. Explicitly present BOTH favorable catalysts AND unfavorable/conflicting risks. If status is ${setup.status} and eligible=${setup.eligible}, state clearly whether the setup passed or failed compliance gates.
4. Emphasize the stop-loss discipline (never average down losers or convert failed swing trades into unplanned long-term holdings).

SWING_DATA:
${JSON.stringify(groundedPayload, null, 2)}`;

  const schema = {
    type: 'object',
    properties: {
      whySelectedForSwing: { type: 'string' },
      marketRegimeAndStructure: { type: 'string' },
      fundamentalAndVolumeBacking: { type: 'string' },
      favorableCatalysts: { type: 'array', items: { type: 'string' } },
      unfavorableAndConflictingRisks: { type: 'array', items: { type: 'string' } },
      entryStopAndTargetsPlan: { type: 'string' },
      invalidationAndDiscipline: { type: 'string' },
    },
    required: [
      'whySelectedForSwing',
      'marketRegimeAndStructure',
      'fundamentalAndVolumeBacking',
      'favorableCatalysts',
      'unfavorableAndConflictingRisks',
      'entryStopAndTargetsPlan',
      'invalidationAndDiscipline',
    ],
  };

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: prompt,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
    });
    const parsed = JSON.parse(interaction.output_text?.trim() || '{}') as Omit<
      Awaited<ReturnType<typeof generateSwingAiExplanation>>,
      'generatedAt'
    >;
    return {
      ...parsed,
      generatedAt: new Date().toISOString(),
    };
  } catch {
    try {
      const lite = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: prompt,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema,
        },
      });
      const parsed = JSON.parse(lite.output_text?.trim() || '{}') as Omit<
        Awaited<ReturnType<typeof generateSwingAiExplanation>>,
        'generatedAt'
      >;
      return {
        ...parsed,
        generatedAt: new Date().toISOString(),
      };
    } catch (err) {
      throw new GeminiServiceError(
        err instanceof Error ? err.message : 'Unable to generate grounded Swing AI explanation.',
        502,
      );
    }
  }
}
