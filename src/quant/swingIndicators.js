import { assessCandleCompleteness, computeCMF, computeMFI, computeStochasticRSI, } from './btstIndicators.js';
import { applyAdjustedCloseRatio, computeADX, computeATR, computeBollinger, computeDonchian, computeEMA, computeIchimoku, computeKeltner, computeMACD, computeOBV, computeRSI, computeSMA, computeSupertrend, round2, } from './indicators.js';
import { computeAnchoredVWAP, computeCandleVolumeProfile, computeROC, } from './intradayIndicators.js';
function lastValid(arr) {
    for (let i = arr.length - 1; i >= 0; i--) {
        if (arr[i] !== null && Number.isFinite(arr[i])) {
            return arr[i];
        }
    }
    return null;
}
function getIstParts(tsMs) {
    const d = new Date(tsMs);
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Kolkata',
        weekday: 'short',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).formatToParts(d);
    const get = (t) => parts.find((p) => p.type === t)?.value ?? '';
    const yyyy = get('year');
    const mm = get('month');
    const dd = get('day');
    const hh = Number(get('hour'));
    const min = Number(get('minute'));
    return {
        isoDate: `${yyyy}-${mm}-${dd}`,
        yearMonth: `${yyyy}-${mm}`,
        minsIst: hh * 60 + min,
        weekday: get('weekday'),
    };
}
/**
 * Aggregate daily OHLCV into completed/current Monthly candles aligned to IST YYYY-MM.
 */
export function aggregateCandlesToMonthly(dailyCandles) {
    if (dailyCandles.length === 0)
        return [];
    const adj = applyAdjustedCloseRatio(dailyCandles);
    const buckets = new Map();
    for (const c of adj) {
        const { yearMonth } = getIstParts(c.timestamp);
        const arr = buckets.get(yearMonth) ?? [];
        arr.push(c);
        buckets.set(yearMonth, arr);
    }
    const keys = Array.from(buckets.keys()).sort();
    return keys.map((ym) => {
        const g = buckets.get(ym);
        return {
            timestamp: g[g.length - 1].timestamp,
            isoDate: `${ym}-01`,
            open: g[0].open,
            high: round2(Math.max(...g.map((x) => x.high))),
            low: round2(Math.min(...g.map((x) => x.low))),
            close: g[g.length - 1].close,
            adjClose: g[g.length - 1].adjClose,
            volume: g.reduce((s, x) => s + Math.max(0, x.volume), 0),
        };
    });
}
/**
 * Aggregate 1-hour candles into strict NSE/BSE exchange-session-aligned 4-hour blocks:
 *   - Block AM: 09:15–13:14 IST
 *   - Block PM: 13:15–15:30 IST
 * Excludes bars outside 09:00–15:45 IST so extended/off-market artifacts never distort 4h structure (§5).
 */
export function aggregateCandlesToSession4h(hourlyCandles) {
    if (hourlyCandles.length === 0)
        return [];
    const buckets = new Map();
    for (const c of hourlyCandles) {
        const { isoDate, minsIst } = getIstParts(c.timestamp);
        if (minsIst < 9 * 60 || minsIst > 15 * 60 + 45)
            continue;
        const slot = minsIst < 13 * 60 + 15 ? '09:15' : '13:15';
        const key = `${isoDate}_${slot}`;
        const arr = buckets.get(key) ?? [];
        arr.push(c);
        buckets.set(key, arr);
    }
    const keys = Array.from(buckets.keys()).sort();
    return keys.map((key) => {
        const g = buckets.get(key);
        return {
            timestamp: g[0].timestamp,
            isoDate: key.replace('_', ' '),
            open: g[0].open,
            high: round2(Math.max(...g.map((x) => x.high))),
            low: round2(Math.min(...g.map((x) => x.low))),
            close: g[g.length - 1].close,
            adjClose: g[g.length - 1].adjClose ?? g[g.length - 1].close,
            volume: g.reduce((s, x) => s + Math.max(0, x.volume), 0),
        };
    });
}
export function computeHistoricalVolatilityPct(closes, period = 20) {
    if (closes.length <= period)
        return null;
    const slice = closes.slice(-(period + 1));
    const logReturns = [];
    for (let i = 1; i < slice.length; i++) {
        if (slice[i] > 0 && slice[i - 1] > 0) {
            logReturns.push(Math.log(slice[i] / slice[i - 1]));
        }
    }
    if (logReturns.length < 10)
        return null;
    const mean = logReturns.reduce((s, v) => s + v, 0) / logReturns.length;
    const variance = logReturns.reduce((s, v) => s + (v - mean) * (v - mean), 0) /
        Math.max(1, logReturns.length - 1);
    return round2(Math.sqrt(variance) * Math.sqrt(252) * 100);
}
export function computeHorizonReturnPct(candles, tradingBars) {
    if (candles.length <= tradingBars)
        return null;
    const end = candles[candles.length - 1].close;
    const start = candles[candles.length - 1 - tradingBars].close;
    if (!Number.isFinite(end) || !Number.isFinite(start) || start <= 0)
        return null;
    return round2(((end - start) / start) * 100);
}
export function computePeriodStandardPivots(candles) {
    if (candles.length === 0) {
        return { p: 0, r1: 0, r2: 0, s1: 0, s2: 0 };
    }
    // Use completed prior bar when >= 2 bars exist
    const ref = candles.length >= 2 ? candles[candles.length - 2] : candles[candles.length - 1];
    const p = round2((ref.high + ref.low + ref.close) / 3);
    const r1 = round2(2 * p - ref.low);
    const s1 = round2(2 * p - ref.high);
    const r2 = round2(p + (ref.high - ref.low));
    const s2 = round2(p - (ref.high - ref.low));
    return { p, r1, r2, s1, s2 };
}
function aggregateWeeklyFromDaily(dailyCandles) {
    if (dailyCandles.length === 0)
        return [];
    const adj = applyAdjustedCloseRatio(dailyCandles);
    const buckets = new Map();
    for (const c of adj) {
        const d = new Date(c.timestamp + 19_800_000); // IST shift
        // Find Monday of week
        const day = d.getUTCDay();
        const diffToMon = (day === 0 ? -6 : 1 - day);
        const mon = new Date(d.getTime() + diffToMon * 86_400_000);
        const wkKey = mon.toISOString().slice(0, 10);
        const arr = buckets.get(wkKey) ?? [];
        arr.push(c);
        buckets.set(wkKey, arr);
    }
    return Array.from(buckets.keys())
        .sort()
        .map((wk) => {
        const g = buckets.get(wk);
        return {
            timestamp: g[g.length - 1].timestamp,
            isoDate: wk,
            open: g[0].open,
            high: round2(Math.max(...g.map((x) => x.high))),
            low: round2(Math.min(...g.map((x) => x.low))),
            close: g[g.length - 1].close,
            adjClose: g[g.length - 1].adjClose,
            volume: g.reduce((s, x) => s + Math.max(0, x.volume), 0),
        };
    });
}
export function detectHigherHighHigherLow(candles) {
    if (candles.length < 30)
        return false;
    const recent = candles.slice(-45);
    const highs = [];
    const lows = [];
    for (let i = 2; i < recent.length - 2; i++) {
        const c = recent[i];
        if (c.high >= recent[i - 1].high &&
            c.high >= recent[i - 2].high &&
            c.high >= recent[i + 1].high &&
            c.high >= recent[i + 2].high) {
            highs.push(c.high);
        }
        if (c.low <= recent[i - 1].low &&
            c.low <= recent[i - 2].low &&
            c.low <= recent[i + 1].low &&
            c.low <= recent[i + 2].low) {
            lows.push(c.low);
        }
    }
    if (highs.length >= 2 && lows.length >= 2) {
        const hh = highs[highs.length - 1] > highs[highs.length - 2];
        const hl = lows[lows.length - 1] > lows[lows.length - 2];
        return hh && hl;
    }
    // Fallback structural check across 2 halves of 30 bars
    const firstHalf = recent.slice(0, Math.floor(recent.length / 2));
    const secondHalf = recent.slice(Math.floor(recent.length / 2));
    const h1 = Math.max(...firstHalf.map((c) => c.high));
    const h2 = Math.max(...secondHalf.map((c) => c.high));
    const l1 = Math.min(...firstHalf.map((c) => c.low));
    const l2 = Math.min(...secondHalf.map((c) => c.low));
    return h2 > h1 && l2 > l1;
}
export function buildSwingTechnicalProfile(params) {
    const daily = applyAdjustedCloseRatio(params.dailyCandles);
    const weekly = params.weeklyCandles && params.weeklyCandles.length >= 10
        ? applyAdjustedCloseRatio(params.weeklyCandles)
        : aggregateWeeklyFromDaily(daily);
    const monthly = params.monthlyCandles && params.monthlyCandles.length >= 4
        ? applyAdjustedCloseRatio(params.monthlyCandles)
        : aggregateCandlesToMonthly(daily);
    const closes = daily.map((c) => c.close);
    const lastIdx = daily.length - 1;
    const cmp = params.currentPrice > 0 ? round2(params.currentPrice) : round2(daily[lastIdx]?.close ?? 0);
    const warmupWarnings = [];
    if (daily.length < 200) {
        warmupWarnings.push(`Only ${daily.length} daily bars available; EMA/SMA 200 requires 200 bars.`);
    }
    if (daily.length < 55) {
        warmupWarnings.push(`Only ${daily.length} daily bars available; Donchian 55 / Ichimoku 52 incomplete.`);
    }
    const ema5 = lastValid(computeEMA(closes, 5));
    const ema9 = lastValid(computeEMA(closes, 9));
    const ema13 = lastValid(computeEMA(closes, 13));
    const ema20 = lastValid(computeEMA(closes, 20));
    const ema50 = lastValid(computeEMA(closes, 50));
    const ema100 = lastValid(computeEMA(closes, 100));
    const ema200 = lastValid(computeEMA(closes, 200));
    const sma20 = lastValid(computeSMA(closes, 20));
    const sma50 = lastValid(computeSMA(closes, 50));
    const sma100 = lastValid(computeSMA(closes, 100));
    const sma200 = lastValid(computeSMA(closes, 200));
    const rsi14 = lastValid(computeRSI(closes, 14));
    const macd = computeMACD(closes, 12, 26, 9);
    const macdLine = lastValid(macd.macdLine);
    const signalLine = lastValid(macd.signalLine);
    const histogram = lastValid(macd.histogram);
    const prevHistogram = macd.histogram.length >= 2 ? macd.histogram[macd.histogram.length - 2] : null;
    const bullishCrossover = macdLine !== null && signalLine !== null && macdLine > signalLine;
    const improvingHistogram = histogram !== null && prevHistogram !== null && histogram > prevHistogram;
    const adxRes = computeADX(daily, 14);
    const adx14 = lastValid(adxRes.adx);
    const plusDI = lastValid(adxRes.plusDI);
    const minusDI = lastValid(adxRes.minusDI);
    const atrSeries = computeATR(daily, 14);
    const atr14 = lastValid(atrSeries);
    const atrPct = atr14 !== null && cmp > 0 ? round2((atr14 / cmp) * 100) : null;
    const st = computeSupertrend(daily, 10, 3);
    const stVal = lastValid(st.values);
    const stDir = st.directions[lastIdx] ?? null;
    const bb = computeBollinger(closes, 20, 2);
    const bbUpper = lastValid(bb.upper);
    const bbMiddle = lastValid(bb.middle);
    const bbLower = lastValid(bb.lower);
    const bandwidthPct = bbUpper !== null && bbLower !== null && bbMiddle !== null && bbMiddle > 0
        ? round2(((bbUpper - bbLower) / bbMiddle) * 100)
        : null;
    const kelt = computeKeltner(daily, 20, 1.5);
    const kUpper = lastValid(kelt.upper);
    const kMiddle = lastValid(kelt.middle);
    const kLower = lastValid(kelt.lower);
    const squeezeOn = bbUpper !== null &&
        bbLower !== null &&
        kUpper !== null &&
        kLower !== null &&
        bbUpper < kUpper &&
        bbLower > kLower;
    const ich = computeIchimoku(daily, 9, 26, 52);
    const tenkan = lastValid(ich.tenkan);
    const kijun = lastValid(ich.kijun);
    const senkouA = lastValid(ich.senkouA);
    const senkouB = lastValid(ich.senkouB);
    const cloudTop = senkouA !== null && senkouB !== null ? Math.max(senkouA, senkouB) : null;
    const aboveCloud = cloudTop !== null ? cmp > cloudTop : false;
    const stoch = computeStochasticRSI(closes, 14, 14, 3, 3);
    const stochK = lastValid(stoch.kLine);
    const stochD = lastValid(stoch.dLine);
    const obvSeries = computeOBV(daily);
    const obv = obvSeries.length > 0 ? obvSeries[obvSeries.length - 1] : null;
    const obv5Ago = obvSeries.length >= 6 ? obvSeries[obvSeries.length - 6] : null;
    const obvRising = obv !== null && obv5Ago !== null && obv > obv5Ago;
    const mfi14 = lastValid(computeMFI(daily, 14));
    const cmf20 = lastValid(computeCMF(daily, 20));
    const roc10 = lastValid(computeROC(closes, 10));
    const roc20 = lastValid(computeROC(closes, 20));
    const d20Period = params.config?.donchianShortPeriod ?? 20;
    const d55Period = params.config?.donchianLongPeriod ?? 55;
    const don20 = computeDonchian(daily, d20Period);
    const don55 = computeDonchian(daily, d55Period);
    // Anchored VWAP from 60-day major swing low
    const anchorSearchStart = Math.max(0, daily.length - 60);
    let swingLowIdx = anchorSearchStart;
    for (let i = anchorSearchStart + 1; i < daily.length; i++) {
        if (daily[i].low < daily[swingLowIdx].low)
            swingLowIdx = i;
    }
    const avwapSeries = computeAnchoredVWAP(daily, swingLowIdx);
    const anchoredVwapVal = lastValid(avwapSeries);
    // Fibonacci retracements & extensions over last 60-90 bars
    const fibWindow = daily.slice(-Math.min(daily.length, 90));
    const fibHigh = fibWindow.length > 0 ? Math.max(...fibWindow.map((c) => c.high)) : cmp;
    const fibLow = fibWindow.length > 0 ? Math.min(...fibWindow.map((c) => c.low)) : cmp;
    const fibSpan = Math.max(0.01, fibHigh - fibLow);
    const fibLevelsPct = params.config?.fibLevelsPct ?? [23.6, 38.2, 50, 61.8, 78.6];
    const retracements = fibLevelsPct.map((pct) => ({
        pct,
        price: round2(fibHigh - (fibSpan * pct) / 100),
    }));
    const weeklyPivots = computePeriodStandardPivots(weekly);
    const monthlyPivots = computePeriodStandardPivots(monthly);
    const historicalVolatilityPct = computeHistoricalVolatilityPct(closes, 20);
    const volumeProfile = computeCandleVolumeProfile(daily.slice(-60));
    const volsPrior20 = daily.slice(-21, -1).map((c) => c.volume);
    const volsPrior10 = daily.slice(-11, -1).map((c) => c.volume);
    const volumeMa10 = volsPrior10.length > 0
        ? Math.round(volsPrior10.reduce((s, v) => s + v, 0) / volsPrior10.length)
        : null;
    const volumeMa20 = volsPrior20.length > 0
        ? Math.round(volsPrior20.reduce((s, v) => s + v, 0) / volsPrior20.length)
        : null;
    const lastVol = daily[lastIdx]?.volume ?? 0;
    const rvol = volumeMa20 && volumeMa20 > 0 ? round2(lastVol / volumeMa20) : null;
    const hhHlStructure = detectHigherHighHigherLow(daily);
    // Volume-price divergence over last 10 sessions
    const ret10 = computeHorizonReturnPct(daily, 10);
    let volumePriceDivergence = 'NEUTRAL';
    if (ret10 !== null && obvRising && (cmf20 ?? 0) > 0.04 && ret10 >= 0) {
        volumePriceDivergence = 'BULLISH_ACCUMULATION';
    }
    else if (ret10 !== null && ret10 > 3 && !obvRising && (cmf20 ?? 0) < -0.05) {
        volumePriceDivergence = 'BEARISH_DISTRIBUTION';
    }
    // Multi-horizon returns & Relative Strength vs Nifty / Sector using equal periods
    const stockRet = {
        w1Pct: computeHorizonReturnPct(daily, 5),
        w2Pct: computeHorizonReturnPct(daily, 10),
        m1Pct: computeHorizonReturnPct(daily, 21),
        m3Pct: computeHorizonReturnPct(daily, 63),
        m6Pct: computeHorizonReturnPct(daily, 126),
        m12Pct: computeHorizonReturnPct(daily, 252),
    };
    const nifty = applyAdjustedCloseRatio(params.niftyDailyCandles ?? []);
    const sectorC = applyAdjustedCloseRatio(params.sectorDailyCandles ?? []);
    const diff = (a, b) => a !== null && b !== null ? round2(a - b) : null;
    const rsVsNifty = {
        w1: diff(stockRet.w1Pct, computeHorizonReturnPct(nifty, 5)),
        w2: diff(stockRet.w2Pct, computeHorizonReturnPct(nifty, 10)),
        m1: diff(stockRet.m1Pct, computeHorizonReturnPct(nifty, 21)),
        m3: diff(stockRet.m3Pct, computeHorizonReturnPct(nifty, 63)),
        m6: diff(stockRet.m6Pct, computeHorizonReturnPct(nifty, 126)),
        m12: diff(stockRet.m12Pct, computeHorizonReturnPct(nifty, 252)),
    };
    const rsVsSector = {
        w1: diff(stockRet.w1Pct, computeHorizonReturnPct(sectorC, 5)),
        m1: diff(stockRet.m1Pct, computeHorizonReturnPct(sectorC, 21)),
        m3: diff(stockRet.m3Pct, computeHorizonReturnPct(sectorC, 63)),
    };
    const bullishConditions = {
        aboveEma20: ema20 !== null && cmp > ema20,
        ema20Above50: ema20 !== null && ema50 !== null && ema20 > ema50,
        ema50Above200: ema50 !== null && ema200 !== null && ema50 > ema200,
        rsi50to70: rsi14 !== null && rsi14 >= 50 && rsi14 <= 72,
        adxAbove20: adx14 !== null && adx14 >= 20,
        macdBullish: bullishCrossover || improvingHistogram,
        supertrendBullish: stDir === 'BULLISH',
        obvRising,
        positiveCmf: cmf20 !== null && cmf20 > 0,
        mfiAbove50: mfi14 !== null && mfi14 >= 50,
        hhHlStructure,
        outperformingNifty: (rsVsNifty.m1 ?? rsVsNifty.m3 ?? -1) > 0,
    };
    return {
        latestClose: cmp,
        ema: { ema5, ema9, ema13, ema20, ema50, ema100, ema200 },
        sma: { sma20, sma50, sma100, sma200 },
        rsi14,
        macd: { macdLine, signalLine, histogram, prevHistogram, bullishCrossover, improvingHistogram },
        adx14,
        plusDI,
        minusDI,
        atr14,
        atrPct,
        supertrend: { value: stVal, direction: stDir },
        bollinger: {
            upper: bbUpper,
            middle: bbMiddle,
            lower: bbLower,
            bandwidthPct,
            squeeze: squeezeOn || (bandwidthPct !== null && bandwidthPct < 8.5),
        },
        keltner: { upper: kUpper, middle: kMiddle, lower: kLower, squeezeOn },
        ichimoku: { tenkan, kijun, senkouA, senkouB, aboveCloud },
        stochRsi: { k: stochK, d: stochD },
        obv,
        obvRising,
        mfi14,
        cmf20,
        roc10,
        roc20,
        donchian20: {
            upper: lastValid(don20.upper),
            middle: lastValid(don20.middle),
            lower: lastValid(don20.lower),
        },
        donchian55: {
            upper: lastValid(don55.upper),
            middle: lastValid(don55.middle),
            lower: lastValid(don55.lower),
        },
        anchoredVwap: {
            value: anchoredVwapVal,
            anchorDate: daily[swingLowIdx]?.isoDate ?? null,
            anchorReason: 'Anchored from recent 60-session major swing low',
        },
        fibonacci: {
            swingHigh: round2(fibHigh),
            swingLow: round2(fibLow),
            retracements,
            ext1272: round2(fibHigh + fibSpan * 0.272),
            ext1618: round2(fibHigh + fibSpan * 0.618),
        },
        weeklyPivots,
        monthlyPivots,
        historicalVolatilityPct,
        volumeProfile: {
            sourceKind: volumeProfile.sourceKind,
            poc: volumeProfile.poc,
            vah: volumeProfile.vah,
            val: volumeProfile.val,
            note: volumeProfile.sourceKind === 'CANDLE_APPROXIMATED'
                ? '60-day daily candle-approximated volume profile (not tick-level order flow).'
                : volumeProfile.note,
        },
        volumeMa10,
        volumeMa20,
        rvol,
        higherHighsHigherLows: hhHlStructure,
        volumePriceDivergence,
        returnsHorizon: stockRet,
        rsVsNifty,
        rsVsSector,
        bullishConditions,
        warmupWarnings,
    };
}
/**
 * Multi-Timeframe Analysis across all 7 Swing timeframes (§5):
 * Monthly, Weekly, Daily, 4-hour (session-aligned), 1-hour, 30m, 15m.
 */
export function buildSwingMultiTimeframeAnalysis(seriesByTf, nowMs = Date.now()) {
    const specs = [
        { id: '1mo', label: 'Monthly', responsibility: 'Long-term structure & major resistance' },
        { id: '1wk', label: 'Weekly', responsibility: 'Primary swing trend' },
        { id: '1d', label: 'Daily', responsibility: 'Main setup & pattern confirmation' },
        { id: '4h', label: '4-Hour (Session)', responsibility: 'Intermediate momentum (09:15–15:30 IST)' },
        { id: '1h', label: '1-Hour', responsibility: 'Entry & pullback confirmation' },
        { id: '30m', label: '30-Minute', responsibility: 'Execution zone timing' },
        { id: '15m', label: '15-Minute', responsibility: 'Precise breakout/retest refinement' },
    ];
    return specs.map((spec) => {
        const raw = seriesByTf[spec.id] ?? [];
        if (raw.length < 10) {
            return {
                timeframe: spec.id,
                label: spec.label,
                responsibility: spec.responsibility,
                candleState: 'UNAVAILABLE',
                candleCount: raw.length,
                close: null,
                ema20: null,
                ema50: null,
                rsi14: null,
                supertrend: null,
                stance: 'UNAVAILABLE',
                summary: `Insufficient ${spec.label} bars (${raw.length}) — omitted cleanly.`,
            };
        }
        const candles = applyAdjustedCloseRatio(raw);
        const closes = candles.map((c) => c.close);
        const close = closes[closes.length - 1];
        const ema20 = lastValid(computeEMA(closes, 20));
        const ema50 = lastValid(computeEMA(closes, 50));
        const rsi14 = lastValid(computeRSI(closes, 14));
        const st = computeSupertrend(candles, 10, 3);
        const stDir = st.directions[st.directions.length - 1] ?? null;
        let candleState = 'COMPLETED';
        if (spec.id === '1d' || spec.id === '1h' || spec.id === '30m' || spec.id === '15m') {
            const comp = assessCandleCompleteness(candles, spec.id === '1d' ? '1d' : spec.id, nowMs);
            candleState = comp.completed ? 'COMPLETED' : 'LIVE_INCOMPLETE';
        }
        else {
            // Monthly/Weekly/4h: mark latest bar LIVE_INCOMPLETE if NSE session is active right now
            const { weekday, minsIst } = getIstParts(nowMs);
            const isMarketLive = weekday !== 'Sat' && weekday !== 'Sun' && minsIst >= 9 * 60 + 15 && minsIst < 15 * 60 + 30;
            candleState = isMarketLive ? 'LIVE_INCOMPLETE' : 'COMPLETED';
        }
        let bullPts = 0;
        if (ema20 !== null && close > ema20)
            bullPts++;
        if (ema20 !== null && ema50 !== null && ema20 > ema50)
            bullPts++;
        if (rsi14 !== null && rsi14 >= 50)
            bullPts++;
        if (stDir === 'BULLISH')
            bullPts++;
        const stance = bullPts >= 3 ? 'BULLISH' : bullPts <= 1 ? 'BEARISH' : 'NEUTRAL';
        const stateTag = candleState === 'LIVE_INCOMPLETE' ? 'Live candle forming' : 'Completed bar';
        const summary = `${stateTag} · Close ₹${close.toFixed(2)} ${ema20 !== null ? (close >= ema20 ? '> 20 EMA' : '< 20 EMA') : ''}${rsi14 !== null ? ` · RSI ${rsi14.toFixed(1)}` : ''}${stDir ? ` · ST ${stDir}` : ''}`;
        return {
            timeframe: spec.id,
            label: spec.label,
            responsibility: spec.responsibility,
            candleState,
            candleCount: candles.length,
            close: round2(close),
            ema20,
            ema50,
            rsi14,
            supertrend: stDir,
            stance,
            summary,
        };
    });
}
