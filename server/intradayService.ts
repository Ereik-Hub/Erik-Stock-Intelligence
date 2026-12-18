import { GoogleGenAI } from '@google/genai';
import type { Candle, VerifiedNewsItem } from '../src/shared/types.ts';
import {
  DEFAULT_INTRADAY_SCREENER_CONFIG,
  DEFAULT_INTRADAY_WEIGHTS,
  type IntradayMarketOverviewResponse,
  type IntradayScanResponse,
  type IntradayScanRow,
  type IntradayScoreWeights,
  type IntradayScreenerConfig,
  type IntradaySetupAnalysis,
} from '../src/shared/intradayTypes.ts';
import { formatIstTimestamp } from '../src/quant/btstEngine.ts';
import {
  computeIntradayScheduleState,
  evaluateIntradaySetup,
} from '../src/quant/intradayEngine.ts';
import {
  aggregateCandlesTo3m,
  buildIntradayMultiTimeframe,
  classifyIntradayMarketRegime,
  computeCandleVolumeProfile,
  computeIntradayOrderFlow,
  computeIntradayTechnicalProfile,
  filterCurrentIstSessionCandles,
} from '../src/quant/intradayIndicators.ts';
import {
  detectIntradayPatterns,
  evaluateIntradayStrategies,
} from '../src/quant/intradayStrategies.ts';
import {
  fetchBtstMarketSentiment,
  getBtstProviderStatuses,
} from './btstService.ts';
import { GeminiServiceError, fetchVerifiedNews } from './geminiService.ts';
import { fetchChartCandles, fetchFullStockBundle } from './marketData.ts';
import { fetchRssIndianMarketNews } from './newsFeed.ts';
import { getHorizonScanCandidates, resolveSymbolInput } from './universeRegistry.ts';

let cachedIntradayOverview: { data: IntradayMarketOverviewResponse; expiresAt: number } | null = null;

export function getKotakNeoStatus() {
  const configured = Boolean(
    process.env.KOTAK_NEO_CONSUMER_KEY &&
      process.env.KOTAK_NEO_CONSUMER_SECRET &&
      process.env.KOTAK_NEO_ACCESS_TOKEN,
  );
  return {
    provider: 'Kotak Neo API Adapter',
    configured,
    connected: false,
    baseUrlConfigured: Boolean(process.env.KOTAK_NEO_BASE_URL),
    mode: configured ? 'SERVER_CREDENTIALS_READY' : 'UNCONFIGURED',
    note: configured
      ? 'Backend Kotak Neo credentials present; MIS/NRML margin & order adapter ready for explicit session login.'
      : 'Optional KOTAK_NEO_* environment secrets not set. Intraday engine runs cleanly on Angel One + NSE/Yahoo live feeds with paper execution.',
  };
}

export async function fetchIntradayMarketOverview(
  config: Partial<IntradayScreenerConfig> = {},
): Promise<IntradayMarketOverviewResponse> {
  const cfg = { ...DEFAULT_INTRADAY_SCREENER_CONFIG, ...config };
  const schedule = computeIntradayScheduleState(cfg);

  if (cachedIntradayOverview && Date.now() < cachedIntradayOverview.expiresAt) {
    return {
      ...cachedIntradayOverview.data,
      schedule,
      generatedAtIst: formatIstTimestamp(),
    };
  }

  const [btstSentiment, niftyChart] = await Promise.all([
    fetchBtstMarketSentiment(),
    fetchChartCandles('^NSEI', '3mo', '1d').catch(() => null),
  ]);

  const vixVal = btstSentiment.indiaVix.value;
  const vixRegime: IntradayMarketOverviewResponse['indiaVix']['regime'] =
    vixVal === null
      ? 'UNKNOWN'
      : vixVal <= 13.5
        ? 'CALM'
        : vixVal <= 19
          ? 'MODERATE'
          : 'ELEVATED';

  // Approximate market breadth from sector constituents change direction until NSE advance-decline is scanned
  const upSectors = btstSentiment.sectorRankings.filter((s) => (s.change1D ?? 0) > 0).length;
  const downSectors = btstSentiment.sectorRankings.filter((s) => (s.change1D ?? 0) < 0).length;
  const flatSectors = Math.max(0, btstSentiment.sectorRankings.length - upSectors - downSectors);
  const sectorAdRatio =
    downSectors > 0 ? Number((upSectors / downSectors).toFixed(2)) : upSectors > 0 ? 2 : null;

  const marketRegime = classifyIntradayMarketRegime({
    niftyCandles: niftyChart?.candles ?? [],
    niftyChangePct: btstSentiment.nifty50.changePct,
    indiaVix: vixVal,
    advanceDeclineRatio: sectorAdRatio,
  });

  const sortedSectors = [...btstSentiment.sectorRankings].sort(
    (a, b) => (b.change1D ?? -999) - (a.change1D ?? -999),
  );
  const strongestSector =
    sortedSectors[0] && sortedSectors[0].change1D !== null
      ? `${sortedSectors[0].sector} (${sortedSectors[0].change1D >= 0 ? '+' : ''}${sortedSectors[0].change1D.toFixed(2)}%)`
      : sortedSectors[0]?.sector ?? null;
  const lastSec = sortedSectors[sortedSectors.length - 1];
  const weakestSector =
    lastSec && lastSec.change1D !== null
      ? `${lastSec.sector} (${lastSec.change1D >= 0 ? '+' : ''}${lastSec.change1D.toFixed(2)}%)`
      : lastSec?.sector ?? null;

  const payload: IntradayMarketOverviewResponse = {
    nifty50: {
      price: btstSentiment.nifty50.price,
      changePct: btstSentiment.nifty50.changePct,
    },
    niftyBank: btstSentiment.niftyBank,
    nifty500: btstSentiment.nifty500,
    sensex: btstSentiment.sensex,
    indiaVix: {
      value: vixVal,
      changePct: btstSentiment.indiaVix.changePct,
      regime: vixRegime,
    },
    marketBreadth: {
      advances: upSectors,
      declines: downSectors,
      unchanged: flatSectors,
      adRatio: sectorAdRatio,
      note: 'Derived from NSE sector index breadth; live universe A/D ratio updates per screener scan.',
    },
    marketRegime,
    sectors: sortedSectors,
    strongestSector,
    weakestSector,
    globalCues: btstSentiment.globalCues,
    fiiDii: btstSentiment.fiiDii
      ? {
          asOfDate: btstSentiment.fiiDii.asOfDate,
          fiiNetCashCr: btstSentiment.fiiDii.fiiNetCashCr,
          diiNetCashCr: btstSentiment.fiiDii.diiNetCashCr,
          summary: btstSentiment.fiiDii.summary,
          drivers: [],
          citations: [
            {
              title: 'NSE Provisional Institutional Activity',
              url: 'https://www.nseindia.com/reports/fii-dii',
              source: 'NSE India',
            },
          ],
          fetchedAt: new Date().toISOString(),
        }
      : null,
    schedule,
    providers: getBtstProviderStatuses(),
    generatedAtIst: formatIstTimestamp(),
  };

  cachedIntradayOverview = { data: payload, expiresAt: Date.now() + 25_000 };
  return payload;
}

export async function analyzeSingleIntradayStock(params: {
  rawSymbol: string;
  config?: Partial<IntradayScreenerConfig>;
  weights?: Partial<IntradayScoreWeights>;
  simulateStale?: boolean;
  includeAllTimeframes?: boolean;
  accountCapitalInr?: number;
  riskPerTradePct?: number;
  cachedOverview?: IntradayMarketOverviewResponse | null;
}): Promise<IntradaySetupAnalysis> {
  const cfg: IntradayScreenerConfig = { ...DEFAULT_INTRADAY_SCREENER_CONFIG, ...(params.config ?? {}) };
  const weights: IntradayScoreWeights = { ...DEFAULT_INTRADAY_WEIGHTS, ...(params.weights ?? {}) };
  const symbol = await resolveSymbolInput(params.rawSymbol);
  const includeAllTf = params.includeAllTimeframes ?? true;

  const [bundle, overview, newsRes] = await Promise.all([
    fetchFullStockBundle(symbol, { includeBrokerDepth: true }),
    params.cachedOverview ? Promise.resolve(params.cachedOverview) : fetchIntradayMarketOverview(cfg).catch(() => null),
    fetchRssIndianMarketNews(`${symbol.replace(/\.(NS|BO)$/i, '')} NSE BSE`).catch(() => ({
      items: [] as VerifiedNewsItem[],
      citations: [],
    })),
  ]);

  let candles1h: Candle[] = [];
  let candles30m: Candle[] = [];
  let candles5m: Candle[] = [];
  let candles1m: Candle[] = [];

  if (includeAllTf) {
    const [hr, m30, m5, m1] = await Promise.allSettled([
      fetchChartCandles(symbol, '1mo', '1h'),
      fetchChartCandles(symbol, '5d', '30m'),
      fetchChartCandles(symbol, '5d', '5m'),
      fetchChartCandles(symbol, '5d', '1m'),
    ]);
    if (hr.status === 'fulfilled') candles1h = hr.value.candles;
    if (m30.status === 'fulfilled') candles30m = m30.value.candles;
    if (m5.status === 'fulfilled') candles5m = m5.value.candles;
    if (m1.status === 'fulfilled') candles1m = m1.value.candles;
  } else {
    const m5 = await fetchChartCandles(symbol, '5d', '5m').catch(() => null);
    if (m5) candles5m = m5.candles;
  }

  const candles3m = aggregateCandlesTo3m(candles1m);
  const candles15m = bundle.intradayCandles;

  const sectorInfo = overview?.sectors.find((s) =>
    bundle.quote.sector.toUpperCase().includes(s.sector.toUpperCase()),
  );
  const benchmarkChange = overview?.nifty50.changePct ?? null;
  const sectorChange = sectorInfo?.change1D ?? null;
  const sectorOutperforming =
    sectorInfo !== undefined && (sectorInfo.rsVsNifty ?? 0) > 0
      ? true
      : sectorChange !== null && benchmarkChange !== null
        ? sectorChange > benchmarkChange
        : false;

  const technicals = computeIntradayTechnicalProfile({
    dailyCandles: bundle.candles,
    intradayCandles: candles15m.length >= 15 ? candles15m : candles5m,
    livePrice: bundle.quote.price,
    dayHigh: bundle.quote.dayHigh,
    dayLow: bundle.quote.dayLow,
    benchmarkDayChangePct: benchmarkChange,
    sectorDayChangePct: sectorChange,
    stockDayChangePct: bundle.quote.changePct,
  });

  const multiTimeframe = buildIntradayMultiTimeframe({
    '1d': bundle.candles,
    '1h': candles1h,
    '30m': candles30m,
    '15m': candles15m,
    '5m': candles5m,
    '3m': candles3m,
    '1m': candles1m,
  });

  const sessionBars = filterCurrentIstSessionCandles(candles5m.length >= 8 ? candles5m : candles15m);
  const volumeProfile = computeCandleVolumeProfile(sessionBars.length >= 4 ? sessionBars : candles15m.slice(-30));
  const orderFlow = computeIntradayOrderFlow(bundle.marketDepth);
  const patterns = detectIntradayPatterns({
    dailyCandles: bundle.candles,
    intradayCandles: candles15m.length >= 25 ? candles15m : candles5m,
    technicals,
  });

  const regimeObj = overview?.marketRegime ?? {
    regime: 'RANGE_BOUND' as const,
    enabledStrategies: ['ORB', 'VWAP_PULLBACK', 'EMA_PULLBACK', 'SR_BREAKOUT', 'GAP_STRATEGY', 'CPR_PIVOT', 'BOLLINGER_STRATEGY', 'MOMENTUM', 'REVERSAL', 'LIQUIDITY_STRUCTURE'] as const,
  };

  const marketBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    (benchmarkChange ?? 0) > 0.2 ? 'BULLISH' : (benchmarkChange ?? 0) < -0.2 ? 'BEARISH' : 'NEUTRAL';
  const sectorBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    (sectorChange ?? 0) > 0.2 ? 'BULLISH' : (sectorChange ?? 0) < -0.2 ? 'BEARISH' : 'NEUTRAL';

  const strategySignals = evaluateIntradayStrategies({
    dailyCandles: bundle.candles,
    intraday5m: candles5m,
    intraday15m: candles15m,
    technicals,
    marketRegime: regimeObj.regime,
    enabledStrategies: [...regimeObj.enabledStrategies],
    patterns,
    config: cfg,
    livePrice: bundle.quote.price,
    dayOpen: bundle.quote.open,
    prevClose: bundle.quote.previousClose,
    marketBias,
    sectorBias,
  });

  const recent20 = bundle.candles.slice(-20);
  const avgVol20 =
    recent20.length > 0
      ? recent20.reduce((a, b) => a + b.volume, 0) / recent20.length
      : bundle.quote.volume;
  const adtvCr = Number(((avgVol20 * bundle.quote.price) / 1e7).toFixed(2));
  const isFnoEligible = (bundle.fundamentals.marketCapCr ?? adtvCr * 100) >= 5000 || adtvCr >= 50;

  return evaluateIntradaySetup({
    symbol: bundle.quote.symbol,
    ticker: bundle.quote.ticker,
    exchange: bundle.quote.exchange,
    companyName: bundle.quote.companyName,
    sector: bundle.quote.sector,
    isin: bundle.quote.isin,
    cmp: bundle.quote.price,
    dayOpen: bundle.quote.open,
    dayHigh: bundle.quote.dayHigh,
    dayLow: bundle.quote.dayLow,
    prevClose: bundle.quote.previousClose,
    dayChangePct: bundle.quote.changePct,
    marketCapCr: bundle.fundamentals.marketCapCr,
    avgDailyTradedValueCr: adtvCr,
    isFnoEligible,
    intradayBrokerEligible: isFnoEligible,
    upperCircuit: bundle.marketDepth?.upperCircuitLimit ?? null,
    lowerCircuit: bundle.marketDepth?.lowerCircuitLimit ?? null,
    marketDepth: bundle.marketDepth,
    orderFlow,
    volumeProfile,
    technicals,
    multiTimeframe,
    patterns,
    strategySignals,
    marketRegime: regimeObj.regime,
    candles: bundle.candles,
    intradayCandles: candles15m,
    newsItems: newsRes.items,
    indiaVix: overview?.indiaVix.value ?? null,
    benchmarkDayChangePct: benchmarkChange,
    sectorDayChangePct: sectorChange,
    sectorOutperforming,
    dataSource: bundle.quote.sourceName,
    dataTimestamp: bundle.quote.dataTimestamp,
    simulateStale: params.simulateStale,
    config: cfg,
    weights,
    accountCapitalInr: params.accountCapitalInr,
    riskPerTradePct: params.riskPerTradePct,
  });
}

function toScanRow(setup: IntradaySetupAnalysis, rank: number): IntradayScanRow {
  return {
    rank,
    symbol: setup.symbol,
    ticker: setup.ticker,
    exchange: setup.exchange,
    companyName: setup.companyName,
    sector: setup.sector,
    direction: setup.direction,
    strategy: setup.primaryStrategy,
    strategyLabel: setup.primaryStrategyLabel,
    cmp: setup.cmp,
    entryPrice: setup.entryPrice,
    entryRange: setup.entryRange,
    target1: setup.target1,
    target2: setup.target2,
    target3: setup.target3,
    stopLoss: setup.stopLoss,
    trailingStopLoss: setup.trailingStopLoss,
    rewardToRisk: setup.rewardToRisk,
    rvol: setup.technicals.rvol,
    rsi14: setup.technicals.rsi14,
    adx14: setup.technicals.adx14,
    intradayScore: setup.intradayScore,
    bullishScore: setup.bullishScore,
    bearishScore: setup.bearishScore,
    expectedGrossReturnPct: setup.expectedGrossReturnPct,
    expectedNetReturnPct: setup.expectedNetReturnPct,
    riskTier: setup.riskTier,
    signalStatus: setup.signalStatus,
    executionStatus: setup.executionStatus,
    classification: setup.classification,
    eligible: setup.eligible,
    exclusionReasons: setup.exclusionReasons,
    signalGeneratedAtIst: setup.signalGeneratedAtIst,
    signalExpiresAtIst: setup.signalExpiresAtIst,
    dataTimestamp: setup.dataTimestamp,
  };
}

export async function runIntradayUniverseScan(params: {
  config?: Partial<IntradayScreenerConfig>;
  weights?: Partial<IntradayScoreWeights>;
  limit?: number;
  offset?: number;
  accountCapitalInr?: number;
  riskPerTradePct?: number;
}): Promise<IntradayScanResponse> {
  const cfg: IntradayScreenerConfig = { ...DEFAULT_INTRADAY_SCREENER_CONFIG, ...(params.config ?? {}) };
  const weights: IntradayScoreWeights = { ...DEFAULT_INTRADAY_WEIGHTS, ...(params.weights ?? {}) };
  const exchangeFilter =
    cfg.universeMode === 'NSE_ALL' ? 'NSE' : cfg.universeMode === 'BSE_ALL' ? 'BSE' : 'ALL';
  const batchSize = Math.min(25, Math.max(8, params.limit ?? 20));
  const offset = Math.max(0, params.offset ?? 0);

  const [candRes, overview] = await Promise.all([
    getHorizonScanCandidates({
      limit: batchSize,
      offset,
      exchange: exchangeFilter,
      sector: cfg.sector,
      query: cfg.query,
    }),
    fetchIntradayMarketOverview(cfg),
  ]);

  const results: IntradaySetupAnalysis[] = [];
  const concurrency = 4;
  for (let i = 0; i < candRes.candidates.length; i += concurrency) {
    const chunk = candRes.candidates.slice(i, i + concurrency);
    const settled = await Promise.allSettled(
      chunk.map((item) =>
        analyzeSingleIntradayStock({
          rawSymbol: item.symbol,
          config: cfg,
          weights,
          includeAllTimeframes: false,
          accountCapitalInr: params.accountCapitalInr,
          riskPerTradePct: params.riskPerTradePct,
          cachedOverview: overview,
        }),
      ),
    );
    for (const r of settled) {
      if (r.status === 'fulfilled') results.push(r.value);
    }
  }

  // Apply extra filters on top of engine eligibility
  const filtered = results.filter((s) => {
    if (cfg.strategyFilter !== 'ALL' && s.primaryStrategy !== cfg.strategyFilter) return false;
    if (cfg.directionFilter !== 'ALL' && s.direction !== cfg.directionFilter) return false;
    if (cfg.riskFilter !== 'ALL' && s.riskTier !== cfg.riskFilter) return false;
    return true;
  });

  const qualified = filtered
    .filter((s) => s.eligible)
    .sort((a, b) => b.intradayScore - a.intradayScore);

  const rejected = filtered
    .filter((s) => !s.eligible)
    .sort((a, b) => b.intradayScore - a.intradayScore);

  const items = qualified.map((s, idx) => toScanRow(s, idx + 1));
  const topBullish = items.filter((r) => r.direction === 'BUY').slice(0, 5);
  const topBearish = items.filter((r) => r.direction === 'SELL').slice(0, 5);

  // Update overview market breadth dynamically from scanned universe
  const adv = results.filter((r) => r.dayChangePct > 0.05).length;
  const dec = results.filter((r) => r.dayChangePct < -0.05).length;
  const unch = Math.max(0, results.length - adv - dec);
  if (results.length >= 6) {
    overview.marketBreadth = {
      advances: adv,
      declines: dec,
      unchanged: unch,
      adRatio: dec > 0 ? Number((adv / dec).toFixed(2)) : adv,
      note: `Live sample breadth across ${results.length} scanned equities.`,
    };
  }

  return {
    totalScanned: results.length,
    qualifiedCount: qualified.length,
    rejectedCount: rejected.length,
    offset: candRes.offset,
    nextOffset: candRes.nextOffset ?? 0,
    marketRegime: overview.marketRegime,
    topBullish,
    topBearish,
    items,
    rejectedSummary: rejected.map((r) => ({
      symbol: r.symbol,
      ticker: r.ticker,
      score: r.intradayScore,
      direction: r.direction,
      reasons: r.exclusionReasons,
    })),
    evaluatedAt: new Date().toISOString(),
    evaluatedAtIst: formatIstTimestamp(),
  };
}

/**
 * Grounded AI Intraday Explainability (§30).
 */
export async function generateIntradayAiExplanation(setup: IntradaySetupAnalysis): Promise<{
  whySelectedOrRejected: string;
  directionAndStrategyThesis: string;
  higherTimeframeAndVwapContext: string;
  conflictingIndicatorsAndRisks: string;
  entryAndTargetConditions: string;
  invalidationAndSquareOffPlan: string;
  generatedAtIst: string;
}> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiServiceError('GEMINI_API_KEY is not configured in Settings > Secrets.', 400);
  }

  let newsItems = setup.newsEvents.items;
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

  const grounded = {
    symbol: setup.symbol,
    companyName: setup.companyName,
    cmp: setup.cmp,
    direction: setup.direction,
    primaryStrategy: setup.primaryStrategyLabel,
    marketRegime: setup.marketRegime,
    eligible: setup.eligible,
    intradayScore: setup.intradayScore,
    bullishScore: setup.bullishScore,
    bearishScore: setup.bearishScore,
    entryPrice: setup.entryPrice,
    target1: setup.target1,
    target2: setup.target2,
    target3: setup.target3,
    stopLoss: setup.stopLoss,
    trailingStopLoss: setup.trailingStopLoss,
    trailingMethod: setup.trailingMethod,
    rewardToRisk: setup.rewardToRisk,
    estimatedChargesPct: setup.estimatedChargesPct,
    sessionVwap: setup.technicals.sessionVwap,
    rvol: setup.technicals.rvol,
    rsi14: setup.technicals.rsi14,
    adx14: setup.technicals.adx14,
    multiTimeframe: setup.multiTimeframe.map((m) => ({
      tf: m.timeframe,
      trend: m.trend,
      candleStatus: m.candleStatus,
    })),
    conflictingIndicators: setup.conflictingIndicators,
    exclusionReasons: setup.exclusionReasons,
    newsHeadlines: newsItems.slice(0, 4).map((n) => n.headline),
    fnoNote: setup.fnoConfirmation.note,
  };

  let outputText = '';
  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      system_instruction: `You are a disciplined Indian equity Intraday quantitative explainability analyst.
Use ONLY the verified numbers, indicators, conflicts, and headlines in VERIFIED_INTRADAY_DATA.
Never fabricate levels, win probabilities, F&O OI numbers, or tick CVD. Be candid about conflicts and why a stock is WAIT or REJECTED.`,
      input: `VERIFIED_INTRADAY_DATA:\n${JSON.stringify(grounded, null, 2)}\n\nExplain the quantitative trade report in structured JSON.`,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            whySelectedOrRejected: { type: 'string' },
            directionAndStrategyThesis: { type: 'string' },
            higherTimeframeAndVwapContext: { type: 'string' },
            conflictingIndicatorsAndRisks: { type: 'string' },
            entryAndTargetConditions: { type: 'string' },
            invalidationAndSquareOffPlan: { type: 'string' },
          },
          required: [
            'whySelectedOrRejected',
            'directionAndStrategyThesis',
            'higherTimeframeAndVwapContext',
            'conflictingIndicatorsAndRisks',
            'entryAndTargetConditions',
            'invalidationAndSquareOffPlan',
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
    whySelectedOrRejected?: string;
    directionAndStrategyThesis?: string;
    higherTimeframeAndVwapContext?: string;
    conflictingIndicatorsAndRisks?: string;
    entryAndTargetConditions?: string;
    invalidationAndSquareOffPlan?: string;
  };

  return {
    whySelectedOrRejected: parsed.whySelectedOrRejected || setup.detailedReasoning.join(' '),
    directionAndStrategyThesis:
      parsed.directionAndStrategyThesis ||
      `${setup.direction} via ${setup.primaryStrategyLabel} under ${setup.marketRegime} regime.`,
    higherTimeframeAndVwapContext:
      parsed.higherTimeframeAndVwapContext ||
      `LTP ₹${setup.cmp} vs Session VWAP ₹${setup.technicals.sessionVwap ?? '—'}.`,
    conflictingIndicatorsAndRisks:
      parsed.conflictingIndicatorsAndRisks || setup.conflictingIndicators.join(' '),
    entryAndTargetConditions:
      parsed.entryAndTargetConditions ||
      `Entry ₹${setup.entryPrice} (${setup.entryRange.low}–${setup.entryRange.high}), Targets T1 ₹${setup.target1} / T2 ₹${setup.target2} / T3 ₹${setup.target3}.`,
    invalidationAndSquareOffPlan:
      parsed.invalidationAndSquareOffPlan || setup.invalidationConditions.join(' '),
    generatedAtIst: formatIstTimestamp(),
  };
}
