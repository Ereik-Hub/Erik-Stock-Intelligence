import { GoogleGenAI } from '@google/genai';
import {
  DEFAULT_BTST_SCREENER_CONFIG,
  DEFAULT_BTST_WEIGHTS,
  type BtstMarketSentimentResponse,
  type BtstProviderStatus,
  type BtstScanResponse,
  type BtstScoreWeights,
  type BtstScreenerConfig,
  type BtstSetupAnalysis,
} from '../src/shared/btstTypes.ts';
import type { Candle, FiiDiiSummary, VerifiedNewsItem } from '../src/shared/types.ts';
import { SECTOR_INDICES } from '../src/shared/universe.ts';
import { computeBtstScheduleState, evaluateBtstSetup, formatIstTimestamp } from '../src/quant/btstEngine.ts';
import { computeEMA } from '../src/quant/indicators.ts';
import { getAngelStatus } from './angelOne.ts';
import { fetchFiiDiiActivity, fetchVerifiedNews, GeminiServiceError } from './geminiService.ts';
import { fetchChartCandles, fetchFullStockBundle, fetchMarketOverview } from './marketData.ts';
import { fetchRssIndianMarketNews } from './newsFeed.ts';
import { getHorizonScanCandidates, resolveSymbolInput } from './universeRegistry.ts';

const GLOBAL_CUE_SYMBOLS = [
  { symbol: '^GSPC', name: 'S&P 500' },
  { symbol: '^IXIC', name: 'NASDAQ Composite' },
  { symbol: '^N225', name: 'Nikkei 225' },
  { symbol: '^HSI', name: 'Hang Seng' },
  { symbol: '^FTSE', name: 'FTSE 100' },
  { symbol: 'INR=X', name: 'USD / INR' },
  { symbol: 'BZ=F', name: 'Brent Crude ($/bbl)' },
];

async function safeFetchYahooRawQuote(symbol: string): Promise<{ price: number | null; changePct: number | null }> {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`;
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(5500),
    });
    if (!res.ok) return { price: null, changePct: null };
    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          meta?: { regularMarketPrice?: number; previousClose?: number; chartPreviousClose?: number };
        }>;
      };
    };
    const meta = json.chart?.result?.[0]?.meta;
    const price = typeof meta?.regularMarketPrice === 'number' ? Number(meta.regularMarketPrice.toFixed(2)) : null;
    const prev = meta?.previousClose ?? meta?.chartPreviousClose;
    const changePct =
      price !== null && typeof prev === 'number' && prev > 0
        ? Number((((price - prev) / prev) * 100).toFixed(2))
        : null;
    return { price, changePct };
  } catch {
    return { price: null, changePct: null };
  }
}

export function getBtstProviderStatuses(): BtstProviderStatus[] {
  const angel = getAngelStatus();
  const kotakConfigured = Boolean(
    process.env.KOTAK_NEO_CONSUMER_KEY &&
      process.env.KOTAK_NEO_ACCESS_TOKEN,
  );
  return [
    {
      name: 'Angel One SmartAPI',
      role: 'Live LTP, 5-Level Depth, Circuit Limits & Scrip Master',
      status: angel.connected ? 'CONNECTED' : angel.configured ? 'READY' : 'UNCONFIGURED',
      detail: angel.connected
        ? `Live hybrid feed active (${angel.scripMasterCount.toLocaleString('en-IN')} instruments)`
        : angel.configured
          ? 'Credentials configured — sign in on Angel One panel for live 5-level depth'
          : 'Configure ANGEL_* secrets in Settings > Secrets for live broker depth',
    },
    {
      name: 'Kotak Neo API Adapter',
      role: 'Optional Broker Order/BTST Margin Feed',
      status: kotakConfigured ? 'READY' : 'UNCONFIGURED',
      detail: kotakConfigured
        ? 'Backend Kotak Neo token environment configured'
        : 'Optional KOTAK_NEO_* secrets unset; running on Angel One + NSE/Yahoo market feeds',
    },
    {
      name: 'NSE / BSE & Exchange Feeds',
      role: 'OHLCV, India VIX, Sector Indices, FII/DII & Verified News',
      status: 'CONNECTED',
      detail: 'Live multi-timeframe OHLCV + official NSE provisional FII/DII + RSS/Search news active',
    },
  ];
}

let cachedSentiment: { data: BtstMarketSentimentResponse; expiresAt: number } | null = null;

export async function fetchBtstMarketSentiment(): Promise<BtstMarketSentimentResponse> {
  if (cachedSentiment && Date.now() < cachedSentiment.expiresAt) {
    return {
      ...cachedSentiment.data,
      schedule: computeBtstScheduleState(),
      providers: getBtstProviderStatuses(),
    };
  }

  const [overviewRes, niftyRes, vixRes, nifty500Res, fiiRes, ...globalRes] = await Promise.allSettled([
    fetchMarketOverview(),
    fetchChartCandles('^NSEI', '3mo', '1d'),
    safeFetchYahooRawQuote('^INDIAVIX'),
    safeFetchYahooRawQuote('^CRSLDX'), // Nifty 500
    fetchFiiDiiActivity(),
    ...GLOBAL_CUE_SYMBOLS.map((g) => safeFetchYahooRawQuote(g.symbol)),
  ]);

  const overview = overviewRes.status === 'fulfilled' ? overviewRes.value : null;
  const niftyBundle = niftyRes.status === 'fulfilled' ? niftyRes.value : null;
  const vixVal = vixRes.status === 'fulfilled' ? vixRes.value : { price: null, changePct: null };
  const nifty500Val = nifty500Res.status === 'fulfilled' ? nifty500Res.value : { price: null, changePct: null };
  const fiiDiiRaw: FiiDiiSummary | null = fiiRes.status === 'fulfilled' ? fiiRes.value : null;

  const niftyIdx = overview?.indices.find((i) => i.symbol === '^NSEI');
  const bankIdx = overview?.indices.find((i) => i.symbol === '^NSEBANK');
  const sensexIdx = overview?.indices.find((i) => i.symbol === '^BSESN');

  let trendVs20Ema = 'Unavailable';
  if (niftyBundle && niftyBundle.candles.length >= 20) {
    const e20 = computeEMA(
      niftyBundle.candles.map((c) => c.close),
      20,
    );
    const lastE20 = e20[e20.length - 1];
    const px = niftyBundle.quote.price;
    if (lastE20 !== null) {
      trendVs20Ema = px >= lastE20 ? `Above 20 EMA (₹${lastE20.toFixed(0)})` : `Below 20 EMA (₹${lastE20.toFixed(0)})`;
    }
  }

  const vixNum = vixVal.price ?? overview?.indices.find((i) => i.symbol === '^INDIAVIX')?.price ?? null;
  const vixRegime =
    vixNum === null ? 'Unavailable' : vixNum <= 14 ? 'Calm (<14)' : vixNum <= 18 ? 'Normal (14–18)' : 'Elevated (>18)';

  const niftyChange = niftyIdx?.changePct ?? niftyBundle?.quote.changePct ?? null;
  let regime: BtstMarketSentimentResponse['regime'] = 'NEUTRAL';
  if (vixNum !== null && vixNum > 20) {
    regime = 'RISK_OFF';
  } else if (niftyChange !== null && niftyChange <= -0.8) {
    regime = 'RISK_OFF';
  } else if ((vixNum === null || vixNum <= 17.5) && (niftyChange === null || niftyChange >= 0)) {
    regime = 'RISK_ON';
  }

  const btstFavorable = regime !== 'RISK_OFF';
  const guidance =
    regime === 'RISK_ON'
      ? 'Constructive overnight backdrop — favor strong CLP (>80%) breakouts in Leading sectors.'
      : regime === 'NEUTRAL'
        ? 'Mixed/range-bound index tape — insist on strict 1:2 R:R, tight ATR stops, and high RVOL.'
        : 'Risk-off volatility detected — reduce BTST overnight sizing and reject borderline setups.';

  const globalCues = GLOBAL_CUE_SYMBOLS.map((g, idx) => {
    const settled = globalRes[idx];
    const val = settled && settled.status === 'fulfilled' ? settled.value : { price: null, changePct: null };
    return {
      symbol: g.symbol,
      name: g.name,
      price: val.price,
      changePct: val.changePct,
    };
  });

  const payload: BtstMarketSentimentResponse = {
    indiaVix: {
      value: vixNum,
      changePct: vixVal.changePct ?? overview?.indices.find((i) => i.symbol === '^INDIAVIX')?.changePct ?? null,
      regime: vixRegime,
    },
    nifty50: {
      price: niftyIdx?.price ?? niftyBundle?.quote.price ?? null,
      changePct: niftyChange,
      trendVs20Ema,
    },
    niftyBank: {
      price: bankIdx?.price ?? null,
      changePct: bankIdx?.changePct ?? null,
    },
    nifty500: nifty500Val,
    sensex: {
      price: sensexIdx?.price ?? null,
      changePct: sensexIdx?.changePct ?? null,
    },
    globalCues,
    sectorRankings: (overview?.sectors ?? []).map((s) => ({
      sector: s.sector,
      change1D: s.change1D,
      change1W: s.change1W,
      rsVsNifty: s.relativeStrengthVsNifty,
    })),
    fiiDii: fiiDiiRaw
      ? {
          asOfDate: fiiDiiRaw.asOfDate,
          fiiNetCashCr: fiiDiiRaw.fiiNetCashCr,
          diiNetCashCr: fiiDiiRaw.diiNetCashCr,
          summary: fiiDiiRaw.summary,
        }
      : null,
    regime,
    btstFavorable,
    guidance,
    schedule: computeBtstScheduleState(),
    providers: getBtstProviderStatuses(),
    fetchedAt: new Date().toISOString(),
  };

  cachedSentiment = { data: payload, expiresAt: Date.now() + 30_000 };
  return payload;
}

function resolveSectorIndexSymbol(sector: string): string | null {
  const upper = sector.toUpperCase();
  const match = SECTOR_INDICES.find((s) => upper.includes(s.sector.toUpperCase()));
  return match?.indexSymbol ?? null;
}

export async function analyzeSingleBtstStock(params: {
  rawSymbol: string;
  config?: Partial<BtstScreenerConfig>;
  weights?: Partial<BtstScoreWeights>;
  simulateStale?: boolean;
  includeAllTimeframes?: boolean;
}): Promise<BtstSetupAnalysis> {
  const symbol = await resolveSymbolInput(params.rawSymbol);
  const includeAllTf = params.includeAllTimeframes ?? true;

  const [bundle, sentiment, niftyCandlesRes, newsRes] = await Promise.all([
    fetchFullStockBundle(symbol, { includeBrokerDepth: true }),
    fetchBtstMarketSentiment().catch(() => null),
    fetchChartCandles('^NSEI', '3mo', '1d').catch(() => null),
    fetchRssIndianMarketNews(`${symbol.replace(/\.(NS|BO)$/i, '')} NSE BSE`).catch(() => ({
      items: [] as VerifiedNewsItem[],
      citations: [],
    })),
  ]);

  // Fetch sector daily benchmark candles cleanly if available
  const sectorIdxSym = resolveSectorIndexSymbol(bundle.quote.sector);
  const sectorCandlesRes = sectorIdxSym
    ? await fetchChartCandles(sectorIdxSym, '3mo', '1d').catch(() => null)
    : null;

  let weeklyCandles: Candle[] = [];
  let hourlyCandles: Candle[] = [];
  let candles30m: Candle[] = [];
  let candles5m: Candle[] = [];

  if (includeAllTf) {
    const [wk, hr, m30, m5] = await Promise.allSettled([
      fetchChartCandles(symbol, '2y', '1wk'),
      fetchChartCandles(symbol, '1mo', '1h'),
      fetchChartCandles(symbol, '1mo', '30m'),
      fetchChartCandles(symbol, '5d', '5m'),
    ]);
    if (wk.status === 'fulfilled') weeklyCandles = wk.value.candles;
    if (hr.status === 'fulfilled') hourlyCandles = hr.value.candles;
    if (m30.status === 'fulfilled') candles30m = m30.value.candles;
    if (m5.status === 'fulfilled') candles5m = m5.value.candles;
  }

  const sectorRow = sentiment?.sectorRankings.find((s) =>
    bundle.quote.sector.toUpperCase().includes(s.sector.toUpperCase()),
  );

  return evaluateBtstSetup({
    quote: bundle.quote,
    dailyCandles: bundle.candles,
    intradayCandles: bundle.intradayCandles,
    seriesByTf: {
      '1wk': weeklyCandles,
      '1d': bundle.candles,
      '1h': hourlyCandles,
      '30m': candles30m,
      '15m': bundle.intradayCandles,
      '5m': candles5m,
    },
    niftyDailyCandles: niftyCandlesRes?.candles ?? [],
    sectorDailyCandles: sectorCandlesRes?.candles ?? [],
    marketDepth: bundle.marketDepth,
    newsItems: newsRes.items,
    indiaVix: sentiment?.indiaVix.value ?? null,
    niftyChangePct: sentiment?.nifty50.changePct ?? null,
    sectorChangePct: sectorRow?.change1D ?? null,
    config: params.config,
    weights: params.weights,
    simulateStale: params.simulateStale,
  });
}

export async function runBtstUniverseScan(params: {
  config?: Partial<BtstScreenerConfig>;
  weights?: Partial<BtstScoreWeights>;
  offset?: number;
  limit?: number;
}): Promise<BtstScanResponse> {
  const cfg: BtstScreenerConfig = { ...DEFAULT_BTST_SCREENER_CONFIG, ...(params.config ?? {}) };
  const weights: BtstScoreWeights = { ...DEFAULT_BTST_WEIGHTS, ...(params.weights ?? {}) };

  const exchangeArg =
    cfg.universeMode === 'NSE_ALL' || cfg.universeMode === 'NIFTY_500_FNO'
      ? 'NSE'
      : cfg.universeMode === 'BSE_ALL'
        ? 'BSE'
        : 'ALL';

  const offset = Math.max(0, Math.floor(params.offset ?? 0));
  const limit = Math.min(24, Math.max(6, Math.floor(params.limit ?? 18)));

  const [candRes, sentiment, niftyCandlesRes] = await Promise.all([
    getHorizonScanCandidates({
      exchange: exchangeArg,
      sector: cfg.sector,
      query: cfg.query,
      offset,
      limit,
    }),
    fetchBtstMarketSentiment().catch(() => null),
    fetchChartCandles('^NSEI', '3mo', '1d').catch(() => null),
  ]);

  const evaluated: BtstSetupAnalysis[] = [];
  const chunkSize = 6;
  for (let i = 0; i < candRes.candidates.length; i += chunkSize) {
    const chunk = candRes.candidates.slice(i, i + chunkSize);
    const settled = await Promise.allSettled(
      chunk.map(async (item) => {
        const bundle = await fetchFullStockBundle(item.symbol, { includeBrokerDepth: false });
        const sectorRow = sentiment?.sectorRankings.find((s) =>
          (bundle.quote.sector || item.sector).toUpperCase().includes(s.sector.toUpperCase()),
        );
        return evaluateBtstSetup({
          quote: bundle.quote,
          dailyCandles: bundle.candles,
          intradayCandles: bundle.intradayCandles,
          niftyDailyCandles: niftyCandlesRes?.candles ?? [],
          marketDepth: bundle.marketDepth,
          indiaVix: sentiment?.indiaVix.value ?? null,
          niftyChangePct: sentiment?.nifty50.changePct ?? null,
          sectorChangePct: sectorRow?.change1D ?? null,
          config: cfg,
          weights,
        });
      }),
    );

    for (const r of settled) {
      if (r.status === 'fulfilled') evaluated.push(r.value);
    }
  }

  // Filter strictly by user/admin screener rules (never force weak/ineligible setups!)
  const qualified = evaluated.filter((item) => {
    if (!item.eligible) return false;
    if (item.btstScore < cfg.minScore) return false;
    if (cfg.patternFilter !== 'ALL' && !item.chartPatterns.some((p) => p.id === cfg.patternFilter)) {
      return false;
    }
    if (cfg.riskFilter !== 'ALL' && item.riskLevel !== cfg.riskFilter) {
      return false;
    }
    return true;
  });

  qualified.sort((a, b) => {
    if (b.btstScore !== a.btstScore) return b.btstScore - a.btstScore;
    return b.rewardToRisk - a.rewardToRisk;
  });

  const rankedItems = qualified.map((item, idx) => ({ ...item, rank: idx + 1 }));

  const rejectedSummary = evaluated
    .filter((item) => !qualified.some((q) => q.symbol === item.symbol))
    .slice(0, 12)
    .map((item) => ({
      symbol: item.symbol,
      ticker: item.ticker,
      btstScore: item.btstScore,
      reasons:
        item.hardGatesTriggered.length > 0
          ? item.hardGatesTriggered
          : item.exclusionReasons.length > 0
            ? item.exclusionReasons
            : [`BTST Score ${item.btstScore}/100 below configured minimum ${cfg.minScore}.`],
    }));

  return {
    totalIndexed: candRes.totalIndexed,
    matchedUniverseCount: candRes.matchedUniverseCount,
    scannedCount: evaluated.length,
    qualifiedCount: rankedItems.length,
    offset: candRes.offset,
    nextOffset: candRes.nextOffset,
    items: rankedItems,
    rejectedSummary,
    sentimentRegime: sentiment?.regime ?? 'NEUTRAL',
    indiaVix: sentiment?.indiaVix.value ?? null,
    schedule: sentiment?.schedule ?? computeBtstScheduleState(),
    evaluatedAt: new Date().toISOString(),
    evaluatedAtIst: formatIstTimestamp(),
  };
}

/**
 * AI BTST Explainability strictly grounded in computed numerical outputs and verified news (Spec §21).
 */
export async function generateBtstAiExplanation(setup: BtstSetupAnalysis): Promise<{
  whySelectedToday: string;
  keyBreakoutLevels: string;
  volumeAndInstitutionalStrength: string;
  optimalEntryTimingAndPrice: string;
  targetAchievementConditions: string;
  keyOvernightRisks: string;
  exactInvalidationConditions: string;
  nextMorningTradePlan: string;
  generatedAtIst: string;
}> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiServiceError('GEMINI_API_KEY is not configured in Settings > Secrets.', 400);
  }

  // Fallback check on verified news context if not already enriched
  let newsItems = setup.newsAndEvents.items;
  if (newsItems.length === 0) {
    const freshNews = await fetchVerifiedNews(`${setup.ticker} ${setup.companyName} NSE`).catch(() => ({
      items: [] as VerifiedNewsItem[],
    }));
    newsItems = freshNews.items;
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' }, timeout: 9000 },
  });

  const groundedPayload = {
    symbol: setup.symbol,
    companyName: setup.companyName,
    cmp: setup.cmp,
    btstScore: setup.btstScore,
    classification: setup.classification,
    signal: setup.signal,
    eligible: setup.eligible,
    entryRange: setup.entryRange,
    target1: setup.target1,
    target2: setup.target2,
    target3: setup.target3,
    stopLoss: setup.stopLoss,
    invalidationLevel: setup.invalidationLevel,
    rewardToRisk: setup.rewardToRisk,
    clpPct: setup.technicals.clpPct,
    rvol: setup.technicals.rvol,
    rsi14: setup.technicals.rsi14,
    vwap: setup.technicals.vwap,
    chartPatterns: setup.chartPatterns.slice(0, 3).map((p) => ({
      name: p.name,
      breakoutPrice: p.breakoutPrice,
      target: p.measuredTarget,
      qualityScore: p.qualityScore,
    })),
    candlestickPatterns: setup.candlestickPatterns.slice(0, 3).map((c) => c.name),
    categoryBreakdown: setup.categoryBreakdown.map((c) => ({
      category: c.label,
      netScore: c.netScore,
      effectiveWeight: c.effectiveWeight,
    })),
    exclusionReasons: setup.exclusionReasons,
    hardGatesTriggered: setup.hardGatesTriggered,
    marketSentiment: setup.marketSentimentSummary,
    sectorSentiment: setup.sectorSentimentSummary,
    newsHeadlines: newsItems.slice(0, 4).map((n) => n.headline),
    deliveryNotice: setup.volumeDelivery.deliveryStatus,
    fnoNotice: setup.fnoMetrics.notice,
  };

  let outputText = '';
  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      system_instruction: `You are a disciplined Indian equity BTST quantitative explainability analyst.
Use ONLY the numbers, patterns, gates, and headlines provided in VERIFIED_BTST_DATA.
Never fabricate prices, probabilities, F&O OI, or EOD delivery numbers. State clearly when signals are blocked or below threshold.`,
      input: `VERIFIED_BTST_DATA:\n${JSON.stringify(groundedPayload, null, 2)}\n\nAnswer the 8 BTST decision questions concisely and objectively in JSON.`,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            whySelectedToday: { type: 'string' },
            keyBreakoutLevels: { type: 'string' },
            volumeAndInstitutionalStrength: { type: 'string' },
            optimalEntryTimingAndPrice: { type: 'string' },
            targetAchievementConditions: { type: 'string' },
            keyOvernightRisks: { type: 'string' },
            exactInvalidationConditions: { type: 'string' },
            nextMorningTradePlan: { type: 'string' },
          },
          required: [
            'whySelectedToday',
            'keyBreakoutLevels',
            'volumeAndInstitutionalStrength',
            'optimalEntryTimingAndPrice',
            'targetAchievementConditions',
            'keyOvernightRisks',
            'exactInvalidationConditions',
            'nextMorningTradePlan',
          ],
        },
      },
    });
    outputText = interaction.output_text?.trim() || '{}';
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED')) {
      throw new GeminiServiceError('Gemini API quota limit reached (429). Retry shortly.', 429);
    }
    throw new GeminiServiceError(rawMsg.slice(0, 260), 502);
  }

  const parsed = JSON.parse(outputText) as {
    whySelectedToday?: string;
    keyBreakoutLevels?: string;
    volumeAndInstitutionalStrength?: string;
    optimalEntryTimingAndPrice?: string;
    targetAchievementConditions?: string;
    keyOvernightRisks?: string;
    exactInvalidationConditions?: string;
    nextMorningTradePlan?: string;
  };

  return {
    whySelectedToday: parsed.whySelectedToday || setup.setupReasoning.join(' '),
    keyBreakoutLevels:
      parsed.keyBreakoutLevels ||
      `Support ${setup.supportLevels.join(', ')} · Resistance ${setup.resistanceLevels.join(', ')}`,
    volumeAndInstitutionalStrength:
      parsed.volumeAndInstitutionalStrength || setup.volumeDelivery.deliveryStatus,
    optimalEntryTimingAndPrice:
      parsed.optimalEntryTimingAndPrice ||
      `Entry window 15:00–15:25 IST between ₹${setup.entryRange.low} and ₹${setup.entryRange.high}.`,
    targetAchievementConditions:
      parsed.targetAchievementConditions ||
      `Target 1 ₹${setup.target1}, Target 2 ₹${setup.target2}, Target 3 ₹${setup.target3} require benign GIFT Nifty open & follow-through above VWAP.`,
    keyOvernightRisks: parsed.keyOvernightRisks || setup.overnightRiskAssessment.join(' '),
    exactInvalidationConditions:
      parsed.exactInvalidationConditions || setup.invalidationConditions.join(' '),
    nextMorningTradePlan:
      parsed.nextMorningTradePlan ||
      `On gap-up >= T1 ₹${setup.target1}, book partial/trail SL to cost ₹${setup.entryRange.ideal}; exit below ₹${setup.stopLoss}.`,
    generatedAtIst: formatIstTimestamp(),
  };
}
