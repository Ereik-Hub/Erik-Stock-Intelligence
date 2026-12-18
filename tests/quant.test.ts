import assert from 'node:assert/strict';
import test from 'node:test';
import { runWalkForwardBacktest } from '../src/quant/backtester.ts';
import { evaluateFundamentals } from '../src/quant/fundamentals.ts';
import { evaluateComplianceGate } from '../src/quant/gates.ts';
import {
  applyAdjustedCloseRatio,
  buildTechnicalSummary,
  computeCCI,
  computeDonchian,
  computeEMA,
  computeHeikinAshi,
  computeIchimoku,
  computeKeltner,
  computeOBV,
  computeParabolicSAR,
  computeRollingVWAP,
  computeRSI,
  computeSMA,
  computeStochastic,
  computeWMA,
  computeWilliamsR,
} from '../src/quant/indicators.ts';
import { calculateRiskAndPositionSize } from '../src/quant/risk.ts';
import { sortAndFilterSectorRows } from '../src/quant/sectorMatrix.ts';
import { buildHorizonScanRow, filterHorizonScanRows, scoreStockHorizon } from '../src/quant/scoring.ts';
import {
  decryptAngelSession,
  encryptAngelSession,
  extractAngelErrorMessage,
  generateTotpFromBase32,
  getNextAngelSessionExpiryMs,
  isValidAngelUrl,
  mergeAngelQuoteIntoBundle,
  normalizeAngelQuotePayload,
  parseAngelScripMaster,
} from '../server/angelOne.ts';
import { isAllowedAdminOrigin } from '../server/adminService.ts';
import { parseJsonResponse } from '../src/lib/apiClient.ts';
import { classifyHeadlineSentiment, parseRssXmlToItems } from '../server/newsFeed.ts';
import {
  getHorizonScanCandidates,
  parseBseEquityList,
  parseNseEquityCsv,
  rankUniverseSearch,
} from '../server/universeRegistry.ts';
import type { Candle, HorizonId, QuoteSnapshot, SectorRotationRow } from '../src/shared/types.ts';
import { normalizeIndianSymbol } from '../src/shared/universe.ts';

function makeSyntheticCandles(count: number, startPrice = 1000, nowMs = Date.now()): Candle[] {
  const out: Candle[] = [];
  let px = startPrice;
  for (let i = 0; i < count; i++) {
    const ts = nowMs - (count - 1 - i) * 86_400_000;
    const wave = Math.sin(i * 0.25) * 8 + 1.5;
    const open = px;
    const close = Math.max(50, px + wave);
    const high = Math.max(open, close) + 6;
    const low = Math.min(open, close) - 6;
    out.push({
      timestamp: ts,
      isoDate: new Date(ts).toISOString().slice(0, 10),
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      adjClose: Number(close.toFixed(2)),
      volume: 1_500_000,
    });
    px = close;
  }
  return out;
}

function makeQuote(lastCandle: Candle): QuoteSnapshot {
  return {
    symbol: 'RELIANCE.NS',
    ticker: 'RELIANCE',
    exchange: 'NSE',
    companyName: 'Reliance Industries Ltd',
    sector: 'Energy',
    industry: 'Oil & Gas',
    isin: 'INE002A01018',
    currency: 'INR',
    price: lastCandle.close,
    previousClose: lastCandle.open,
    change: Number((lastCandle.close - lastCandle.open).toFixed(2)),
    changePct: Number((((lastCandle.close - lastCandle.open) / lastCandle.open) * 100).toFixed(2)),
    open: lastCandle.open,
    dayHigh: lastCandle.high,
    dayLow: lastCandle.low,
    volume: lastCandle.volume,
    avgVolume20d: lastCandle.volume,
    marketCapCr: 1800000,
    fiftyTwoWeekHigh: lastCandle.high * 1.1,
    fiftyTwoWeekLow: lastCandle.low * 0.8,
    dataTimestamp: new Date(lastCandle.timestamp).toISOString(),
    fetchedAt: new Date().toISOString(),
    sourceName: 'Unit Test Feed',
    sourceUrl: 'https://finance.yahoo.com/quote/RELIANCE.NS',
    corporateActionAdjusted: true,
  };
}

test('SMA, EMA, Wilder RSI, and corporate-action adjustment compute accurately', () => {
  const sma = computeSMA([10, 20, 30, 40, 50], 3);
  assert.deepEqual(sma, [null, null, 20, 30, 40]);

  const ema = computeEMA([10, 20, 30, 40, 50], 3);
  assert.equal(ema[2], 20);
  assert.equal(ema[3], 30);

  const rsi = computeRSI([44, 44.34, 44.09, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46], 14);
  assert.ok(rsi[14] !== null && rsi[14]! > 60 && rsi[14]! < 80);

  const adjusted = applyAdjustedCloseRatio([
    { timestamp: 1, isoDate: '2025-01-01', open: 1000, high: 1020, low: 980, close: 1000, adjClose: 500, volume: 100 },
  ]);
  assert.equal(adjusted[0].open, 500);
  assert.equal(adjusted[0].high, 510);
  assert.equal(adjusted[0].low, 490);
});

test('Compliance gate approves fresh liquid data and rejects stale or illiquid feeds', () => {
  const now = Date.UTC(2026, 11, 16, 6, 0, 0);
  const candles = makeSyntheticCandles(150, 1200, now);
  const quote = makeQuote(candles[candles.length - 1]);

  const pass = evaluateComplianceGate(quote, candles, 'swing', undefined, now);
  assert.equal(pass.status, 'APPROVED');

  const forcedStale = evaluateComplianceGate(quote, candles, 'swing', { simulateStaleReject: true }, now);
  assert.equal(forcedStale.status, 'REJECTED_STALE');

  const oldNow = now + 10 * 86_400_000;
  const aged = evaluateComplianceGate(quote, candles, 'swing', undefined, oldNow);
  assert.equal(aged.status, 'REJECTED_STALE');

  const shallow = evaluateComplianceGate(quote, candles.slice(-10), 'swing', undefined, now);
  assert.equal(shallow.status, 'REJECTED_RISK');
});

test('All 6 horizon scoring models enforce uncalibrated labels and gate blocking', () => {
  const now = Date.UTC(2026, 11, 16, 6, 0, 0);
  const candles = makeSyntheticCandles(150, 1500, now);
  const quote = makeQuote(candles[candles.length - 1]);
  const technicals = buildTechnicalSummary(candles);
  const fundamentals = evaluateFundamentals({
    symbol: quote.symbol,
    sector: quote.sector,
    price: quote.price,
    marketCapCr: 500000,
    trailingPE: 22,
    forwardPE: 19,
    priceToBook: 3.1,
    pegRatio: 1.1,
    evToEbitda: 14,
    roePct: 19,
    rocePct: 21,
    operatingMarginPct: 20,
    netMarginPct: 13,
    revenueGrowthYoYPct: 14,
    earningsGrowthYoYPct: 18,
    debtToEquity: 0.25,
    currentRatio: 1.6,
    interestCoverage: 8,
    freeCashFlowCr: 22000,
    dividendYieldPct: 1.1,
    eps: 68,
    bookValuePerShare: 480,
    dataTimestamp: quote.dataTimestamp,
    sourceName: 'Test Filings',
  });

  const horizons: HorizonId[] = ['intraday', 'btst', 'swing', 'short_term', 'long_term', 'multibagger'];
  for (const h of horizons) {
    const rep = scoreStockHorizon({ horizon: h, quote, candles, technicals, fundamentals, nowMs: now });
    assert.equal(rep.isCalibratedProbability, false);
    assert.equal(rep.gateStatus, 'APPROVED');
    assert.ok(rep.researchScore >= 0 && rep.researchScore <= 100);
    assert.ok(rep.supportingEvidence.length > 0);
    assert.ok(rep.contradictoryEvidence.length > 0);
  }

  const halted = scoreStockHorizon({
    horizon: 'swing',
    quote,
    candles,
    technicals,
    fundamentals,
    gateOverride: { simulateStaleReject: true },
    nowMs: now,
  });
  assert.equal(halted.gateStatus, 'REJECTED_STALE');
  assert.equal(halted.researchScore, 0);
  assert.equal(halted.scoreBand, 'Halted');
});

test('Walk-forward backtester splits IS/OOS and models Indian statutory costs', () => {
  const candles = makeSyntheticCandles(240, 1000);
  const res = runWalkForwardBacktest(candles, {
    symbol: 'TCS.NS',
    strategy: 'EMA_CROSSOVER',
    initialCapital: 500000,
    inSamplePct: 70,
    mode: 'DELIVERY',
    slippageBps: 10,
    stopLossPct: 5,
    takeProfitPct: 12,
  });

  assert.ok(res.equityCurve.some((p) => p.segment === 'IN_SAMPLE'));
  assert.ok(res.equityCurve.some((p) => p.segment === 'OUT_OF_SAMPLE'));
  assert.ok(res.biasWarnings.length >= 2);
  if (res.combined.totalTrades > 0) {
    assert.ok(res.combined.totalCostsPaidInr > 0);
  }
});

test('Risk sizer enforces portfolio heat and 25% concentration limits', () => {
  const pass = calculateRiskAndPositionSize({
    accountCapitalInr: 500000,
    riskPerTradePct: 1,
    entryPrice: 1000,
    stopLossPrice: 950,
    targetPrice: 1120,
    atr14: 22,
    existingPortfolioRiskInr: 2000,
    maxPortfolioHeatPct: 6,
    winRateAssumptionPct: 50,
  });
  assert.equal(pass.recommendedShares, 100);
  assert.equal(pass.riskGateStatus, 'PASS');
  assert.ok(pass.halfKellyPct !== null && pass.halfKellyPct > 0);

  const heatReject = calculateRiskAndPositionSize({
    accountCapitalInr: 500000,
    riskPerTradePct: 2,
    entryPrice: 1000,
    stopLossPrice: 950,
    targetPrice: 1100,
    atr14: 22,
    existingPortfolioRiskInr: 25000,
    maxPortfolioHeatPct: 6,
  });
  assert.equal(heatReject.riskGateStatus, 'REJECTED');
});

test('Angel One SmartAPI TOTP generator, scrip parser, host allowlist, and hybrid merge work cleanly', () => {
  // RFC 6238 SHA-1 test secret "12345678901234567890" -> Base32 "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" at t=59s -> 287082
  assert.equal(generateTotpFromBase32('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000), '287082');
  assert.throws(() => generateTotpFromBase32('invalid-secret-1!'), /Base32/i);

  const scripMap = parseAngelScripMaster([
    { token: '99999', symbol: 'RELIANCE-BL', name: 'RELIANCE', exch_seg: 'NSE' },
    { token: '2885', symbol: 'RELIANCE-EQ', name: 'RELIANCE', exch_seg: 'NSE' },
    { token: '11536', symbol: 'TCS-EQ', name: 'TCS', exch_seg: 'NSE' },
    { token: '500325', symbol: 'RELIANCE', name: 'RELIANCE', exch_seg: 'BSE' },
  ]);
  assert.equal(scripMap.get('NSE:RELIANCE'), '2885');
  assert.equal(scripMap.get('NSE:RELIANCE-EQ'), '2885');
  assert.equal(scripMap.get('NSE:TCS'), '11536');
  assert.equal(scripMap.get('BSE:RELIANCE'), '500325');
  assert.equal(scripMap.get('BSE:500325'), '500325');

  assert.equal(isValidAngelUrl('https://apiconnect.angelone.in/rest/auth'), true);
  assert.equal(isValidAngelUrl('https://margincalculator.angelbroking.com/OpenAPI_File/files/OpenAPIScripMaster.json'), true);
  assert.equal(isValidAngelUrl('http://apiconnect.angelone.in'), false);
  assert.equal(isValidAngelUrl('https://127.0.0.1/api'), false);

  const now = Date.UTC(2026, 11, 16, 6, 0, 0);
  const nextExpiry = getNextAngelSessionExpiryMs(now);
  assert.ok(nextExpiry > now && nextExpiry - now <= 86_400_000);

  const normalized = normalizeAngelQuotePayload(
    {
      status: true,
      message: 'SUCCESS',
      data: {
        fetched: [
          {
            exchange: 'NSE',
            tradingSymbol: 'RELIANCE-EQ',
            symbolToken: '2885',
            ltp: 1325.4,
            open: 1312,
            high: 1330,
            low: 1308,
            close: 1310,
            netChange: 15.4,
            percentChange: 1.18,
            tradeVolume: 4200000,
            lowerCircuit: 1179.0,
            upperCircuit: 1441.0,
            totBuyQuan: 120000,
            totSellQuan: 95000,
            depth: {
              buy: [{ price: 1325.2, quantity: 300, orders: 2 }],
              sell: [{ price: 1325.5, quantity: 500, orders: 4 }],
            },
          },
        ],
      },
    },
    'RELIANCE.NS',
    'NSE',
  );
  assert.ok(normalized !== null);
  assert.equal(normalized!.ltp, 1325.4);
  assert.equal(normalized!.marketDepth.bids[0].price, 1325.2);
  assert.equal(normalized!.marketDepth.asks[0].price, 1325.5);
  assert.equal(normalized!.marketDepth.spreadInr, 0.3);
  assert.equal(normalized!.marketDepth.totalBuyQty, 120000);

  const candles = makeSyntheticCandles(40, 1290, now);
  const quote = makeQuote(candles[candles.length - 1]);
  const merged = mergeAngelQuoteIntoBundle(quote, candles, [], normalized!);
  assert.equal(merged.quote.price, 1325.4);
  assert.equal(merged.quote.sourceName, 'Angel One SmartAPI + Yahoo Adjusted History');
  assert.equal(merged.candles[merged.candles.length - 1].close, 1325.4);
  assert.equal(merged.marketDepth.totalSellQty, 95000);

  assert.equal(
    extractAngelErrorMessage({ status: false, message: 'Invalid TOTP', errorcode: 'AB1050' }, 'fallback'),
    'Invalid TOTP (AB1050)',
  );
});

test('NSE/BSE master list parsers, search ranking, and symbol normalization cover full market', () => {
  assert.equal(normalizeIndianSymbol('M&M', 'NSE'), 'M&M.NS');
  assert.equal(normalizeIndianSymbol('NSE:TCS', 'BSE'), 'TCS.NS');
  assert.equal(normalizeIndianSymbol('BSE:ABB', 'NSE'), 'ABB.BO');

  const nseCsv = [
    'SYMBOL,NAME OF COMPANY, SERIES, DATE OF LISTING, PAID UP VALUE, MARKET LOT, ISIN NUMBER, FACE VALUE',
    'M&M,"Mahindra & Mahindra Limited",EQ,03-JAN-1996,5,1,INE101A01026,5',
    'ZOMATO,"Zomato Limited",EQ,23-JUL-2021,1,1,INE758T01015,1',
  ].join('\n');
  const nseItems = parseNseEquityCsv(nseCsv);
  assert.equal(nseItems.length, 2);
  assert.equal(nseItems[0].symbol, 'M&M.NS');
  assert.equal(nseItems[1].isin, 'INE758T01015');

  const bseItems = parseBseEquityList([
    { SCRIP_CD: '500002', Scrip_Name: 'ABB India Limited', Status: 'Active', scrip_id: 'ABB', GROUP: 'A', ISIN_NUMBER: 'INE117A01022' },
    { SCRIP_CD: '999999', Scrip_Name: 'Suspended Co', Status: 'Suspended', scrip_id: 'SUSP', GROUP: 'Z', ISIN_NUMBER: 'INE000000000' },
  ]);
  assert.equal(bseItems.length, 1);
  assert.equal(bseItems[0].symbol, 'ABB.BO');
  assert.equal(bseItems[0].scripCode, '500002');

  const combined = [...nseItems, ...bseItems];
  const byCode = rankUniverseSearch(combined, '500002', 'ALL', 10);
  assert.equal(byCode[0]?.symbol, 'ABB.BO');

  const byTicker = rankUniverseSearch(combined, 'ZOMATO', 'ALL', 10);
  assert.equal(byTicker[0]?.symbol, 'ZOMATO.NS');
});

test('Horizon setup scanner builder and filters validate entry/target/stop-loss bounds and rank cleanly', () => {
  const now = Date.UTC(2026, 11, 16, 6, 0, 0);
  const candles = makeSyntheticCandles(150, 1400, now);
  const quote = makeQuote(candles[candles.length - 1]);
  const technicals = buildTechnicalSummary(candles);
  const fundamentals = evaluateFundamentals({
    symbol: quote.symbol,
    sector: quote.sector,
    price: quote.price,
    marketCapCr: 500000,
    trailingPE: 20,
    forwardPE: 18,
    priceToBook: 2.8,
    pegRatio: 1.0,
    evToEbitda: 12,
    roePct: 21,
    rocePct: 23,
    operatingMarginPct: 22,
    netMarginPct: 14,
    revenueGrowthYoYPct: 16,
    earningsGrowthYoYPct: 20,
    debtToEquity: 0.2,
    currentRatio: 1.8,
    interestCoverage: 9,
    freeCashFlowCr: 25000,
    dividendYieldPct: 1.2,
    eps: 75,
    bookValuePerShare: 500,
    dataTimestamp: quote.dataTimestamp,
    sourceName: 'Unit Filings',
  });

  const rep = scoreStockHorizon({ horizon: 'swing', quote, candles, technicals, fundamentals, nowMs: now });
  const goodRow = buildHorizonScanRow(rep, 'Energy');
  goodRow.researchScore = 72;
  goodRow.rewardToRisk = 2.1;

  const lowScoreRow = { ...goodRow, symbol: 'LOW.NS', ticker: 'LOW', researchScore: 49 };
  const lowRrRow = { ...goodRow, symbol: 'LOWRR.NS', ticker: 'LOWRR', rewardToRisk: 1.2 };
  const blockedRow = { ...goodRow, symbol: 'BLK.NS', ticker: 'BLK', gateStatus: 'REJECTED_RISK' as const };
  const invalidStopRow = { ...goodRow, symbol: 'BADSL.NS', ticker: 'BADSL', stopLoss: goodRow.entryPrice + 5 };
  const invalidTargetRow = { ...goodRow, symbol: 'BADTP.NS', ticker: 'BADTP', targetBase: goodRow.entryPrice - 2 };
  const higherScoreRow = { ...goodRow, symbol: 'TOP.NS', ticker: 'TOP', researchScore: 84, rewardToRisk: 2.4 };

  const strictFiltered = filterHorizonScanRows([
    lowScoreRow,
    lowRrRow,
    blockedRow,
    invalidStopRow,
    invalidTargetRow,
    goodRow,
    higherScoreRow,
  ]);
  assert.deepEqual(strictFiltered.map((r) => r.ticker), ['TOP', 'RELIANCE']);

  const relaxedFiltered = filterHorizonScanRows(
    [lowScoreRow, blockedRow, invalidStopRow, invalidTargetRow, goodRow],
    { minScore: 0, minRewardToRisk: 0, approvedOnly: false },
  );
  // Invalid entry/stop/target rows must always be excluded even when thresholds are relaxed
  assert.deepEqual(relaxedFiltered.map((r) => r.ticker), ['RELIANCE', 'LOW', 'BLK']);
});

test('Full-universe Horizon candidate selector prioritizes leaders, filters exchange/sector, and paginates', async () => {
  const page1 = await getHorizonScanCandidates({ exchange: 'NSE', sector: 'Banking', offset: 0, limit: 5 });
  assert.ok(page1.totalIndexed > 0);
  assert.equal(page1.offset, 0);
  assert.ok(page1.candidates.length > 0 && page1.candidates.length <= 5);
  assert.ok(page1.candidates.every((c) => c.exchange === 'NSE'));
  assert.ok(page1.candidates.every((c) => c.sector.toUpperCase().includes('BANK') || c.industry.toUpperCase().includes('BANK')));

  if (page1.nextOffset !== null) {
    const page2 = await getHorizonScanCandidates({
      exchange: 'NSE',
      sector: 'Banking',
      offset: page1.nextOffset,
      limit: 5,
    });
    const page1Syms = new Set(page1.candidates.map((c) => c.symbol));
    assert.ok(page2.candidates.every((c) => !page1Syms.has(c.symbol)));
  }
});

test('Verified news RSS parser extracts publisher source, cleans HTML entities, and scores headline sentiment', () => {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss><channel>
    <item>
      <title>ITC shares surge 4% on Q3 dividend &amp; growth update - Economic Times</title>
      <link>https://economictimes.indiatimes.com/itc-q3</link>
      <pubDate>Thu, 17 Dec 2026 09:00:00 GMT</pubDate>
      <description>&lt;a href="https://economictimes.indiatimes.com/itc-q3"&gt;ITC shares surge 4% on Q3 dividend &amp;amp; growth update&lt;/a&gt; Economic Times</description>
      <source url="https://economictimes.indiatimes.com">Economic Times</source>
    </item>
    <item>
      <title>SEBI imposes penalty over disclosure delay</title>
      <link>https://www.sebi.gov.in/order-1</link>
      <pubDate>Thu, 17 Dec 2026 08:00:00 GMT</pubDate>
      <description>Regulator announced an order regarding late exchange filing.</description>
    </item>
  </channel></rss>`;

  const parsed = parseRssXmlToItems(sampleXml, 'Google News India', 10);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].headline, 'ITC shares surge 4% on Q3 dividend & growth update');
  assert.equal(parsed[0].sourceName, 'Economic Times');
  assert.equal(parsed[0].sentiment, 'Positive');
  assert.ok(parsed[0].summary.includes('Reported by Economic Times'));

  assert.equal(parsed[1].sourceName, 'Google News India');
  assert.equal(classifyHeadlineSentiment(parsed[1].headline), 'Negative');
});

test('NIFTY Sector Performance Matrix sorts low-to-high, high-to-low, handles nulls, and filters quadrants', () => {
  const rows: SectorRotationRow[] = [
    { sector: 'Banking', indexSymbol: '^NSEBANK', change1D: 0.21, change1W: -1.3, change1M: 2.7, change3M: 4, relativeStrengthVsNifty: 2.31, quadrant: 'Leading', timestamp: '' },
    { sector: 'Pharma', indexSymbol: '^CNXPHARMA', change1D: 1.35, change1W: 4.73, change1M: 12.25, change3M: 12, relativeStrengthVsNifty: 10.19, quadrant: 'Leading', timestamp: '' },
    { sector: 'FMCG', indexSymbol: '^CNXFMCG', change1D: -0.57, change1W: -1.11, change1M: 2.18, change3M: -2, relativeStrengthVsNifty: -4.18, quadrant: 'Lagging', timestamp: '' },
    { sector: 'Metals', indexSymbol: '^CNXMETAL', change1D: 0.48, change1W: 0.04, change1M: -4.71, change3M: -15, relativeStrengthVsNifty: -19.45, quadrant: 'Improving', timestamp: '' },
  ];

  const highToLow1D = sortAndFilterSectorRows(rows, { sortKey: 'change1D', sortDir: 'desc' });
  assert.deepEqual(highToLow1D.map((r) => r.sector), ['Pharma', 'Metals', 'Banking', 'FMCG']);

  const lowToHigh1D = sortAndFilterSectorRows(rows, { sortKey: 'change1D', sortDir: 'asc' });
  assert.deepEqual(lowToHigh1D.map((r) => r.sector), ['FMCG', 'Banking', 'Metals', 'Pharma']);

  const leadingOnly = sortAndFilterSectorRows(rows, {
    sortKey: 'relativeStrengthVsNifty',
    sortDir: 'asc',
    quadrant: 'Leading',
  });
  assert.deepEqual(leadingOnly.map((r) => r.sector), ['Banking', 'Pharma']);
});

test('Extended chart indicators (WMA, VWAP, SAR, Ichimoku, Donchian, Keltner, Stochastic, CCI, Williams %R, OBV, Heikin Ashi) compute deterministically', () => {
  const now = Date.UTC(2026, 11, 17, 6, 0, 0);
  const candles = makeSyntheticCandles(70, 1200, now);
  const closes = candles.map((c) => c.close);

  const wma = computeWMA([10, 20, 30], 3);
  assert.equal(wma[2], 23.33); // (10*1 + 20*2 + 30*3) / 6 = 140/6

  const vwap = computeRollingVWAP(candles);
  assert.ok(vwap.every((v) => v !== null && v > 0));

  const sar = computeParabolicSAR(candles);
  assert.ok(sar[69] !== null && sar[69]! > 0);

  const ichi = computeIchimoku(candles);
  assert.ok(ichi.tenkan[69] !== null && ichi.kijun[69] !== null && ichi.senkouB[69] !== null);

  const dc = computeDonchian(candles, 20);
  assert.ok(dc.upper[69]! >= dc.middle[69]! && dc.middle[69]! >= dc.lower[69]!);

  const kc = computeKeltner(candles, 20, 2);
  assert.ok(kc.upper[69]! > kc.middle[69]! && kc.middle[69]! > kc.lower[69]!);

  const stoch = computeStochastic(candles, 14, 3, 3);
  assert.ok(stoch.kLine[69]! >= 0 && stoch.kLine[69]! <= 100);
  assert.ok(stoch.dLine[69]! >= 0 && stoch.dLine[69]! <= 100);

  const cci = computeCCI(candles, 20);
  assert.ok(cci[69] !== null && Number.isFinite(cci[69]!));

  const willR = computeWilliamsR(candles, 14);
  assert.ok(willR[69]! >= -100 && willR[69]! <= 0);

  const obv = computeOBV(candles);
  assert.equal(obv.length, candles.length);

  const ha = computeHeikinAshi(candles);
  assert.equal(ha.length, closes.length);
  assert.ok(ha.every((bar) => bar.high >= bar.open && bar.high >= bar.close && bar.low <= bar.open && bar.low <= bar.close));
});

test('24-hour Angel One AES-256-GCM session encryption, tamper protection, origin allowlist, and safe JSON guard work', async () => {
  const now = Date.UTC(2026, 11, 18, 8, 0, 0);
  const expiry = getNextAngelSessionExpiryMs(now);
  assert.equal(expiry - now, 24 * 60 * 60 * 1000);

  const key = Buffer.alloc(32, 7);
  const wrongKey = Buffer.alloc(32, 9);
  const sampleSession = {
    jwtToken: 'ey.sample.jwt',
    refreshToken: 'refresh-tok',
    feedToken: 'feed-tok',
    clientCode: 'A12345',
    connectedAtMs: now,
    expiresAtMs: expiry,
    lastRenewedAtMs: now,
    renewalCount: 0,
  };

  const encrypted = encryptAngelSession(sampleSession, key);
  assert.equal(encrypted.v, 1);
  assert.ok(!encrypted.data.includes('ey.sample.jwt'));

  const decrypted = decryptAngelSession(encrypted, key);
  assert.ok(decrypted !== null);
  assert.equal(decrypted!.jwtToken, 'ey.sample.jwt');
  assert.equal(decrypted!.expiresAtMs, expiry);
  assert.equal(decryptAngelSession(encrypted, wrongKey), null);
  assert.equal(decryptAngelSession({ ...encrypted, tag: 'invalid-tag' }, key), null);

  assert.equal(isAllowedAdminOrigin('http://localhost:3000'), true);
  assert.equal(isAllowedAdminOrigin('https://evil-untrusted.example.com'), false);

  const htmlRes = new Response('<!doctype html><html><body>SPA</body></html>', {
    status: 200,
    headers: { 'content-type': 'text/html' },
  });
  await assert.rejects(() => parseJsonResponse(htmlRes), /returned HTML instead of JSON/i);

  const jsonRes = new Response(JSON.stringify({ status: 'ok' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
  const parsed = await parseJsonResponse<{ status: string }>(jsonRes);
  assert.equal(parsed.status, 'ok');
});
