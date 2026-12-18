import { computeADX, computeATR, computeBollinger, computeEMA, computeMACD, computeOBV, computeRSI, computeRollingVWAP, computeSMA, computeSupertrend, round2, } from './indicators.js';
/**
 * Closing Location Percentage (CLP):
 * CLP = ((Current Price - Day Low) / (Day High - Day Low)) * 100
 * Returns null cleanly on zero-range bars (high <= low) without division-by-zero errors.
 */
export function computeCLP(price, dayHigh, dayLow) {
    if (!Number.isFinite(price) || !Number.isFinite(dayHigh) || !Number.isFinite(dayLow))
        return null;
    const span = dayHigh - dayLow;
    if (span <= 0)
        return null;
    const raw = ((price - dayLow) / span) * 100;
    return round2(Math.max(0, Math.min(100, raw)));
}
/**
 * Money Flow Index (MFI 14) using authentic Typical Price & Volume.
 */
export function computeMFI(candles, period = 14) {
    const out = new Array(candles.length).fill(null);
    if (period <= 0 || candles.length <= period)
        return out;
    const tp = candles.map((c) => (c.high + c.low + c.close) / 3);
    const posMf = new Array(candles.length).fill(0);
    const negMf = new Array(candles.length).fill(0);
    for (let i = 1; i < candles.length; i++) {
        const rawMf = tp[i] * Math.max(0, candles[i].volume);
        if (tp[i] > tp[i - 1])
            posMf[i] = rawMf;
        else if (tp[i] < tp[i - 1])
            negMf[i] = rawMf;
    }
    for (let i = period; i < candles.length; i++) {
        let posSum = 0;
        let negSum = 0;
        for (let j = i - period + 1; j <= i; j++) {
            posSum += posMf[j];
            negSum += negMf[j];
        }
        if (posSum === 0 && negSum === 0) {
            out[i] = 50;
        }
        else if (negSum === 0) {
            out[i] = 100;
        }
        else {
            const ratio = posSum / negSum;
            out[i] = round2(100 - 100 / (1 + ratio));
        }
    }
    return out;
}
/**
 * Chaikin Money Flow (CMF 20): sum(MFV, 20) / sum(Volume, 20)
 */
export function computeCMF(candles, period = 20) {
    const out = new Array(candles.length).fill(null);
    if (period <= 0 || candles.length < period)
        return out;
    const mfv = candles.map((c) => {
        const span = c.high - c.low;
        if (span <= 0)
            return 0;
        const multiplier = (c.close - c.low - (c.high - c.close)) / span;
        return multiplier * Math.max(0, c.volume);
    });
    for (let i = period - 1; i < candles.length; i++) {
        let sumMfv = 0;
        let sumVol = 0;
        for (let j = i - period + 1; j <= i; j++) {
            sumMfv += mfv[j];
            sumVol += Math.max(0, candles[j].volume);
        }
        out[i] = sumVol <= 0 ? null : round2(sumMfv / sumVol);
    }
    return out;
}
/**
 * Stochastic RSI (14, 14, 3, 3): K & D lines in [0, 100]
 */
export function computeStochasticRSI(closes, rsiPeriod = 14, stochPeriod = 14, smoothK = 3, smoothD = 3) {
    const rsi = computeRSI(closes, rsiPeriod);
    const rawK = new Array(closes.length).fill(null);
    for (let i = 0; i < closes.length; i++) {
        if (i < rsiPeriod + stochPeriod - 1)
            continue;
        let minR = Infinity;
        let maxR = -Infinity;
        let validCount = 0;
        for (let j = i - stochPeriod + 1; j <= i; j++) {
            const val = rsi[j];
            if (val !== null) {
                validCount++;
                if (val < minR)
                    minR = val;
                if (val > maxR)
                    maxR = val;
            }
        }
        const currRsi = rsi[i];
        if (validCount === stochPeriod && currRsi !== null) {
            const span = maxR - minR;
            rawK[i] = span <= 0 ? 50 : round2(((currRsi - minR) / span) * 100);
        }
    }
    const smoothArr = (src, win) => {
        const out = new Array(src.length).fill(null);
        for (let i = 0; i < src.length; i++) {
            let sum = 0;
            let cnt = 0;
            for (let j = i - win + 1; j <= i; j++) {
                if (j >= 0 && src[j] !== null) {
                    sum += src[j];
                    cnt++;
                }
            }
            if (cnt === win)
                out[i] = round2(sum / win);
        }
        return out;
    };
    const kLine = smoothArr(rawK, smoothK);
    const dLine = smoothArr(kLine, smoothD);
    return { kLine, dLine };
}
/**
 * Standard Pivot Points + Central Pivot Range (CPR) from completed previous session bar.
 */
export function computeStandardAndCprPivots(candles) {
    if (candles.length === 0) {
        return {
            standardPivots: { p: 0, r1: 0, r2: 0, r3: 0, s1: 0, s2: 0, s3: 0 },
            cpr: { pivot: 0, bc: 0, tc: 0, widthPct: 0, narrow: false },
        };
    }
    const ref = candles.length >= 2 ? candles[candles.length - 2] : candles[0];
    const p = (ref.high + ref.low + ref.close) / 3;
    const bcRaw = (ref.high + ref.low) / 2;
    const tcRaw = 2 * p - bcRaw;
    const bc = round2(Math.min(bcRaw, tcRaw));
    const tc = round2(Math.max(bcRaw, tcRaw));
    const range = Math.max(0, ref.high - ref.low);
    const widthPct = p > 0 ? round2(((tc - bc) / p) * 100) : 0;
    return {
        standardPivots: {
            p: round2(p),
            r1: round2(2 * p - ref.low),
            r2: round2(p + range),
            r3: round2(ref.high + 2 * (p - ref.low)),
            s1: round2(2 * p - ref.high),
            s2: round2(p - range),
            s3: round2(ref.low - 2 * (ref.high - p)),
        },
        cpr: {
            pivot: round2(p),
            bc,
            tc,
            widthPct,
            narrow: widthPct > 0 && widthPct <= 0.35,
        },
    };
}
/**
 * Determine whether the latest candle in an IST Indian session is likely complete or live/incomplete.
 */
export function assessCandleCompleteness(candles, interval, nowMs = Date.now()) {
    if (candles.length === 0) {
        return {
            completed: false,
            asOfIst: new Date(nowMs).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
        };
    }
    const last = candles[candles.length - 1];
    const istParts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Kolkata',
        weekday: 'short',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).formatToParts(new Date(nowMs));
    const getPart = (t) => istParts.find((p) => p.type === t)?.value ?? '';
    const hh = Number(getPart('hour'));
    const mm = Number(getPart('minute'));
    const mins = hh * 60 + mm;
    const weekday = getPart('weekday');
    const todayIso = `${getPart('year')}-${getPart('month')}-${getPart('day')}`;
    const isWeekday = !['Sat', 'Sun'].includes(weekday);
    const marketOpenNow = isWeekday && mins >= 9 * 60 + 15 && mins < 15 * 60 + 30;
    let completed = true;
    if (marketOpenNow) {
        if (interval === '1d' && last.isoDate.slice(0, 10) === todayIso) {
            completed = false;
        }
        else if (interval === '1wk') {
            completed = false;
        }
        else {
            const barMinutes = interval === '1m'
                ? 1
                : interval === '3m'
                    ? 3
                    : interval === '5m'
                        ? 5
                        : interval === '15m'
                            ? 15
                            : interval === '30m'
                                ? 30
                                : 60;
            if (nowMs - last.timestamp < barMinutes * 60 * 1000) {
                completed = false;
            }
        }
    }
    return {
        completed,
        asOfIst: new Date(nowMs).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
    };
}
/**
 * Compute intraday cumulative relative volume compared against matching IST time-of-day
 * bars across prior sessions (Spec §8).
 */
export function computeIntradayCumulativeRvol(intradayCandles) {
    if (intradayCandles.length < 10) {
        return { intradayCumRvol: null, last15mVolRatio: null, last30mVolRatio: null };
    }
    const istDateKey = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const istMinOfDay = (ms) => {
        const parts = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Kolkata',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
        }).formatToParts(new Date(ms));
        const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
        const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
        return h * 60 + m;
    };
    const latestTs = intradayCandles[intradayCandles.length - 1].timestamp;
    const latestDay = istDateKey(latestTs);
    const cutoffMin = istMinOfDay(latestTs);
    const byDayCum = new Map();
    const todayBars = [];
    const allBarsVol = [];
    for (const c of intradayCandles) {
        const d = istDateKey(c.timestamp);
        const min = istMinOfDay(c.timestamp);
        if (d === latestDay) {
            todayBars.push(c);
        }
        else {
            allBarsVol.push(c.volume);
        }
        if (min <= cutoffMin) {
            byDayCum.set(d, (byDayCum.get(d) ?? 0) + Math.max(0, c.volume));
        }
    }
    const todayCum = byDayCum.get(latestDay) ?? 0;
    const priorDays = [];
    for (const [d, v] of byDayCum.entries()) {
        if (d !== latestDay && v > 0)
            priorDays.push(v);
    }
    const intradayCumRvol = priorDays.length > 0 && todayCum > 0
        ? round2(todayCum / (priorDays.reduce((s, x) => s + x, 0) / priorDays.length))
        : null;
    const avgBarVol = allBarsVol.length > 0
        ? allBarsVol.reduce((s, x) => s + x, 0) / allBarsVol.length
        : intradayCandles.reduce((s, c) => s + c.volume, 0) / intradayCandles.length;
    const lastBar = todayBars[todayBars.length - 1] ?? intradayCandles[intradayCandles.length - 1];
    const lastTwoSum = todayBars.length >= 2
        ? todayBars[todayBars.length - 1].volume + todayBars[todayBars.length - 2].volume
        : intradayCandles.slice(-2).reduce((s, c) => s + c.volume, 0);
    const last15mVolRatio = avgBarVol > 0 ? round2(lastBar.volume / avgBarVol) : null;
    const last30mVolRatio = avgBarVol > 0 ? round2(lastTwoSum / (avgBarVol * 2)) : null;
    return { intradayCumRvol, last15mVolRatio, last30mVolRatio };
}
export function buildBtstTechnicalProfile(params) {
    const { dailyCandles, intradayCandles = [], currentPrice, dayHigh, dayLow, niftyDailyCandles = [], sectorDailyCandles = [], nowMs = Date.now(), } = params;
    const warmupWarnings = [];
    if (dailyCandles.length < 200) {
        warmupWarnings.push(`Only ${dailyCandles.length} daily bars available; 200-period MAs may be null.`);
    }
    const closes = dailyCandles.map((c) => c.close);
    const volumes = dailyCandles.map((c) => c.volume);
    const lastCandle = dailyCandles[dailyCandles.length - 1];
    const latestClose = currentPrice ?? lastCandle?.close ?? 0;
    const effHigh = dayHigh ?? lastCandle?.high ?? latestClose;
    const effLow = dayLow ?? lastCandle?.low ?? latestClose;
    const sma20Arr = computeSMA(closes, 20);
    const sma50Arr = computeSMA(closes, 50);
    const sma200Arr = computeSMA(closes, 200);
    const ema5Arr = computeEMA(closes, 5);
    const ema9Arr = computeEMA(closes, 9);
    const ema20Arr = computeEMA(closes, 20);
    const ema50Arr = computeEMA(closes, 50);
    const ema200Arr = computeEMA(closes, 200);
    const rsiArr = computeRSI(closes, 14);
    const macdRes = computeMACD(closes, 12, 26, 9);
    const adxRes = computeADX(dailyCandles, 14);
    const bbRes = computeBollinger(closes, 20, 2);
    const atrArr = computeATR(dailyCandles, 14);
    const stRes = computeSupertrend(dailyCandles, 10, 3);
    const obvArr = computeOBV(dailyCandles);
    const mfiArr = computeMFI(dailyCandles, 14);
    const cmfArr = computeCMF(dailyCandles, 20);
    const stochRsiRes = computeStochasticRSI(closes, 14, 14, 3, 3);
    const volMa10Arr = computeSMA(volumes, 10);
    const volMa20Arr = computeSMA(volumes, 20);
    const last = dailyCandles.length - 1;
    const prev = Math.max(0, last - 1);
    const ema5 = last >= 0 ? ema5Arr[last] : null;
    const ema9 = last >= 0 ? ema9Arr[last] : null;
    const ema20 = last >= 0 ? ema20Arr[last] : null;
    const ema50 = last >= 0 ? ema50Arr[last] : null;
    const ema200 = last >= 0 ? ema200Arr[last] : null;
    const sma20 = last >= 0 ? sma20Arr[last] : null;
    const sma50 = last >= 0 ? sma50Arr[last] : null;
    const sma200 = last >= 0 ? sma200Arr[last] : null;
    const rsi14 = last >= 0 ? rsiArr[last] : null;
    const macdLine = last >= 0 ? macdRes.macdLine[last] : null;
    const signalLine = last >= 0 ? macdRes.signalLine[last] : null;
    const histogram = last >= 0 ? macdRes.histogram[last] : null;
    const prevHistogram = last >= 1 ? macdRes.histogram[prev] : null;
    const bullishCrossover = macdLine !== null &&
        signalLine !== null &&
        (macdLine > signalLine || (histogram !== null && prevHistogram !== null && histogram > prevHistogram && histogram > 0));
    const adx14 = last >= 0 ? adxRes.adx[last] : null;
    const plusDI = last >= 0 ? adxRes.plusDI[last] : null;
    const minusDI = last >= 0 ? adxRes.minusDI[last] : null;
    const atr14 = last >= 0 ? atrArr[last] : null;
    const atrPct = atr14 !== null && latestClose > 0 ? round2((atr14 / latestClose) * 100) : null;
    // Session VWAP computed from intraday candles of latest session if available; else rolling VWAP on daily
    let vwap = null;
    if (intradayCandles.length >= 3) {
        const latestDay = new Date(intradayCandles[intradayCandles.length - 1].timestamp).toLocaleDateString('en-CA', {
            timeZone: 'Asia/Kolkata',
        });
        const sessionBars = intradayCandles.filter((c) => new Date(c.timestamp).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) === latestDay);
        const barsForVwap = sessionBars.length > 0 ? sessionBars : intradayCandles.slice(-25);
        const vwapSeries = computeRollingVWAP(barsForVwap);
        vwap = vwapSeries[vwapSeries.length - 1] ?? null;
    }
    else if (dailyCandles.length > 0) {
        const rolling = computeRollingVWAP(dailyCandles.slice(-5));
        vwap = rolling[rolling.length - 1] ?? null;
    }
    const bbUpper = last >= 0 ? bbRes.upper[last] : null;
    const bbMid = last >= 0 ? bbRes.middle[last] : null;
    const bbLower = last >= 0 ? bbRes.lower[last] : null;
    const bandwidthPct = bbUpper !== null && bbMid !== null && bbLower !== null && bbMid > 0
        ? round2(((bbUpper - bbLower) / bbMid) * 100)
        : null;
    // Bollinger Squeeze: current bandwidth in bottom 25% of past 60 sessions
    let squeeze = false;
    if (bandwidthPct !== null && dailyCandles.length >= 35) {
        const recentBws = [];
        for (let i = Math.max(20, last - 59); i <= last; i++) {
            const u = bbRes.upper[i];
            const m = bbRes.middle[i];
            const l = bbRes.lower[i];
            if (u !== null && m !== null && l !== null && m > 0) {
                recentBws.push(((u - l) / m) * 100);
            }
        }
        if (recentBws.length >= 10) {
            const sorted = [...recentBws].sort((a, b) => a - b);
            const q25 = sorted[Math.floor(sorted.length * 0.25)];
            squeeze = bandwidthPct <= q25;
        }
    }
    const obv = obvArr.length > 0 ? obvArr[obvArr.length - 1] : null;
    const obvLookback = obvArr.length >= 6 ? obvArr[obvArr.length - 6] : obvArr[0] ?? 0;
    const obvRising = obv !== null && obv > obvLookback;
    const mfi14 = last >= 0 ? mfiArr[last] : null;
    const cmf20 = last >= 0 ? cmfArr[last] : null;
    const stochK = last >= 0 ? stochRsiRes.kLine[last] : null;
    const stochD = last >= 0 ? stochRsiRes.dLine[last] : null;
    const volumeMa10 = last >= 0 ? volMa10Arr[last] : null;
    const volumeMa20 = last >= 0 ? volMa20Arr[last] : null;
    const currentVol = lastCandle?.volume ?? 0;
    const rvol = volumeMa20 !== null && volumeMa20 > 0 ? round2(currentVol / volumeMa20) : null;
    const { intradayCumRvol, last15mVolRatio, last30mVolRatio } = computeIntradayCumulativeRvol(intradayCandles);
    const { standardPivots, cpr } = computeStandardAndCprPivots(dailyCandles);
    // Relative strength vs Nifty 50 and sector index over 20 sessions
    const calcReturn20 = (bars) => {
        if (bars.length < 21)
            return null;
        const base = bars[bars.length - 21].close;
        const end = bars[bars.length - 1].close;
        return base > 0 ? ((end - base) / base) * 100 : null;
    };
    const stockRet20 = calcReturn20(dailyCandles);
    const niftyRet20 = calcReturn20(niftyDailyCandles);
    const sectorRet20 = calcReturn20(sectorDailyCandles);
    const rsVsNiftyPct = stockRet20 !== null && niftyRet20 !== null ? round2(stockRet20 - niftyRet20) : null;
    const rsVsSectorPct = stockRet20 !== null && sectorRet20 !== null ? round2(stockRet20 - sectorRet20) : null;
    const clpPct = computeCLP(latestClose, effHigh, effLow);
    const dailyComp = assessCandleCompleteness(dailyCandles, '1d', nowMs);
    const intraComp = assessCandleCompleteness(intradayCandles, '15m', nowMs);
    const bullishChecks = {
        priceAboveEmaStack: ema9 !== null &&
            ema20 !== null &&
            ema50 !== null &&
            latestClose > ema9 &&
            ema9 > ema20 &&
            ema20 > ema50,
        above200Ema: ema200 !== null ? latestClose > ema200 : false,
        rsi55to70: rsi14 !== null && rsi14 >= 55 && rsi14 <= 70,
        adxAbove20: adx14 !== null && adx14 > 20,
        plusDiAboveMinusDi: plusDI !== null && minusDI !== null && plusDI > minusDI,
        bullishMacd: bullishCrossover,
        aboveVwap: vwap !== null && latestClose > vwap,
        bullishSupertrend: stRes.directions[last] === 'BULLISH',
        risingObv: obvRising,
        positiveCmf: cmf20 !== null && cmf20 > 0,
        increasingRvol: (intradayCumRvol ?? rvol ?? 0) >= 1.2,
    };
    return {
        latestClose: round2(latestClose),
        sma: { sma20, sma50, sma200 },
        ema: { ema5, ema9, ema20, ema50, ema200 },
        rsi14,
        macd: {
            macdLine,
            signalLine,
            histogram,
            prevHistogram,
            bullishCrossover,
        },
        adx14,
        plusDI,
        minusDI,
        vwap,
        supertrend: {
            value: last >= 0 ? stRes.values[last] : null,
            direction: last >= 0 ? stRes.directions[last] : null,
        },
        bollinger: {
            upper: bbUpper,
            middle: bbMid,
            lower: bbLower,
            bandwidthPct,
            squeeze,
        },
        atr14,
        atrPct,
        obv,
        obvRising,
        mfi14,
        cmf20,
        stochRsi: { k: stochK, d: stochD },
        volumeMa10,
        volumeMa20,
        rvol,
        intradayCumRvol,
        last15mVolRatio,
        last30mVolRatio,
        standardPivots,
        cpr,
        rsVsNiftyPct,
        rsVsSectorPct,
        clpPct,
        bullishChecks,
        warmupWarnings,
        candleCompleteness: {
            dailyCompleted: dailyComp.completed,
            intradayCompleted: intraComp.completed,
            asOfIst: dailyComp.asOfIst,
        },
    };
}
function summarizeTimeframe(tf, label, role, candles, nowMs) {
    if (candles.length < 10) {
        return {
            timeframe: tf,
            label,
            role,
            candleState: 'UNAVAILABLE',
            candleCount: candles.length,
            close: null,
            ema9: null,
            ema20: null,
            rsi14: null,
            vwap: null,
            stance: 'UNAVAILABLE',
            summary: 'Insufficient historical candles for this timeframe.',
        };
    }
    const closes = candles.map((c) => c.close);
    const ema9Arr = computeEMA(closes, 9);
    const ema20Arr = computeEMA(closes, 20);
    const rsiArr = computeRSI(closes, 14);
    const vwapArr = tf === '1wk' || tf === '1d' ? [] : computeRollingVWAP(candles.slice(-20));
    const last = candles.length - 1;
    const close = round2(candles[last].close);
    const ema9 = ema9Arr[last] ?? null;
    const ema20 = ema20Arr[last] ?? null;
    const rsi14 = rsiArr[last] ?? null;
    const vwap = vwapArr.length > 0 ? vwapArr[vwapArr.length - 1] ?? null : null;
    const comp = assessCandleCompleteness(candles, tf, nowMs);
    let bullPoints = 0;
    let totalChecks = 0;
    if (ema9 !== null) {
        totalChecks++;
        if (close > ema9)
            bullPoints++;
    }
    if (ema20 !== null) {
        totalChecks++;
        if (close > ema20)
            bullPoints++;
    }
    if (ema9 !== null && ema20 !== null) {
        totalChecks++;
        if (ema9 > ema20)
            bullPoints++;
    }
    if (rsi14 !== null) {
        totalChecks++;
        if (rsi14 >= 52 && rsi14 <= 75)
            bullPoints++;
    }
    if (vwap !== null) {
        totalChecks++;
        if (close > vwap)
            bullPoints++;
    }
    const ratio = totalChecks > 0 ? bullPoints / totalChecks : 0;
    const stance = ratio >= 0.65 ? 'BULLISH' : ratio >= 0.4 ? 'NEUTRAL' : 'BEARISH';
    const stateTag = comp.completed ? 'Completed bar' : 'Live forming bar';
    const summary = `${stateTag} · Close ₹${close.toFixed(2)}${ema20 !== null ? ` vs EMA20 ₹${ema20.toFixed(2)}` : ''}${rsi14 !== null ? ` · RSI ${rsi14.toFixed(1)}` : ''}`;
    return {
        timeframe: tf,
        label,
        role,
        candleState: comp.completed ? 'COMPLETED' : 'LIVE_INCOMPLETE',
        candleCount: candles.length,
        close,
        ema9,
        ema20,
        rsi14,
        vwap,
        stance,
        summary,
    };
}
export function buildMultiTimeframeAnalysis(seriesByTf, nowMs = Date.now()) {
    const specs = [
        { tf: '1wk', label: 'Weekly', role: 'Trend' },
        { tf: '1d', label: 'Daily', role: 'Trend' },
        { tf: '1h', label: '1-Hour', role: 'Momentum' },
        { tf: '30m', label: '30-Minute', role: 'Momentum' },
        { tf: '15m', label: '15-Minute', role: 'Entry & SL' },
        { tf: '5m', label: '5-Minute', role: 'Entry & SL' },
    ];
    return specs.map((s) => summarizeTimeframe(s.tf, s.label, s.role, seriesByTf[s.tf] ?? [], nowMs));
}
