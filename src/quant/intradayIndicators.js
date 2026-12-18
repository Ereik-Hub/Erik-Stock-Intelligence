import { assessCandleCompleteness, computeCLP, computeCMF, computeIntradayCumulativeRvol, computeMFI, computeStandardAndCprPivots, computeStochasticRSI, } from './btstIndicators.js';
import { computeADX, computeATR, computeBollinger, computeCCI, computeEMA, computeMACD, computeOBV, computeRSI, computeRollingVWAP, computeSMA, computeSupertrend, round2, } from './indicators.js';
function lastValid(arr) {
    for (let i = arr.length - 1; i >= 0; i--) {
        if (arr[i] !== null && Number.isFinite(arr[i])) {
            return arr[i];
        }
    }
    return null;
}
/**
 * Rate of Change (ROC period = 14) in percentage.
 */
export function computeROC(closes, period = 14) {
    const out = new Array(closes.length).fill(null);
    if (period <= 0 || closes.length <= period)
        return out;
    for (let i = period; i < closes.length; i++) {
        const prev = closes[i - period];
        out[i] = prev > 0 ? round2(((closes[i] - prev) / prev) * 100) : null;
    }
    return out;
}
/**
 * Anchored VWAP starting from anchorIdx (e.g., today's IST session open or key swing bar).
 */
export function computeAnchoredVWAP(candles, anchorIdx) {
    const out = new Array(candles.length).fill(null);
    if (candles.length === 0 || anchorIdx < 0 || anchorIdx >= candles.length)
        return out;
    let cumPV = 0;
    let cumVol = 0;
    for (let i = anchorIdx; i < candles.length; i++) {
        const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
        const vol = Math.max(1, candles[i].volume);
        cumPV += tp * vol;
        cumVol += vol;
        out[i] = cumVol > 0 ? round2(cumPV / cumVol) : round2(candles[i].close);
    }
    return out;
}
/**
 * Resample 1-minute candles cleanly into 3-minute candles (IST aligned).
 */
export function aggregateCandlesTo3m(oneMinCandles) {
    if (oneMinCandles.length < 3)
        return [];
    const buckets = new Map();
    const bucketMs = 3 * 60 * 1000;
    for (const c of oneMinCandles) {
        const key = Math.floor(c.timestamp / bucketMs) * bucketMs;
        const arr = buckets.get(key) ?? [];
        arr.push(c);
        buckets.set(key, arr);
    }
    const keys = Array.from(buckets.keys()).sort((a, b) => a - b);
    return keys.map((k) => {
        const g = buckets.get(k);
        const close = g[g.length - 1].close;
        return {
            timestamp: k,
            isoDate: new Date(k).toISOString(),
            open: g[0].open,
            high: Math.max(...g.map((x) => x.high)),
            low: Math.min(...g.map((x) => x.low)),
            close,
            adjClose: g[g.length - 1].adjClose ?? close,
            volume: g.reduce((acc, x) => acc + Math.max(0, x.volume), 0),
        };
    });
}
/**
 * Return today's IST session candles (YYYY-MM-DD in Asia/Kolkata).
 */
export function filterCurrentIstSessionCandles(intradayCandles) {
    if (intradayCandles.length === 0)
        return [];
    const istFmt = (ts) => new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const latestDay = istFmt(intradayCandles[intradayCandles.length - 1].timestamp);
    return intradayCandles.filter((c) => istFmt(c.timestamp) === latestDay);
}
/**
 * Fibonacci Retracements & Extensions from prior/session swing high & low.
 */
export function computeFibonacciLevels(candles, lookback = 30) {
    const slice = candles.slice(-Math.min(candles.length, lookback));
    if (slice.length < 3)
        return null;
    const swingHigh = Math.max(...slice.map((c) => c.high));
    const swingLow = Math.min(...slice.map((c) => c.low));
    const span = swingHigh - swingLow;
    if (!Number.isFinite(span) || span <= 0)
        return null;
    return {
        swingHigh: round2(swingHigh),
        swingLow: round2(swingLow),
        ret382: round2(swingHigh - span * 0.382),
        ret500: round2(swingHigh - span * 0.5),
        ret618: round2(swingHigh - span * 0.618),
        ret786: round2(swingHigh - span * 0.786),
        ext1272Bull: round2(swingHigh + span * 0.272),
        ext1618Bull: round2(swingHigh + span * 0.618),
        ext1272Bear: round2(Math.max(0.05, swingLow - span * 0.272)),
        ext1618Bear: round2(Math.max(0.05, swingLow - span * 0.618)),
    };
}
/**
 * Candle-Approximated Intraday Session Volume Profile (POC, VAH, VAL, HVN, LVN).
 * Explicitly labelled CANDLE_APPROXIMATED — never claims tick-level Volume Profile.
 */
export function computeCandleVolumeProfile(sessionCandles) {
    if (sessionCandles.length < 4) {
        return {
            sourceKind: 'UNAVAILABLE',
            poc: null,
            vah: null,
            val: null,
            hvnLevels: [],
            lvnLevels: [],
            note: 'Insufficient session intraday bars for candle-approximated volume profile.',
        };
    }
    const minPrice = Math.min(...sessionCandles.map((c) => c.low));
    const maxPrice = Math.max(...sessionCandles.map((c) => c.high));
    const span = maxPrice - minPrice;
    if (!Number.isFinite(span) || span <= 0) {
        return {
            sourceKind: 'UNAVAILABLE',
            poc: null,
            vah: null,
            val: null,
            hvnLevels: [],
            lvnLevels: [],
            note: 'Zero session price range; volume profile unavailable.',
        };
    }
    const numBins = 24;
    const binSize = span / numBins;
    const bins = new Array(numBins).fill(0);
    for (const c of sessionCandles) {
        const tp = (c.high + c.low + c.close) / 3;
        const idx = Math.min(numBins - 1, Math.max(0, Math.floor((tp - minPrice) / binSize)));
        bins[idx] += Math.max(0, c.volume);
    }
    const totalVol = bins.reduce((a, b) => a + b, 0);
    if (totalVol <= 0) {
        return {
            sourceKind: 'UNAVAILABLE',
            poc: null,
            vah: null,
            val: null,
            hvnLevels: [],
            lvnLevels: [],
            note: 'Zero reported session volume.',
        };
    }
    let pocIdx = 0;
    for (let i = 1; i < numBins; i++) {
        if (bins[i] > bins[pocIdx])
            pocIdx = i;
    }
    // Value Area = 70% around POC
    let lowIdx = pocIdx;
    let highIdx = pocIdx;
    let capturedVol = bins[pocIdx];
    const targetVol = totalVol * 0.7;
    while (capturedVol < targetVol && (lowIdx > 0 || highIdx < numBins - 1)) {
        const leftVol = lowIdx > 0 ? bins[lowIdx - 1] : -1;
        const rightVol = highIdx < numBins - 1 ? bins[highIdx + 1] : -1;
        if (rightVol >= leftVol && highIdx < numBins - 1) {
            highIdx++;
            capturedVol += bins[highIdx];
        }
        else if (lowIdx > 0) {
            lowIdx--;
            capturedVol += bins[lowIdx];
        }
        else {
            break;
        }
    }
    const binMid = (idx) => round2(minPrice + (idx + 0.5) * binSize);
    const avgBin = totalVol / numBins;
    const hvnLevels = [];
    const lvnLevels = [];
    for (let i = 0; i < numBins; i++) {
        if (bins[i] >= avgBin * 1.45)
            hvnLevels.push(binMid(i));
        else if (bins[i] > 0 && bins[i] <= avgBin * 0.45)
            lvnLevels.push(binMid(i));
    }
    return {
        sourceKind: 'CANDLE_APPROXIMATED',
        poc: binMid(pocIdx),
        vah: round2(minPrice + (highIdx + 1) * binSize),
        val: round2(minPrice + lowIdx * binSize),
        hvnLevels: hvnLevels.slice(0, 4),
        lvnLevels: lvnLevels.slice(0, 4),
        note: 'Approximated from OHLCV intraday bars (typical-price histogram); not tick-by-tick exchange trade tape.',
    };
}
/**
 * Order Book Imbalance from Angel One / broker depth:
 * Imbalance = (Bid Quantity - Ask Quantity) / (Bid Quantity + Ask Quantity)
 */
export function computeIntradayOrderFlow(depth) {
    const spreadPct = depth && depth.spreadBps !== null
        ? round2(depth.spreadBps / 100)
        : depth && depth.spreadInr !== null && depth.ltp > 0
            ? round2((depth.spreadInr / depth.ltp) * 100)
            : null;
    if (!depth || depth.bids.length === 0 || depth.asks.length === 0) {
        return {
            depthAvailable: false,
            bestBid: depth?.bids?.[0]?.price ?? null,
            bestAsk: depth?.asks?.[0]?.price ?? null,
            spreadPct,
            totalBidQty: null,
            totalAskQty: null,
            orderBookImbalance: null,
            tickCvdStatus: 'UNAVAILABLE_REQUIRES_SIGNED_TICK_STREAM',
            note: 'Live Level-2 market depth unavailable or requires Angel One login; signed tick CVD is not simulated.',
        };
    }
    const totalBidQty = depth.totalBuyQty > 0
        ? depth.totalBuyQty
        : depth.bids.reduce((a, b) => a + b.quantity, 0);
    const totalAskQty = depth.totalSellQty > 0
        ? depth.totalSellQty
        : depth.asks.reduce((a, b) => a + b.quantity, 0);
    const denom = totalBidQty + totalAskQty;
    const imbalance = denom > 0 ? round2((totalBidQty - totalAskQty) / denom) : null;
    return {
        depthAvailable: true,
        bestBid: depth.bids[0]?.price ?? null,
        bestAsk: depth.asks[0]?.price ?? null,
        spreadPct,
        totalBidQty,
        totalAskQty,
        orderBookImbalance: imbalance,
        tickCvdStatus: 'UNAVAILABLE_REQUIRES_SIGNED_TICK_STREAM',
        note: 'Order-book imbalance is a live snapshot only; displayed limit orders can cancel and signed executed CVD requires tick trade stream.',
    };
}
/**
 * Compute full Intraday Technical Indicator Profile (§4 & §5).
 * Explicitly enforces: RSI > 70 is NOT treated as an automatic SELL; RSI < 30 is NOT an automatic BUY.
 */
export function computeIntradayTechnicalProfile(params) {
    const { dailyCandles, intradayCandles, livePrice, dayHigh, dayLow } = params;
    const missingIndicators = [];
    // Primary working bar stream: prefer 15m/5m intraday if >= 25 bars else daily
    const execBars = intradayCandles.length >= 25 ? intradayCandles : dailyCandles;
    const execCloses = execBars.map((c) => c.close);
    const dailyCloses = dailyCandles.map((c) => c.close);
    const ema5 = lastValid(computeEMA(execCloses, 5));
    const ema9 = lastValid(computeEMA(execCloses, 9));
    const ema13 = lastValid(computeEMA(execCloses, 13));
    const ema20 = lastValid(computeEMA(execCloses, 20));
    const ema50 = lastValid(computeEMA(execCloses.length >= 50 ? execCloses : dailyCloses, 50));
    const ema200 = lastValid(computeEMA(dailyCloses, 200));
    const sma20 = lastValid(computeSMA(dailyCloses, 20));
    const sma50 = lastValid(computeSMA(dailyCloses, 50));
    const sma200 = lastValid(computeSMA(dailyCloses, 200));
    if (ema200 === null)
        missingIndicators.push('EMA 200 (insufficient 200-bar history)');
    if (sma200 === null)
        missingIndicators.push('SMA 200 (insufficient 200-bar history)');
    const rsi14 = lastValid(computeRSI(execCloses, 14));
    const macdObj = computeMACD(execCloses, 12, 26, 9);
    const macdLine = lastValid(macdObj.macdLine);
    const signalLine = lastValid(macdObj.signalLine);
    const hist = lastValid(macdObj.histogram);
    const prevHist = macdObj.histogram.length >= 2 ? macdObj.histogram[macdObj.histogram.length - 2] : null;
    const macdDir = macdLine !== null && signalLine !== null && hist !== null
        ? macdLine > signalLine && hist >= (prevHist ?? hist)
            ? 'BULLISH'
            : macdLine < signalLine && hist <= (prevHist ?? hist)
                ? 'BEARISH'
                : 'NEUTRAL'
        : 'NEUTRAL';
    // Session VWAP & Anchored VWAP (anchored to today's IST open)
    const sessionBars = filterCurrentIstSessionCandles(intradayCandles);
    const vwapSeries = sessionBars.length >= 2
        ? computeAnchoredVWAP(sessionBars, 0)
        : computeRollingVWAP(execBars.slice(-20));
    const sessionVwap = lastValid(vwapSeries);
    const anchorSource = intradayCandles.length >= 10 ? intradayCandles : dailyCandles;
    const anchorIdx = Math.max(0, anchorSource.length - Math.min(anchorSource.length, sessionBars.length || 20));
    const anchoredVwap = lastValid(computeAnchoredVWAP(anchorSource, anchorIdx));
    const adxObj = computeADX(execBars, 14);
    const adx14 = lastValid(adxObj.adx);
    const plusDI = lastValid(adxObj.plusDI);
    const minusDI = lastValid(adxObj.minusDI);
    const atr14 = lastValid(computeATR(dailyCandles.length >= 16 ? dailyCandles : execBars, 14));
    const atrPct = atr14 !== null && livePrice > 0 ? round2((atr14 / livePrice) * 100) : null;
    const stObj = computeSupertrend(execBars, 10, 3);
    const stVal = lastValid(stObj.values);
    const stDir = stObj.directions[stObj.directions.length - 1] ?? null;
    const bbObj = computeBollinger(execCloses, 20, 2);
    const bbUpper = lastValid(bbObj.upper);
    const bbMid = lastValid(bbObj.middle);
    const bbLower = lastValid(bbObj.lower);
    const bbBwSeries = bbObj.middle.map((m, idx) => {
        const u = bbObj.upper[idx];
        const l = bbObj.lower[idx];
        return m !== null && u !== null && l !== null && m > 0 ? round2(((u - l) / m) * 100) : null;
    });
    const bbBw = lastValid(bbBwSeries);
    const validBws = bbBwSeries.filter((v) => v !== null).slice(-40);
    const bbSqueeze = bbBw !== null && validBws.length >= 10
        ? bbBw <= Math.min(...validBws) * 1.15 || bbBw <= 3.5
        : false;
    const stochObj = computeStochasticRSI(execCloses, 14, 14, 3, 3);
    const stochK = lastValid(stochObj.kLine);
    const stochD = lastValid(stochObj.dLine);
    const mfi14 = lastValid(computeMFI(execBars, 14));
    const obvSeries = computeOBV(execBars);
    const obvLatest = obvSeries.length > 0 ? obvSeries[obvSeries.length - 1] : null;
    const obvPast = obvSeries.length >= 6 ? obvSeries[obvSeries.length - 6] : obvLatest;
    const obvDirection = obvLatest !== null && obvPast !== null
        ? obvLatest > obvPast
            ? 'RISING'
            : obvLatest < obvPast
                ? 'FALLING'
                : 'FLAT'
        : 'FLAT';
    const cmf20 = lastValid(computeCMF(execBars, 20));
    const roc14 = lastValid(computeROC(execCloses, 14));
    const cci20 = lastValid(computeCCI(execBars, 20));
    const vols = execBars.map((c) => c.volume);
    const volumeMa10 = lastValid(computeSMA(vols, 10));
    const volumeMa20 = lastValid(computeSMA(vols, 20));
    const cumRvolRes = computeIntradayCumulativeRvol(intradayCandles);
    const dailyVols = dailyCandles.map((c) => c.volume);
    const dailyVolMa20 = lastValid(computeSMA(dailyVols, 20));
    const latestDailyVol = dailyVols.length > 0 ? dailyVols[dailyVols.length - 1] : 0;
    const dailyRvol = dailyVolMa20 !== null && dailyVolMa20 > 0 ? round2(latestDailyVol / dailyVolMa20) : null;
    const rvolCalc = cumRvolRes.intradayCumRvol !== null
        ? { rvol: cumRvolRes.intradayCumRvol, method: 'INTRADAY_TIME_NORMALIZED' }
        : dailyRvol !== null
            ? { rvol: dailyRvol, method: 'DAILY_BAR_RATIO' }
            : { rvol: null, method: 'UNAVAILABLE' };
    const clpPct = computeCLP(livePrice, dayHigh, dayLow);
    const basePivots = dailyCandles.length >= 2 ? computeStandardAndCprPivots(dailyCandles) : null;
    let pivots = null;
    if (basePivots) {
        const sp = basePivots.standardPivots;
        const cpr = basePivots.cpr;
        const prevCandle = dailyCandles.length >= 3 ? dailyCandles[dailyCandles.length - 3] : null;
        let cprTrend = 'NEUTRAL';
        if (prevCandle) {
            const prevP = (prevCandle.high + prevCandle.low + prevCandle.close) / 3;
            const prevBc = (prevCandle.high + prevCandle.low) / 2;
            const prevTc = 2 * prevP - prevBc;
            const currTop = Math.max(cpr.bc, cpr.tc);
            const currBot = Math.min(cpr.bc, cpr.tc);
            const prevTop = Math.max(prevBc, prevTc);
            const prevBot = Math.min(prevBc, prevTc);
            if (currBot > prevTop)
                cprTrend = 'ASCENDING';
            else if (currTop < prevBot)
                cprTrend = 'DESCENDING';
            else if (currTop <= prevTop && currBot >= prevBot)
                cprTrend = 'INSIDE';
            else
                cprTrend = 'OVERLAPPING';
        }
        const isVirginCpr = cpr.bc <= cpr.tc
            ? dayLow > Math.max(cpr.bc, cpr.tc) || dayHigh < Math.min(cpr.bc, cpr.tc)
            : false;
        pivots = {
            pivot: cpr.pivot,
            bc: cpr.bc,
            tc: cpr.tc,
            r1: sp.r1,
            r2: sp.r2,
            r3: sp.r3,
            s1: sp.s1,
            s2: sp.s2,
            s3: sp.s3,
            cprWidthPct: cpr.widthPct,
            isNarrowCpr: cpr.narrow,
            isWideCpr: cpr.widthPct >= 0.75,
            isVirginCpr,
            cprTrend,
        };
    }
    const fibonacci = computeFibonacciLevels(dailyCandles, 30);
    const rsVsNiftyPct = params.stockDayChangePct !== undefined &&
        params.stockDayChangePct !== null &&
        params.benchmarkDayChangePct !== undefined &&
        params.benchmarkDayChangePct !== null
        ? round2(params.stockDayChangePct - params.benchmarkDayChangePct)
        : null;
    const rsVsSectorPct = params.stockDayChangePct !== undefined &&
        params.stockDayChangePct !== null &&
        params.sectorDayChangePct !== undefined &&
        params.sectorDayChangePct !== null
        ? round2(params.stockDayChangePct - params.sectorDayChangePct)
        : null;
    // Higher Highs/Lows check over last 4 bars
    const tail = execBars.slice(-4);
    const hhHl = tail.length >= 3 &&
        tail[tail.length - 1].high > tail[tail.length - 2].high &&
        tail[tail.length - 1].low >= tail[tail.length - 2].low;
    const lhLl = tail.length >= 3 &&
        tail[tail.length - 1].high < tail[tail.length - 2].high &&
        tail[tail.length - 1].low < tail[tail.length - 2].low;
    const bullishChecks = [
        {
            label: 'Price > VWAP',
            passed: sessionVwap !== null && livePrice > sessionVwap,
            detail: sessionVwap !== null ? `LTP ₹${livePrice} vs VWAP ₹${sessionVwap}` : 'VWAP unavailable',
        },
        {
            label: 'EMA 9 > EMA 20',
            passed: ema9 !== null && ema20 !== null && ema9 > ema20,
            detail: `EMA9 ${ema9 ?? 'N/A'} vs EMA20 ${ema20 ?? 'N/A'}`,
        },
        {
            label: 'EMA 20 > EMA 50',
            passed: ema20 !== null && ema50 !== null && ema20 > ema50,
            detail: `EMA20 ${ema20 ?? 'N/A'} vs EMA50 ${ema50 ?? 'N/A'}`,
        },
        {
            label: 'RSI Bullish Zone (55–70+)',
            passed: rsi14 !== null && rsi14 >= 55 && rsi14 <= 80,
            detail: `RSI ${rsi14 ?? 'N/A'} (overbought >70 not auto-short)`,
        },
        {
            label: 'MACD Bullish Momentum',
            passed: macdDir === 'BULLISH',
            detail: `MACD ${macdLine ?? 'N/A'} / Signal ${signalLine ?? 'N/A'}`,
        },
        {
            label: 'ADX > 20 & +DI > -DI',
            passed: adx14 !== null && adx14 >= 20 && plusDI !== null && minusDI !== null && plusDI > minusDI,
            detail: `ADX ${adx14 ?? 'N/A'} (+DI ${plusDI ?? 'N/A'} / -DI ${minusDI ?? 'N/A'})`,
        },
        {
            label: 'Supertrend BUY',
            passed: stDir === 'BULLISH',
            detail: `Supertrend ${stDir ?? 'N/A'} (${stVal ?? 'N/A'})`,
        },
        {
            label: 'OBV Rising & CMF > 0',
            passed: obvDirection === 'RISING' && cmf20 !== null && cmf20 > 0,
            detail: `OBV ${obvDirection} · CMF ${cmf20 ?? 'N/A'}`,
        },
        {
            label: 'HH/HL Structure & RVOL >= 1.5x',
            passed: hhHl && rvolCalc.rvol !== null && rvolCalc.rvol >= 1.5,
            detail: `HH/HL=${hhHl ? 'Yes' : 'No'} · RVOL=${rvolCalc.rvol ?? 'N/A'}x`,
        },
        {
            label: 'Outperforming Sector/Nifty',
            passed: (rsVsNiftyPct ?? 0) > 0 || (rsVsSectorPct ?? 0) > 0,
            detail: `vs Nifty ${rsVsNiftyPct ?? 'N/A'}% · vs Sector ${rsVsSectorPct ?? 'N/A'}%`,
        },
    ];
    const bearishChecks = [
        {
            label: 'Price < VWAP',
            passed: sessionVwap !== null && livePrice < sessionVwap,
            detail: sessionVwap !== null ? `LTP ₹${livePrice} vs VWAP ₹${sessionVwap}` : 'VWAP unavailable',
        },
        {
            label: 'EMA 9 < EMA 20',
            passed: ema9 !== null && ema20 !== null && ema9 < ema20,
            detail: `EMA9 ${ema9 ?? 'N/A'} vs EMA20 ${ema20 ?? 'N/A'}`,
        },
        {
            label: 'EMA 20 < EMA 50',
            passed: ema20 !== null && ema50 !== null && ema20 < ema50,
            detail: `EMA20 ${ema20 ?? 'N/A'} vs EMA50 ${ema50 ?? 'N/A'}`,
        },
        {
            label: 'RSI Bearish Zone (20–45)',
            passed: rsi14 !== null && rsi14 >= 20 && rsi14 <= 45,
            detail: `RSI ${rsi14 ?? 'N/A'} (oversold <30 not auto-long)`,
        },
        {
            label: 'MACD Bearish Momentum',
            passed: macdDir === 'BEARISH',
            detail: `MACD ${macdLine ?? 'N/A'} / Signal ${signalLine ?? 'N/A'}`,
        },
        {
            label: 'ADX > 20 & -DI > +DI',
            passed: adx14 !== null && adx14 >= 20 && plusDI !== null && minusDI !== null && minusDI > plusDI,
            detail: `ADX ${adx14 ?? 'N/A'} (-DI ${minusDI ?? 'N/A'} / +DI ${plusDI ?? 'N/A'})`,
        },
        {
            label: 'Supertrend SELL',
            passed: stDir === 'BEARISH',
            detail: `Supertrend ${stDir ?? 'N/A'} (${stVal ?? 'N/A'})`,
        },
        {
            label: 'OBV Falling & CMF < 0',
            passed: obvDirection === 'FALLING' && cmf20 !== null && cmf20 < 0,
            detail: `OBV ${obvDirection} · CMF ${cmf20 ?? 'N/A'}`,
        },
        {
            label: 'LH/LL Structure & RVOL >= 1.5x',
            passed: lhLl && rvolCalc.rvol !== null && rvolCalc.rvol >= 1.5,
            detail: `LH/LL=${lhLl ? 'Yes' : 'No'} · RVOL=${rvolCalc.rvol ?? 'N/A'}x`,
        },
        {
            label: 'Underperforming Sector/Nifty',
            passed: (rsVsNiftyPct ?? 0) < 0 || (rsVsSectorPct ?? 0) < 0,
            detail: `vs Nifty ${rsVsNiftyPct ?? 'N/A'}% · vs Sector ${rsVsSectorPct ?? 'N/A'}%`,
        },
    ];
    return {
        latestPrice: round2(livePrice),
        ema: { ema5, ema9, ema13, ema20, ema50, ema200 },
        sma: { sma20, sma50, sma200 },
        rsi14,
        macd: {
            macdLine,
            signalLine,
            histogram: hist,
            prevHistogram: prevHist,
            direction: macdDir,
        },
        sessionVwap,
        anchoredVwap,
        anchoredFromLabel: sessionBars.length > 0 ? 'IST Session Open' : '20-Bar Rolling',
        adx14,
        plusDI,
        minusDI,
        atr14,
        atrPct,
        supertrend: { value: stVal, direction: stDir },
        bollinger: { upper: bbUpper, middle: bbMid, lower: bbLower, bandwidthPct: bbBw, squeeze: bbSqueeze },
        stochRsi: { k: stochK, d: stochD },
        mfi14,
        obv: obvLatest,
        obvDirection,
        cmf20,
        roc14,
        cci20,
        volumeMa10,
        volumeMa20,
        rvol: rvolCalc.rvol,
        rvolMethod: rvolCalc.method,
        clpPct,
        pivots,
        fibonacci,
        rsVsNiftyPct,
        rsVsSectorPct,
        bullishChecks,
        bearishChecks,
        missingIndicators,
    };
}
/**
 * 7-Timeframe Matrix Builder (§6):
 * 1D (Major trend), 1H (Directional bias), 30m (Market structure), 15m (Opening range & setup),
 * 5m (Entry confirmation), 3m (Execution refinement), 1m (Scalping/monitoring).
 */
export function buildIntradayMultiTimeframe(map) {
    const specs = [
        { tf: '1d', role: 'Major trend & daily key levels' },
        { tf: '1h', role: 'Broader intraday directional bias' },
        { tf: '30m', role: 'Swing structure & levels' },
        { tf: '15m', role: 'Opening range & primary setup' },
        { tf: '5m', role: 'Entry confirmation trigger' },
        { tf: '3m', role: 'Execution refinement' },
        { tf: '1m', role: 'Micro-scalping & live monitoring' },
    ];
    return specs.map(({ tf, role }) => {
        const candles = map[tf] ?? [];
        if (candles.length < 10) {
            return {
                timeframe: tf,
                role,
                candleStatus: 'UNAVAILABLE',
                trend: 'UNAVAILABLE',
                candleCount: candles.length,
                latestClose: candles.length > 0 ? round2(candles[candles.length - 1].close) : null,
                ema9: null,
                ema20: null,
                rsi14: null,
                vwap: null,
                summary: candles.length === 0 ? 'Feed unavailable for timeframe' : `Warm-up insufficient (${candles.length} bars)`,
            };
        }
        const lastBar = candles[candles.length - 1];
        const completeness = assessCandleCompleteness(candles, tf);
        const closes = candles.map((c) => c.close);
        const ema9 = lastValid(computeEMA(closes, 9));
        const ema20 = lastValid(computeEMA(closes, 20));
        const rsi14 = lastValid(computeRSI(closes, 14));
        const vwap = lastValid(computeRollingVWAP(candles.slice(-20)));
        const latestClose = round2(lastBar.close);
        let trend = 'SIDEWAYS';
        if (ema9 !== null && ema20 !== null) {
            if (latestClose > ema9 && ema9 > ema20 && (vwap === null || latestClose >= vwap)) {
                trend = 'BULLISH';
            }
            else if (latestClose < ema9 && ema9 < ema20 && (vwap === null || latestClose <= vwap)) {
                trend = 'BEARISH';
            }
        }
        return {
            timeframe: tf,
            role,
            candleStatus: completeness.completed ? 'COMPLETED' : 'LIVE_INCOMPLETE',
            trend,
            candleCount: candles.length,
            latestClose,
            ema9,
            ema20,
            rsi14,
            vwap,
            summary: `${trend} · Close ₹${latestClose} · EMA9 ${ema9 ?? '—'} / EMA20 ${ema20 ?? '—'} · RSI ${rsi14 ?? '—'}`,
        };
    });
}
/**
 * Market Regime Classifier (§7) using Index Direction, ADX, ATR%, VWAP slope, MA slope & Market Breadth.
 */
export function classifyIntradayMarketRegime(params) {
    const { niftyCandles, niftyChangePct, indiaVix, advanceDeclineRatio, highImpactEventActive } = params;
    const closes = niftyCandles.map((c) => c.close);
    const ema20Arr = computeEMA(closes, 20);
    const ema50Arr = computeEMA(closes, 50);
    const adxObj = computeADX(niftyCandles, 14);
    const atrArr = computeATR(niftyCandles, 14);
    const ema20 = lastValid(ema20Arr);
    const prevEma20 = ema20Arr.length >= 4 ? ema20Arr[ema20Arr.length - 4] : null;
    const ema50 = lastValid(ema50Arr);
    const adx = lastValid(adxObj.adx);
    const plusDI = lastValid(adxObj.plusDI);
    const minusDI = lastValid(adxObj.minusDI);
    const atr = lastValid(atrArr);
    const latestClose = closes[closes.length - 1] ?? 0;
    const atrPct = atr !== null && latestClose > 0 ? (atr / latestClose) * 100 : null;
    const emaSlopeUp = ema20 !== null && prevEma20 !== null && ema20 > prevEma20;
    const emaSlopeDown = ema20 !== null && prevEma20 !== null && ema20 < prevEma20;
    let regime = 'RANGE_BOUND';
    let label = 'Range-Bound Market';
    let reason = `Nifty ADX ${adx ?? 'N/A'} indicates non-trending rotation; prioritizing mean-reversion, CPR & ORB over trend-chasing.`;
    if (highImpactEventActive) {
        regime = 'EVENT_DRIVEN';
        label = 'Event-Driven Market';
        reason = 'Major policy/macro event catalyst active; strict risk sizing and reversal/structure confirmation required.';
    }
    else if ((indiaVix !== null && indiaVix >= 21) || (atrPct !== null && atrPct >= 2.2)) {
        regime = 'HIGH_VOLATILITY';
        label = 'High-Volatility Market';
        reason = `Elevated India VIX (${indiaVix ?? 'N/A'}) or index ATR (${atrPct !== null ? atrPct.toFixed(2) + '%' : 'N/A'}); favouring volatility breakout, VWAP pullback, and wide-stop setups.`;
    }
    else if ((niftyChangePct ?? 0) >= 0.65 &&
        adx !== null &&
        adx >= 24 &&
        (plusDI ?? 0) > (minusDI ?? 0) &&
        emaSlopeUp &&
        (ema50 === null || latestClose > ema50) &&
        (advanceDeclineRatio === null || advanceDeclineRatio >= 1.25)) {
        regime = 'STRONG_BULLISH_TREND';
        label = 'Strong Bullish Trend';
        reason = `Nifty +${(niftyChangePct ?? 0).toFixed(2)}%, ADX ${adx}, +DI>${'-DI'}, rising EMA20, A/D ${advanceDeclineRatio ?? 'N/A'}. Trend strategies active.`;
    }
    else if ((niftyChangePct ?? 0) <= -0.65 &&
        adx !== null &&
        adx >= 24 &&
        (minusDI ?? 0) > (plusDI ?? 0) &&
        emaSlopeDown &&
        (ema50 === null || latestClose < ema50) &&
        (advanceDeclineRatio === null || advanceDeclineRatio <= 0.85)) {
        regime = 'STRONG_BEARISH_TREND';
        label = 'Strong Bearish Trend';
        reason = `Nifty ${(niftyChangePct ?? 0).toFixed(2)}%, ADX ${adx}, -DI>+DI, falling EMA20, A/D ${advanceDeclineRatio ?? 'N/A'}. Bearish momentum & breakdown strategies active.`;
    }
    else if ((niftyChangePct ?? 0) > 0.25 && emaSlopeUp && (adx === null || adx >= 18)) {
        regime = 'MODERATE_BULLISH_TREND';
        label = 'Moderate Bullish Trend';
        reason = `Positive Nifty drift (+${(niftyChangePct ?? 0).toFixed(2)}%) with upward EMA20 slope.`;
    }
    else if ((niftyChangePct ?? 0) < -0.25 && emaSlopeDown && (adx === null || adx >= 18)) {
        regime = 'MODERATE_BEARISH_TREND';
        label = 'Moderate Bearish Trend';
        reason = `Negative Nifty drift (${(niftyChangePct ?? 0).toFixed(2)}%) with downward EMA20 slope.`;
    }
    else if (indiaVix !== null && indiaVix <= 12 && (atrPct === null || atrPct <= 0.75)) {
        regime = 'LOW_VOLATILITY';
        label = 'Low-Volatility Market';
        reason = `Compressed India VIX (${indiaVix}); narrow CPR & Bollinger squeeze breakouts preferred.`;
    }
    const allStrategies = [
        'ORB',
        'VWAP_PULLBACK',
        'EMA_PULLBACK',
        'SR_BREAKOUT',
        'GAP_STRATEGY',
        'CPR_PIVOT',
        'BOLLINGER_STRATEGY',
        'MOMENTUM',
        'REVERSAL',
        'LIQUIDITY_STRUCTURE',
    ];
    let enabledStrategies = allStrategies;
    if (regime === 'RANGE_BOUND') {
        // Do NOT apply pure trend-chasing strategies indiscriminately during sideways markets (§7)
        enabledStrategies = ['CPR_PIVOT', 'BOLLINGER_STRATEGY', 'REVERSAL', 'LIQUIDITY_STRUCTURE', 'SR_BREAKOUT', 'VWAP_PULLBACK'];
    }
    else if (regime === 'LOW_VOLATILITY') {
        enabledStrategies = ['BOLLINGER_STRATEGY', 'CPR_PIVOT', 'ORB', 'SR_BREAKOUT', 'GAP_STRATEGY'];
    }
    else if (regime === 'HIGH_VOLATILITY' || regime === 'EVENT_DRIVEN') {
        enabledStrategies = ['VWAP_PULLBACK', 'ORB', 'GAP_STRATEGY', 'REVERSAL', 'LIQUIDITY_STRUCTURE', 'SR_BREAKOUT'];
    }
    const disabledStrategies = allStrategies.filter((s) => !enabledStrategies.includes(s));
    return {
        regime,
        label,
        reason,
        enabledStrategies,
        disabledStrategies,
    };
}
