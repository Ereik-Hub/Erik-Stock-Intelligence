import { evaluateFundamentals } from '../src/quant/fundamentals.js';
import { buildTechnicalSummary, round2 } from '../src/quant/indicators.js';
import type {
  Candle,
  ChartCandlesResponse,
  ChartInterval,
  ChartRange,
  FundamentalMetrics,
  IndexSnapshot,
  MarketDepthSnapshot,
  QuoteSnapshot,
  SectorRotationRow,
  TechnicalSummary,
} from '../src/shared/types.js';
import {
  MARKET_INDICES,
  SECTOR_INDICES,
  isValidSymbolFormat,
  normalizeIndianSymbol,
} from '../src/shared/universe.js';
import { fetchAngelLiveQuote, getAngelStatus, mergeAngelQuoteIntoBundle } from './angelOne.js';
import { getCatalogItem, getUniverseStats, resolveSymbolInput } from './universeRegistry.js';

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry<unknown>>();
let yahooCrumb: { crumb: string; cookie: string; expiresAt: number } | null = null;

function getCached<T>(key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.data as T;
}

function setCached<T>(key: string, data: T, ttlMs: number): void {
  cache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

export function getMarketCacheStats(): { entries: number } {
  const now = Date.now();
  for (const [k, v] of cache.entries()) {
    if (now > v.expiresAt) cache.delete(k);
  }
  return { entries: cache.size };
}

export function clearMarketDataCache(): number {
  const count = cache.size;
  cache.clear();
  yahooCrumb = null;
  return count;
}

const YAHOO_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json,text/plain,*/*',
};

async function getYahooCrumb(): Promise<{ crumb: string; cookie: string } | null> {
  if (yahooCrumb && Date.now() < yahooCrumb.expiresAt) {
    return { crumb: yahooCrumb.crumb, cookie: yahooCrumb.cookie };
  }
  try {
    const fcRes = await fetch('https://fc.yahoo.com', {
      headers: YAHOO_HEADERS,
      redirect: 'manual',
    });
    const setCookies = fcRes.headers.getSetCookie?.() ?? [];
    const cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ');
    if (!cookieHeader) return null;

    const crumbRes = await fetch('https://query1.finance.yahoo.com/v1/test/getcrumb', {
      headers: { ...YAHOO_HEADERS, Cookie: cookieHeader },
    });
    if (!crumbRes.ok) return null;
    const crumb = (await crumbRes.text()).trim();
    if (!crumb || crumb.includes('<')) return null;

    yahooCrumb = { crumb, cookie: cookieHeader, expiresAt: Date.now() + 20 * 60 * 1000 };
    return { crumb, cookie: cookieHeader };
  } catch {
    return null;
  }
}

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        currency?: string;
        exchangeName?: string;
        longName?: string;
        shortName?: string;
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        regularMarketDayHigh?: number;
        regularMarketDayLow?: number;
        regularMarketVolume?: number;
        regularMarketTime?: number;
        fiftyTwoWeekHigh?: number;
        fiftyTwoWeekLow?: number;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
        adjclose?: Array<{
          adjclose?: Array<number | null>;
        }>;
      };
    }>;
    error?: { description?: string };
  };
}

const DEFAULT_RANGE_FOR_INTERVAL: Record<ChartInterval, ChartRange> = {
  '1m': '5d',
  '5m': '5d',
  '15m': '1mo',
  '30m': '1mo',
  '1h': '3mo',
  '1d': '1y',
  '1wk': '5y',
};

function toYahooInterval(interval: ChartInterval): string {
  return interval === '1h' ? '60m' : interval;
}

export async function fetchChartCandles(
  rawSymbol: string,
  range: ChartRange = '1y',
  interval: ChartInterval = '1d',
): Promise<{
  quote: QuoteSnapshot;
  candles: Candle[];
}> {
  const symbol = rawSymbol.startsWith('^')
    ? rawSymbol
    : await resolveSymbolInput(rawSymbol, rawSymbol.endsWith('.BO') ? 'BSE' : 'NSE');
  if (!isValidSymbolFormat(symbol)) {
    throw new Error(`Invalid NSE/BSE symbol format: ${rawSymbol}`);
  }

  const cacheKey = `chart:${symbol}:${range}:${interval}`;
  const cached = getCached<{ quote: QuoteSnapshot; candles: Candle[] }>(cacheKey);
  if (cached) return cached;

  const upstreamInterval = toYahooInterval(interval);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    symbol,
  )}?range=${range}&interval=${upstreamInterval}&includeAdjustedClose=true`;

  const res = await fetch(url, { headers: YAHOO_HEADERS, signal: AbortSignal.timeout(12000) });
  if (!res.ok) {
    throw new Error(`Upstream exchange feed returned HTTP ${res.status} for ${symbol}`);
  }

  const json = (await res.json()) as YahooChartResponse;
  const result = json.chart?.result?.[0];
  if (!result || !result.timestamp || !result.indicators?.quote?.[0]) {
    throw new Error(json.chart?.error?.description || `No OHLCV candles available for ${symbol}`);
  }

  const ts = result.timestamp;
  const q = result.indicators.quote[0];
  const adj = result.indicators.adjclose?.[0]?.adjclose;
  const byTs = new Map<number, Candle>();
  const isDailyOrHigher = interval === '1d' || interval === '1wk';

  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i];
    const h = q.high?.[i];
    const l = q.low?.[i];
    const c = q.close?.[i];
    const v = q.volume?.[i] ?? 0;
    const ac = adj?.[i] ?? c;
    if (
      o == null ||
      h == null ||
      l == null ||
      c == null ||
      !Number.isFinite(o) ||
      !Number.isFinite(h) ||
      !Number.isFinite(l) ||
      !Number.isFinite(c) ||
      c <= 0
    ) {
      continue;
    }
    const ms = ts[i] * 1000;
    byTs.set(ms, {
      timestamp: ms,
      isoDate: new Date(ms).toISOString().slice(0, isDailyOrHigher ? 10 : 19),
      open: round2(o),
      high: round2(h),
      low: round2(l),
      close: round2(c),
      adjClose: round2(ac ?? c),
      volume: Math.max(0, Math.round(v)),
    });
  }

  const candles = Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);

  if (candles.length === 0) {
    throw new Error(`Empty OHLCV dataset returned for ${symbol}`);
  }

  const meta = result.meta ?? {};
  const lastCandle = candles[candles.length - 1];
  const prevCandle = candles[Math.max(0, candles.length - 2)];
  const price = round2(meta.regularMarketPrice ?? lastCandle.close);
  const previousClose = round2(meta.previousClose ?? prevCandle.close);
  const change = round2(price - previousClose);
  const changePct = previousClose > 0 ? round2((change / previousClose) * 100) : 0;

  const catalogMatch = await getCatalogItem(symbol);
  const exchange: 'NSE' | 'BSE' = symbol.endsWith('.BO') ? 'BSE' : 'NSE';
  const ticker = catalogMatch?.ticker ?? symbol.replace(/\.(NS|BO)$/i, '');

  const avgVol20d = Math.round(
    candles.slice(-20).reduce((s, c) => s + c.volume, 0) / Math.min(20, candles.length),
  );

  const dataTsMs = meta.regularMarketTime ? meta.regularMarketTime * 1000 : lastCandle.timestamp;

  const quote: QuoteSnapshot = {
    symbol,
    ticker,
    exchange,
    companyName: catalogMatch?.companyName ?? meta.longName ?? meta.shortName ?? ticker,
    sector: catalogMatch?.sector ?? 'Indian Equity',
    industry: catalogMatch?.industry ?? 'Listed Equity',
    isin: catalogMatch?.isin ?? 'Verified via Exchange Feed',
    currency: 'INR',
    price,
    previousClose,
    change,
    changePct,
    open: round2(lastCandle.open),
    dayHigh: round2(meta.regularMarketDayHigh ?? lastCandle.high),
    dayLow: round2(meta.regularMarketDayLow ?? lastCandle.low),
    volume: Math.round(meta.regularMarketVolume ?? lastCandle.volume),
    avgVolume20d: avgVol20d,
    marketCapCr: null,
    fiftyTwoWeekHigh: meta.fiftyTwoWeekHigh ? round2(meta.fiftyTwoWeekHigh) : null,
    fiftyTwoWeekLow: meta.fiftyTwoWeekLow ? round2(meta.fiftyTwoWeekLow) : null,
    dataTimestamp: new Date(dataTsMs).toISOString(),
    fetchedAt: new Date().toISOString(),
    sourceName: exchange === 'NSE' ? 'NSE / Yahoo Live Feed' : 'BSE / Yahoo Live Feed',
    sourceUrl: `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}`,
    corporateActionAdjusted: Boolean(adj && adj.length > 0),
  };

  // Real-time TTL: 2.5s for live intraday/1d snapshots; 2m for longer historical series
  const ttl = (interval !== '1d' && interval !== '1wk') || range === '1d' || symbol.startsWith('^') ? 2500 : 2 * 60 * 1000;
  setCached(cacheKey, { quote, candles }, ttl);
  return { quote, candles };
}

export async function fetchMultiTimeframeChart(
  rawSymbol: string,
  interval: ChartInterval = '1d',
  rangeOverride?: ChartRange,
): Promise<ChartCandlesResponse> {
  const symbol = await resolveSymbolInput(rawSymbol, rawSymbol.endsWith('.BO') ? 'BSE' : 'NSE');
  const range = rangeOverride ?? DEFAULT_RANGE_FOR_INTERVAL[interval];
  const [{ quote: baseQuote, candles: baseCandles }, catalogMatch] = await Promise.all([
    fetchChartCandles(symbol, range, interval),
    getCatalogItem(symbol),
  ]);

  let quote = baseQuote;
  let candles = baseCandles;
  let marketDepth: MarketDepthSnapshot | null = null;

  // Overlay latest intraday 1m quote if viewing daily/weekly so last bar ticks live
  if (interval === '1d' || interval === '1wk') {
    try {
      const tick = await fetchChartCandles(symbol, '1d', '1m');
      quote = {
        ...quote,
        price: tick.quote.price,
        previousClose: tick.quote.previousClose || quote.previousClose,
        change: tick.quote.change,
        changePct: tick.quote.changePct,
        dayHigh: Math.max(quote.dayHigh, tick.quote.dayHigh),
        dayLow: Math.min(quote.dayLow || tick.quote.dayLow, tick.quote.dayLow || quote.dayLow),
        volume: Math.max(quote.volume, tick.quote.volume),
        dataTimestamp: tick.quote.dataTimestamp,
        fetchedAt: tick.quote.fetchedAt,
      };
      if (candles.length > 0) {
        const next = [...candles];
        const tail = next[next.length - 1];
        next[next.length - 1] = {
          ...tail,
          close: tick.quote.price,
          adjClose: tick.quote.price,
          high: Math.max(tail.high, tick.quote.price),
          low: Math.min(tail.low, tick.quote.price),
        };
        candles = next;
      }
    } catch {
      // Keep base chart cleanly if 1m tick is temporarily unavailable
    }
  }

  const angelLive = await fetchAngelLiveQuote(symbol, catalogMatch?.scripCode);
  if (angelLive) {
    const merged = mergeAngelQuoteIntoBundle(quote, candles, [], angelLive);
    quote = merged.quote;
    candles = merged.candles;
    marketDepth = merged.marketDepth;
  }

  return {
    symbol,
    interval,
    range,
    quote,
    candles,
    marketDepth,
    feedMode: getAngelStatus().connected && marketDepth ? 'ANGEL_HYBRID' : 'YAHOO_FALLBACK',
    fetchedAt: new Date().toISOString(),
  };
}

interface YahooQuoteSummaryResponse {
  quoteSummary?: {
    result?: Array<{
      summaryDetail?: {
        marketCap?: { raw?: number };
        trailingPE?: { raw?: number };
        forwardPE?: { raw?: number };
        dividendYield?: { raw?: number };
      };
      defaultKeyStatistics?: {
        priceToBook?: { raw?: number };
        pegRatio?: { raw?: number };
        enterpriseToEbitda?: { raw?: number };
        trailingEps?: { raw?: number };
        bookValue?: { raw?: number };
      };
      financialData?: {
        returnOnEquity?: { raw?: number };
        operatingMargins?: { raw?: number };
        profitMargins?: { raw?: number };
        revenueGrowth?: { raw?: number };
        earningsGrowth?: { raw?: number };
        debtToEquity?: { raw?: number };
        currentRatio?: { raw?: number };
        freeCashflow?: { raw?: number };
      };
    }>;
  };
}

export async function fetchFundamentals(quote: QuoteSnapshot): Promise<FundamentalMetrics> {
  const cacheKey = `fund:${quote.symbol}`;
  const cached = getCached<FundamentalMetrics>(cacheKey);
  if (cached) return cached;

  let mcapCr: number | null = quote.marketCapCr;
  let trailingPE: number | null = null;
  let forwardPE: number | null = null;
  let priceToBook: number | null = null;
  let pegRatio: number | null = null;
  let evToEbitda: number | null = null;
  let roePct: number | null = null;
  let operatingMarginPct: number | null = null;
  let netMarginPct: number | null = null;
  let revenueGrowthYoYPct: number | null = null;
  let earningsGrowthYoYPct: number | null = null;
  let debtToEquity: number | null = null;
  let currentRatio: number | null = null;
  let freeCashFlowCr: number | null = null;
  let dividendYieldPct: number | null = null;
  let eps: number | null = null;
  let bookValuePerShare: number | null = null;

  try {
    const auth = await getYahooCrumb();
    if (auth) {
      const url = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(
        quote.symbol,
      )}?modules=summaryDetail,defaultKeyStatistics,financialData&crumb=${encodeURIComponent(auth.crumb)}`;
      const res = await fetch(url, {
        headers: { ...YAHOO_HEADERS, Cookie: auth.cookie },
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const json = (await res.json()) as YahooQuoteSummaryResponse;
        const r = json.quoteSummary?.result?.[0];
        if (r) {
          const sd = r.summaryDetail;
          const ks = r.defaultKeyStatistics;
          const fd = r.financialData;

          if (sd?.marketCap?.raw) mcapCr = round2(sd.marketCap.raw / 1e7);
          if (sd?.trailingPE?.raw) trailingPE = sd.trailingPE.raw;
          if (sd?.forwardPE?.raw) forwardPE = sd.forwardPE.raw;
          if (sd?.dividendYield?.raw) dividendYieldPct = sd.dividendYield.raw * 100;

          if (ks?.priceToBook?.raw) priceToBook = ks.priceToBook.raw;
          if (ks?.pegRatio?.raw) pegRatio = ks.pegRatio.raw;
          if (ks?.enterpriseToEbitda?.raw) evToEbitda = ks.enterpriseToEbitda.raw;
          if (ks?.trailingEps?.raw) eps = ks.trailingEps.raw;
          if (ks?.bookValue?.raw) bookValuePerShare = ks.bookValue.raw;

          if (fd?.returnOnEquity?.raw !== undefined) roePct = fd.returnOnEquity.raw * 100;
          if (fd?.operatingMargins?.raw !== undefined) operatingMarginPct = fd.operatingMargins.raw * 100;
          if (fd?.profitMargins?.raw !== undefined) netMarginPct = fd.profitMargins.raw * 100;
          if (fd?.revenueGrowth?.raw !== undefined) revenueGrowthYoYPct = fd.revenueGrowth.raw * 100;
          if (fd?.earningsGrowth?.raw !== undefined) earningsGrowthYoYPct = fd.earningsGrowth.raw * 100;
          // Yahoo reports debtToEquity in percentage (e.g., 45 means 0.45x)
          if (fd?.debtToEquity?.raw !== undefined) debtToEquity = fd.debtToEquity.raw / 100;
          if (fd?.currentRatio?.raw !== undefined) currentRatio = fd.currentRatio.raw;
          if (fd?.freeCashflow?.raw !== undefined) freeCashFlowCr = round2(fd.freeCashflow.raw / 1e7);
        }
      }
    }
  } catch (err) {
    console.warn(`Fundamental summary fetch degraded for ${quote.symbol}:`, err);
  }

  const metrics = evaluateFundamentals({
    symbol: quote.symbol,
    sector: quote.sector,
    price: quote.price,
    marketCapCr: mcapCr,
    trailingPE,
    forwardPE,
    priceToBook,
    pegRatio,
    evToEbitda,
    roePct,
    rocePct: null,
    operatingMarginPct,
    netMarginPct,
    revenueGrowthYoYPct,
    earningsGrowthYoYPct,
    debtToEquity,
    currentRatio,
    interestCoverage: null,
    freeCashFlowCr,
    dividendYieldPct,
    eps,
    bookValuePerShare,
    dataTimestamp: quote.dataTimestamp,
    sourceName: 'Exchange Filings / Yahoo QuoteSummary',
  });

  setCached(cacheKey, metrics, 15 * 60 * 1000);
  return metrics;
}

export async function fetchLiveQuoteSnapshot(rawSymbol: string): Promise<{
  quote: QuoteSnapshot;
  latestCandle: Candle | null;
  marketDepth: MarketDepthSnapshot | null;
  feedMode: 'ANGEL_HYBRID' | 'YAHOO_FALLBACK';
  fetchedAt: string;
}> {
  const symbol = await resolveSymbolInput(rawSymbol, rawSymbol.endsWith('.BO') ? 'BSE' : 'NSE');
  const [liveChart, catalogMatch] = await Promise.all([
    fetchChartCandles(symbol, '1d', '1m').catch(() => fetchChartCandles(symbol, '5d', '1d')),
    getCatalogItem(symbol),
  ]);
  let quote = liveChart.quote;
  let latestCandle = liveChart.candles[liveChart.candles.length - 1] ?? null;
  let marketDepth: MarketDepthSnapshot | null = null;

  const angelLive = await fetchAngelLiveQuote(symbol, catalogMatch?.scripCode);
  if (angelLive) {
    const merged = mergeAngelQuoteIntoBundle(quote, liveChart.candles, [], angelLive);
    quote = merged.quote;
    latestCandle = merged.candles[merged.candles.length - 1] ?? latestCandle;
    marketDepth = merged.marketDepth;
  }

  return {
    quote,
    latestCandle,
    marketDepth,
    feedMode: getAngelStatus().connected && marketDepth ? 'ANGEL_HYBRID' : 'YAHOO_FALLBACK',
    fetchedAt: new Date().toISOString(),
  };
}

export async function fetchFullStockBundle(
  rawSymbol: string,
  options: { includeBrokerDepth?: boolean } = {},
): Promise<{
  quote: QuoteSnapshot;
  candles: Candle[];
  intradayCandles: Candle[];
  technicals: TechnicalSummary;
  fundamentals: FundamentalMetrics;
  marketDepth: MarketDepthSnapshot | null;
}> {
  const { includeBrokerDepth = true } = options;
  const symbol = await resolveSymbolInput(rawSymbol, rawSymbol.endsWith('.BO') ? 'BSE' : 'NSE');
  const { quote: yahooQuote, candles: yahooCandles } = await fetchChartCandles(symbol, '1y', '1d');

  let quote = yahooQuote;
  let candles = yahooCandles;
  let intradayCandles: Candle[] = [];
  try {
    const intra = await fetchChartCandles(symbol, '5d', '15m');
    intradayCandles = intra.candles;
  } catch {
    intradayCandles = [];
  }

  // Always overlay real-time 1m quote tick onto cached 1y history
  try {
    const tick = await fetchChartCandles(symbol, '1d', '1m');
    quote = {
      ...quote,
      price: tick.quote.price,
      previousClose: tick.quote.previousClose || quote.previousClose,
      change: tick.quote.change,
      changePct: tick.quote.changePct,
      dayHigh: Math.max(quote.dayHigh, tick.quote.dayHigh),
      dayLow: Math.min(quote.dayLow || tick.quote.dayLow, tick.quote.dayLow || quote.dayLow),
      volume: Math.max(quote.volume, tick.quote.volume),
      dataTimestamp: tick.quote.dataTimestamp,
      fetchedAt: tick.quote.fetchedAt,
    };
  } catch {
    // Keep 1d quote cleanly if 1m bar unavailable
  }

  let marketDepth: MarketDepthSnapshot | null = null;
  if (includeBrokerDepth) {
    const catalogMatch = await getCatalogItem(symbol);
    const angelLive = await fetchAngelLiveQuote(symbol, catalogMatch?.scripCode);
    if (angelLive) {
      const merged = mergeAngelQuoteIntoBundle(quote, candles, intradayCandles, angelLive);
      quote = merged.quote;
      candles = merged.candles;
      intradayCandles = merged.intradayCandles;
      marketDepth = merged.marketDepth;
    }
  }

  const technicals = buildTechnicalSummary(candles, intradayCandles);
  const fundamentals = await fetchFundamentals(quote);
  if (fundamentals.marketCapCr && !quote.marketCapCr) {
    quote.marketCapCr = fundamentals.marketCapCr;
  }

  return { quote, candles, intradayCandles, technicals, fundamentals, marketDepth };
}

export async function fetchMarketOverview(): Promise<{
  indices: IndexSnapshot[];
  sectors: SectorRotationRow[];
  universeStats: { totalIndexed: number; nseCount: number; bseCount: number };
  fetchedAt: string;
}> {
  const cacheKey = 'market:overview';
  const cached = getCached<{
    indices: IndexSnapshot[];
    sectors: SectorRotationRow[];
    universeStats: { totalIndexed: number; nseCount: number; bseCount: number };
    fetchedAt: string;
  }>(cacheKey);
  if (cached) return cached;

  const indexResults = await Promise.allSettled(
    MARKET_INDICES.map(async (idx) => {
      const { quote } = await fetchChartCandles(idx.symbol, '5d', '1d');
      const ageDays = (Date.now() - new Date(quote.dataTimestamp).getTime()) / 86_400_000;
      return {
        symbol: idx.symbol,
        name: idx.name,
        price: quote.price,
        change: quote.change,
        changePct: quote.changePct,
        dayHigh: quote.dayHigh,
        dayLow: quote.dayLow,
        timestamp: quote.dataTimestamp,
        stale: ageDays > 5,
      } satisfies IndexSnapshot;
    }),
  );

  const indices: IndexSnapshot[] = indexResults
    .filter((r): r is PromiseFulfilledResult<IndexSnapshot> => r.status === 'fulfilled')
    .map((r) => r.value);

  // Benchmark Nifty 3M return for Relative Strength
  let nifty3m = 0;
  try {
    const nifty = await fetchChartCandles('^NSEI', '6mo', '1d');
    const c = nifty.candles;
    if (c.length > 63) {
      const base = c[c.length - 64].close;
      nifty3m = ((c[c.length - 1].close - base) / base) * 100;
    }
  } catch {
    nifty3m = 0;
  }

  const sectorResults = await Promise.allSettled(
    SECTOR_INDICES.map(async (s): Promise<SectorRotationRow> => {
      const { quote, candles } = await fetchChartCandles(s.indexSymbol, '6mo', '1d');
      const last = candles[candles.length - 1]?.close ?? quote.price;
      const retN = (bars: number) => {
        if (candles.length <= bars) return null;
        const base = candles[candles.length - 1 - bars].close;
        return base > 0 ? round2(((last - base) / base) * 100) : null;
      };
      const c1W = retN(5);
      const c1M = retN(21);
      const c3M = retN(63);
      const rs = c3M !== null ? round2(c3M - nifty3m) : null;

      let quadrant: SectorRotationRow['quadrant'] = 'Lagging';
      if ((rs ?? 0) >= 0 && (c1M ?? 0) >= 0) quadrant = 'Leading';
      else if ((rs ?? 0) < 0 && (c1W ?? 0) > 0) quadrant = 'Improving';
      else if ((rs ?? 0) >= 0 && (c1W ?? 0) < 0) quadrant = 'Weakening';

      return {
        sector: s.sector,
        indexSymbol: s.indexSymbol,
        change1D: quote.changePct,
        change1W: c1W,
        change1M: c1M,
        change3M: c3M,
        relativeStrengthVsNifty: rs,
        quadrant,
        timestamp: quote.dataTimestamp,
      } satisfies SectorRotationRow;
    }),
  );

  const sectors = sectorResults
    .filter((r): r is PromiseFulfilledResult<SectorRotationRow> => r.status === 'fulfilled')
    .map((r) => r.value);

  const payload = {
    indices,
    sectors,
    universeStats: getUniverseStats(),
    fetchedAt: new Date().toISOString(),
  };
  setCached(cacheKey, payload, 12 * 1000);
  return payload;
}
