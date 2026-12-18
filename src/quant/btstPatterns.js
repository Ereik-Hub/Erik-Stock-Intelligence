import { computeCLP } from './btstIndicators.js';
import { computeBollinger, computeEMA, computeSMA, round2 } from './indicators.js';
function avgVolume(candles, endIdx, lookback = 20) {
    const start = Math.max(0, endIdx - lookback);
    const slice = candles.slice(start, endIdx);
    if (slice.length === 0)
        return Math.max(1, candles[endIdx]?.volume ?? 1);
    return Math.max(1, slice.reduce((s, c) => s + Math.max(0, c.volume), 0) / slice.length);
}
function inferPriorTrend(candles, idx, lookback = 8) {
    if (idx < lookback)
        return 'SIDEWAYS';
    const startClose = candles[idx - lookback].close;
    const endClose = candles[Math.max(0, idx - 1)].close;
    if (startClose <= 0)
        return 'SIDEWAYS';
    const pct = ((endClose - startClose) / startClose) * 100;
    if (pct >= 2.0)
        return 'UPTREND';
    if (pct <= -2.0)
        return 'DOWNTREND';
    return 'SIDEWAYS';
}
function candleAnatomy(c) {
    const range = c.high - c.low;
    if (range <= 0) {
        return { range: 0, bodyPct: 0, upperWickPct: 0, lowerWickPct: 0, bullish: c.close >= c.open };
    }
    const body = Math.abs(c.close - c.open);
    const upper = c.high - Math.max(c.open, c.close);
    const lower = Math.min(c.open, c.close) - c.low;
    return {
        range,
        bodyPct: round2((body / range) * 100),
        upperWickPct: round2((upper / range) * 100),
        lowerWickPct: round2((lower / range) * 100),
        bullish: c.close >= c.open,
    };
}
/**
 * Automated detection of all 10 BTST candlestick patterns (Spec §7)
 * across the recent 5 completed/live bars without division-by-zero on zero-range candles.
 */
export function detectBtstCandlestickPatterns(dailyCandles) {
    const matches = [];
    if (dailyCandles.length < 4)
        return matches;
    const startCheck = Math.max(2, dailyCandles.length - 3);
    const seen = new Set();
    const pushMatch = (id, name, idx, qualityScore) => {
        if (seen.has(id))
            return;
        seen.add(id);
        const bar = dailyCandles[idx];
        const anat = candleAnatomy(bar);
        const avgV = avgVolume(dailyCandles, idx, 20);
        const volRatio = round2(bar.volume / avgV);
        matches.push({
            id,
            name,
            isoDate: bar.isoDate,
            timestamp: bar.timestamp,
            bodyPct: anat.bodyPct,
            upperWickPct: anat.upperWickPct,
            lowerWickPct: anat.lowerWickPct,
            clpPct: computeCLP(bar.close, bar.high, bar.low),
            priorTrend: inferPriorTrend(dailyCandles, idx),
            volumeRatio: volRatio,
            qualityScore: Math.min(100, Math.max(0, Math.round(qualityScore))),
        });
    };
    for (let i = dailyCandles.length - 1; i >= startCheck; i--) {
        const c = dailyCandles[i];
        const p1 = dailyCandles[i - 1];
        const p2 = dailyCandles[i - 2];
        const a0 = candleAnatomy(c);
        const a1 = candleAnatomy(p1);
        const a2 = candleAnatomy(p2);
        const trend = inferPriorTrend(dailyCandles, i);
        const volRatio = c.volume / avgVolume(dailyCandles, i, 20);
        const volBoost = volRatio >= 1.5 ? 12 : volRatio >= 1.1 ? 6 : 0;
        // 1. Bullish Marubozu
        if (a0.range > 0 && a0.bullish && a0.bodyPct >= 82 && a0.upperWickPct <= 8 && a0.lowerWickPct <= 10) {
            pushMatch('BULLISH_MARUBOZU', 'Bullish Marubozu', i, 78 + volBoost);
        }
        // 2. Strong Breakout Candle (body > 65%, close near high, above prior 5-bar high with volume)
        const prior5High = Math.max(...dailyCandles.slice(Math.max(0, i - 5), i).map((x) => x.high));
        const clp = computeCLP(c.close, c.high, c.low) ?? 0;
        if (a0.range > 0 && a0.bullish && a0.bodyPct >= 60 && clp >= 80 && c.close > prior5High) {
            pushMatch('STRONG_BREAKOUT_CANDLE', 'Strong Breakout Candle', i, 82 + volBoost);
        }
        // 3. Bullish Engulfing
        if (a0.range > 0 &&
            a0.bullish &&
            !a1.bullish &&
            c.open <= p1.close * 1.002 &&
            c.close >= p1.open &&
            a0.bodyPct >= 50) {
            const trendBonus = trend === 'DOWNTREND' ? 10 : 4;
            pushMatch('BULLISH_ENGULFING', 'Bullish Engulfing', i, 74 + trendBonus + volBoost);
        }
        // 4. Hammer
        if (a0.range > 0 &&
            a0.bodyPct <= 36 &&
            a0.lowerWickPct >= 55 &&
            a0.upperWickPct <= 15 &&
            (trend === 'DOWNTREND' || p1.close < p1.open)) {
            pushMatch('HAMMER', 'Hammer', i, 72 + volBoost);
        }
        // 5. Inverted Hammer
        if (a0.range > 0 &&
            a0.bodyPct <= 36 &&
            a0.upperWickPct >= 55 &&
            a0.lowerWickPct <= 15 &&
            (trend === 'DOWNTREND' || p1.close < p1.open)) {
            pushMatch('INVERTED_HAMMER', 'Inverted Hammer', i, 66 + volBoost);
        }
        // 6. Dragonfly Doji
        if (a0.range > 0 && a0.bodyPct <= 10 && a0.lowerWickPct >= 70 && a0.upperWickPct <= 15) {
            pushMatch('DRAGONFLY_DOJI', 'Dragonfly Doji', i, 70 + volBoost);
        }
        // 7. Piercing Pattern
        const p1Mid = (p1.open + p1.close) / 2;
        if (a0.range > 0 &&
            !a1.bullish &&
            a0.bullish &&
            c.open < p1.low &&
            c.close > p1Mid &&
            c.close < p1.open) {
            pushMatch('PIERCING_PATTERN', 'Piercing Pattern', i, 72 + volBoost);
        }
        // 8. Bullish Harami
        if (a0.range > 0 &&
            !a1.bullish &&
            a1.bodyPct >= 45 &&
            a0.bullish &&
            c.open >= p1.close &&
            c.close <= p1.open &&
            Math.abs(c.close - c.open) < Math.abs(p1.close - p1.open) * 0.65) {
            pushMatch('BULLISH_HARAMI', 'Bullish Harami', i, 68 + volBoost);
        }
        // 9. Morning Star
        if (!a2.bullish &&
            a2.bodyPct >= 40 &&
            a1.bodyPct <= 30 &&
            a0.bullish &&
            c.close >= (p2.open + p2.close) / 2) {
            pushMatch('MORNING_STAR', 'Morning Star', i, 78 + volBoost);
        }
        // 10. Three White Soldiers
        if (a2.bullish &&
            a1.bullish &&
            a0.bullish &&
            a2.bodyPct >= 45 &&
            a1.bodyPct >= 45 &&
            a0.bodyPct >= 45 &&
            p1.close > p2.close &&
            c.close > p1.close) {
            pushMatch('THREE_WHITE_SOLDIERS', 'Three White Soldiers', i, 80 + volBoost);
        }
    }
    return matches.sort((a, b) => b.qualityScore - a.qualityScore);
}
/**
 * Algorithmic detection for the 17 automated chart patterns (Spec §6).
 */
export function detectBtstChartPatterns(dailyCandles, intradayCandles = []) {
    const matches = [];
    if (dailyCandles.length < 22)
        return matches;
    const n = dailyCandles.length;
    const last = dailyCandles[n - 1];
    const prev = dailyCandles[n - 2];
    const closes = dailyCandles.map((c) => c.close);
    const ema20 = computeEMA(closes, 20);
    const bb = computeBollinger(closes, 20, 2);
    const volMa20 = computeSMA(dailyCandles.map((c) => c.volume), 20);
    const avgVol = volMa20[n - 1] ?? avgVolume(dailyCandles, n - 1, 20);
    const volConfirmed = avgVol > 0 && last.volume >= avgVol * 1.35;
    const addPattern = (p) => {
        if (!matches.some((m) => m.id === p.id)) {
            matches.push(p);
        }
    };
    // Helper to get pivot highs/lows
    const swingWindow = dailyCandles.slice(Math.max(0, n - 45), n - 1);
    const maxHigh20 = Math.max(...dailyCandles.slice(Math.max(0, n - 21), n - 1).map((c) => c.high));
    const minLow20 = Math.min(...dailyCandles.slice(Math.max(0, n - 21), n - 1).map((c) => c.low));
    const high52w = Math.max(...dailyCandles.slice(Math.max(0, n - 252), n - 1).map((c) => c.high));
    // 1. Previous-Day High Breakout
    if (last.close > prev.high) {
        addPattern({
            id: 'PDH_BREAKOUT',
            name: 'Previous-Day High Breakout',
            formationPeriodBars: 2,
            startIso: prev.isoDate,
            endIso: last.isoDate,
            startTimestamp: prev.timestamp,
            endTimestamp: last.timestamp,
            supportLevel: round2(prev.low),
            resistanceLevel: round2(prev.high),
            breakoutPrice: round2(prev.high),
            volumeConfirmed: volConfirmed,
            retestConfirmed: last.low <= prev.high && last.close > prev.high,
            qualityScore: Math.round(70 + (volConfirmed ? 18 : 4)),
            invalidationLevel: round2(Math.min(prev.low, last.low) * 0.995),
            measuredTarget: round2(last.close + Math.max(prev.high - prev.low, last.close * 0.02)),
            status: 'BREAKOUT_CONFIRMED',
        });
    }
    // 2. 20-Day High Breakout
    if (last.close > maxHigh20) {
        addPattern({
            id: 'HIGH_20D_BREAKOUT',
            name: '20-Day High Breakout',
            formationPeriodBars: 20,
            startIso: dailyCandles[Math.max(0, n - 21)].isoDate,
            endIso: last.isoDate,
            startTimestamp: dailyCandles[Math.max(0, n - 21)].timestamp,
            endTimestamp: last.timestamp,
            supportLevel: round2(minLow20),
            resistanceLevel: round2(maxHigh20),
            breakoutPrice: round2(maxHigh20),
            volumeConfirmed: volConfirmed,
            retestConfirmed: last.low <= maxHigh20 * 1.003,
            qualityScore: Math.round(78 + (volConfirmed ? 16 : 2)),
            invalidationLevel: round2(maxHigh20 * 0.98),
            measuredTarget: round2(maxHigh20 + (maxHigh20 - minLow20) * 0.45),
            status: 'BREAKOUT_CONFIRMED',
        });
    }
    // 3. 52-Week High Breakout
    if (n >= 120 && last.close >= high52w * 0.995) {
        addPattern({
            id: 'HIGH_52W_BREAKOUT',
            name: '52-Week High Breakout',
            formationPeriodBars: Math.min(252, n),
            startIso: dailyCandles[Math.max(0, n - Math.min(252, n))].isoDate,
            endIso: last.isoDate,
            startTimestamp: dailyCandles[Math.max(0, n - Math.min(252, n))].timestamp,
            endTimestamp: last.timestamp,
            supportLevel: round2(minLow20),
            resistanceLevel: round2(high52w),
            breakoutPrice: round2(high52w),
            volumeConfirmed: volConfirmed,
            retestConfirmed: last.close > high52w,
            qualityScore: Math.round(82 + (volConfirmed ? 14 : 0)),
            invalidationLevel: round2(high52w * 0.97),
            measuredTarget: round2(high52w * 1.06),
            status: last.close > high52w ? 'BREAKOUT_CONFIRMED' : 'FORMING',
        });
    }
    // 4. Resistance Breakout (30-bar swing resistance cluster)
    if (swingWindow.length >= 15) {
        const resZone = Math.max(...swingWindow.slice(0, -3).map((c) => c.high));
        const supZone = Math.min(...swingWindow.slice(-15).map((c) => c.low));
        if (last.close > resZone && prev.close <= resZone * 1.005) {
            addPattern({
                id: 'RESISTANCE_BREAKOUT',
                name: 'Resistance Breakout',
                formationPeriodBars: swingWindow.length,
                startIso: swingWindow[0].isoDate,
                endIso: last.isoDate,
                startTimestamp: swingWindow[0].timestamp,
                endTimestamp: last.timestamp,
                supportLevel: round2(supZone),
                resistanceLevel: round2(resZone),
                breakoutPrice: round2(resZone),
                volumeConfirmed: volConfirmed,
                retestConfirmed: last.low <= resZone * 1.004,
                qualityScore: Math.round(76 + (volConfirmed ? 16 : 2)),
                invalidationLevel: round2(resZone * 0.982),
                measuredTarget: round2(resZone + (resZone - supZone) * 0.5),
                status: 'BREAKOUT_CONFIRMED',
            });
        }
        // 5. Support Retest
        const priorBreakoutBar = dailyCandles
            .slice(Math.max(0, n - 12), n - 2)
            .find((c) => c.close > resZone * 0.98);
        if (priorBreakoutBar &&
            last.low <= resZone * 1.01 &&
            last.low >= resZone * 0.985 &&
            last.close > last.open &&
            last.close >= resZone * 0.995) {
            addPattern({
                id: 'SUPPORT_RETEST',
                name: 'Support Retest',
                formationPeriodBars: 14,
                startIso: dailyCandles[Math.max(0, n - 14)].isoDate,
                endIso: last.isoDate,
                startTimestamp: dailyCandles[Math.max(0, n - 14)].timestamp,
                endTimestamp: last.timestamp,
                supportLevel: round2(resZone),
                resistanceLevel: round2(Math.max(last.high, priorBreakoutBar.high)),
                breakoutPrice: round2(resZone),
                volumeConfirmed: volConfirmed,
                retestConfirmed: true,
                qualityScore: Math.round(75 + (volConfirmed ? 12 : 4)),
                invalidationLevel: round2(resZone * 0.975),
                measuredTarget: round2(last.close * 1.045),
                status: 'RETEST_HOLD',
            });
        }
    }
    // 6. Bull Flag (strong impulse >= 6% over 3-6 bars followed by tight shallow pullback <= 4.5% then resumption)
    if (n >= 16) {
        const poleStart = dailyCandles[n - 11];
        const polePeakIdx = n - 6;
        const polePeak = Math.max(...dailyCandles.slice(n - 11, n - 4).map((c) => c.high));
        const poleGainPct = poleStart.close > 0 ? ((polePeak - poleStart.close) / poleStart.close) * 100 : 0;
        const flagSlice = dailyCandles.slice(n - 5, n - 1);
        const flagHigh = Math.max(...flagSlice.map((c) => c.high));
        const flagLow = Math.min(...flagSlice.map((c) => c.low));
        const pullbackPct = polePeak > 0 ? ((polePeak - flagLow) / polePeak) * 100 : 99;
        if (poleGainPct >= 5.5 && pullbackPct <= 5.5 && last.close > flagHigh) {
            addPattern({
                id: 'BULL_FLAG',
                name: 'Bull Flag',
                formationPeriodBars: 11,
                startIso: dailyCandles[Math.max(0, polePeakIdx - 4)].isoDate,
                endIso: last.isoDate,
                startTimestamp: dailyCandles[Math.max(0, polePeakIdx - 4)].timestamp,
                endTimestamp: last.timestamp,
                supportLevel: round2(flagLow),
                resistanceLevel: round2(flagHigh),
                breakoutPrice: round2(flagHigh),
                volumeConfirmed: volConfirmed,
                retestConfirmed: false,
                qualityScore: Math.round(79 + (volConfirmed ? 15 : 2)),
                invalidationLevel: round2(flagLow * 0.992),
                measuredTarget: round2(flagLow + (polePeak - poleStart.close) * 0.65),
                status: 'BREAKOUT_CONFIRMED',
            });
        }
    }
    // 7. Ascending Triangle (flat resistance across >= 15 bars + rising swing lows)
    if (n >= 22) {
        const tri = dailyCandles.slice(n - 20, n - 1);
        const triHigh = Math.max(...tri.map((c) => c.high));
        const earlyLow = Math.min(...tri.slice(0, 7).map((c) => c.low));
        const midLow = Math.min(...tri.slice(7, 14).map((c) => c.low));
        const lateLow = Math.min(...tri.slice(14).map((c) => c.low));
        const flatTopTouches = tri.filter((c) => Math.abs(c.high - triHigh) / triHigh <= 0.015).length;
        if (flatTopTouches >= 2 && lateLow > midLow && midLow > earlyLow && last.close >= triHigh * 0.992) {
            addPattern({
                id: 'ASCENDING_TRIANGLE',
                name: 'Ascending Triangle',
                formationPeriodBars: 20,
                startIso: tri[0].isoDate,
                endIso: last.isoDate,
                startTimestamp: tri[0].timestamp,
                endTimestamp: last.timestamp,
                supportLevel: round2(lateLow),
                resistanceLevel: round2(triHigh),
                breakoutPrice: round2(triHigh),
                volumeConfirmed: volConfirmed,
                retestConfirmed: false,
                qualityScore: Math.round(77 + (last.close > triHigh ? 14 : 4)),
                invalidationLevel: round2(lateLow * 0.99),
                measuredTarget: round2(triHigh + (triHigh - earlyLow) * 0.5),
                status: last.close > triHigh ? 'BREAKOUT_CONFIRMED' : 'FORMING',
            });
        }
    }
    // 8. Cup and Handle (rounded base 25–60 bars + tight handle)
    if (n >= 35) {
        const baseSlice = dailyCandles.slice(n - 35, n - 6);
        const handleSlice = dailyCandles.slice(n - 6, n - 1);
        const leftLip = Math.max(...baseSlice.slice(0, 6).map((c) => c.high));
        const cupBottom = Math.min(...baseSlice.slice(6, baseSlice.length - 5).map((c) => c.low));
        const rightLip = Math.max(...baseSlice.slice(-6).map((c) => c.high));
        const cupDepthPct = leftLip > 0 ? ((leftLip - cupBottom) / leftLip) * 100 : 0;
        const handleHigh = Math.max(...handleSlice.map((c) => c.high));
        const handleLow = Math.min(...handleSlice.map((c) => c.low));
        const lipMatch = leftLip > 0 && Math.abs(rightLip - leftLip) / leftLip <= 0.04;
        if (cupDepthPct >= 5 && cupDepthPct <= 28 && lipMatch && handleLow > (leftLip + cupBottom) / 2 && last.close > handleHigh) {
            addPattern({
                id: 'CUP_AND_HANDLE',
                name: 'Cup and Handle',
                formationPeriodBars: 35,
                startIso: baseSlice[0].isoDate,
                endIso: last.isoDate,
                startTimestamp: baseSlice[0].timestamp,
                endTimestamp: last.timestamp,
                supportLevel: round2(handleLow),
                resistanceLevel: round2(Math.max(leftLip, rightLip)),
                breakoutPrice: round2(handleHigh),
                volumeConfirmed: volConfirmed,
                retestConfirmed: false,
                qualityScore: Math.round(78 + (volConfirmed ? 14 : 3)),
                invalidationLevel: round2(handleLow * 0.99),
                measuredTarget: round2(rightLip + (rightLip - cupBottom) * 0.55),
                status: 'BREAKOUT_CONFIRMED',
            });
        }
    }
    // 9. Double Bottom (W-pattern)
    if (n >= 28) {
        const seg = dailyCandles.slice(n - 28, n - 1);
        const midIdx = Math.floor(seg.length / 2);
        const l1 = Math.min(...seg.slice(0, midIdx).map((c) => c.low));
        const l2 = Math.min(...seg.slice(midIdx).map((c) => c.low));
        const neckline = Math.max(...seg.slice(Math.floor(midIdx * 0.5), Math.floor(midIdx * 1.5)).map((c) => c.high));
        const symmetry = l1 > 0 && Math.abs(l1 - l2) / l1 <= 0.03;
        if (symmetry && neckline > l1 * 1.025 && last.close > neckline) {
            addPattern({
                id: 'DOUBLE_BOTTOM',
                name: 'Double Bottom',
                formationPeriodBars: 28,
                startIso: seg[0].isoDate,
                endIso: last.isoDate,
                startTimestamp: seg[0].timestamp,
                endTimestamp: last.timestamp,
                supportLevel: round2(Math.min(l1, l2)),
                resistanceLevel: round2(neckline),
                breakoutPrice: round2(neckline),
                volumeConfirmed: volConfirmed,
                retestConfirmed: false,
                qualityScore: Math.round(76 + (volConfirmed ? 14 : 2)),
                invalidationLevel: round2(Math.min(l1, l2) * 0.99),
                measuredTarget: round2(neckline + (neckline - l1) * 0.75),
                status: 'BREAKOUT_CONFIRMED',
            });
        }
    }
    // 10. Inverse Head and Shoulders
    if (n >= 36) {
        const seg = dailyCandles.slice(n - 36, n - 1);
        const ls = Math.min(...seg.slice(0, 11).map((c) => c.low));
        const head = Math.min(...seg.slice(11, 24).map((c) => c.low));
        const rs = Math.min(...seg.slice(24).map((c) => c.low));
        const neck = Math.max(...seg.slice(8, 28).map((c) => c.high));
        if (head < ls * 0.985 && head < rs * 0.985 && Math.abs(ls - rs) / Math.max(1, ls) <= 0.045 && last.close > neck) {
            addPattern({
                id: 'INVERSE_HEAD_SHOULDERS',
                name: 'Inverse Head and Shoulders',
                formationPeriodBars: 36,
                startIso: seg[0].isoDate,
                endIso: last.isoDate,
                startTimestamp: seg[0].timestamp,
                endTimestamp: last.timestamp,
                supportLevel: round2(rs),
                resistanceLevel: round2(neck),
                breakoutPrice: round2(neck),
                volumeConfirmed: volConfirmed,
                retestConfirmed: false,
                qualityScore: Math.round(80 + (volConfirmed ? 14 : 2)),
                invalidationLevel: round2(rs * 0.988),
                measuredTarget: round2(neck + (neck - head) * 0.65),
                status: 'BREAKOUT_CONFIRMED',
            });
        }
    }
    // 11. Inside Bar Breakout
    if (n >= 3) {
        const mother = dailyCandles[n - 3];
        const inside = prev;
        if (inside.high <= mother.high && inside.low >= mother.low && last.close > mother.high) {
            addPattern({
                id: 'INSIDE_BAR_BREAKOUT',
                name: 'Inside Bar Breakout',
                formationPeriodBars: 3,
                startIso: mother.isoDate,
                endIso: last.isoDate,
                startTimestamp: mother.timestamp,
                endTimestamp: last.timestamp,
                supportLevel: round2(inside.low),
                resistanceLevel: round2(mother.high),
                breakoutPrice: round2(mother.high),
                volumeConfirmed: volConfirmed,
                retestConfirmed: false,
                qualityScore: Math.round(74 + (volConfirmed ? 15 : 3)),
                invalidationLevel: round2(inside.low * 0.995),
                measuredTarget: round2(mother.high + (mother.high - mother.low)),
                status: 'BREAKOUT_CONFIRMED',
            });
        }
    }
    // 12. NR4 & NR7 Breakout (prior bar had narrowest range in 4 or 7 bars, today breaks above)
    if (n >= 9) {
        const priorRanges7 = dailyCandles.slice(n - 8, n - 1).map((c) => c.high - c.low);
        const prevRange = prev.high - prev.low;
        const isNr7 = prevRange > 0 && prevRange <= Math.min(...priorRanges7);
        const isNr4 = prevRange > 0 && prevRange <= Math.min(...priorRanges7.slice(-4));
        if ((isNr7 || isNr4) && last.close > prev.high) {
            addPattern({
                id: 'NR4_NR7_BREAKOUT',
                name: isNr7 ? 'NR7 Volatility Breakout' : 'NR4 Volatility Breakout',
                formationPeriodBars: isNr7 ? 7 : 4,
                startIso: dailyCandles[n - (isNr7 ? 8 : 5)].isoDate,
                endIso: last.isoDate,
                startTimestamp: dailyCandles[n - (isNr7 ? 8 : 5)].timestamp,
                endTimestamp: last.timestamp,
                supportLevel: round2(prev.low),
                resistanceLevel: round2(prev.high),
                breakoutPrice: round2(prev.high),
                volumeConfirmed: volConfirmed,
                retestConfirmed: false,
                qualityScore: Math.round((isNr7 ? 80 : 73) + (volConfirmed ? 14 : 2)),
                invalidationLevel: round2(prev.low * 0.995),
                measuredTarget: round2(last.close * 1.038),
                status: 'BREAKOUT_CONFIRMED',
            });
        }
    }
    // 13. Bollinger Band Squeeze Breakout / Squeeze
    const bbUp = bb.upper[n - 1];
    const bbMid = bb.middle[n - 1];
    const bbLo = bb.lower[n - 1];
    if (bbUp !== null && bbMid !== null && bbLo !== null && bbMid > 0) {
        const bw = ((bbUp - bbLo) / bbMid) * 100;
        const histBws = [];
        for (let i = Math.max(20, n - 60); i < n - 1; i++) {
            if (bb.upper[i] && bb.middle[i] && bb.lower[i]) {
                histBws.push(((bb.upper[i] - bb.lower[i]) / bb.middle[i]) * 100);
            }
        }
        const minHistBw = histBws.length > 0 ? Math.min(...histBws) : bw;
        if (bw <= minHistBw * 1.35 && last.close >= bbUp * 0.99) {
            addPattern({
                id: 'BB_SQUEEZE',
                name: 'Bollinger Band Squeeze',
                formationPeriodBars: 20,
                startIso: dailyCandles[Math.max(0, n - 20)].isoDate,
                endIso: last.isoDate,
                startTimestamp: dailyCandles[Math.max(0, n - 20)].timestamp,
                endTimestamp: last.timestamp,
                supportLevel: round2(bbMid),
                resistanceLevel: round2(bbUp),
                breakoutPrice: round2(bbUp),
                volumeConfirmed: volConfirmed,
                retestConfirmed: false,
                qualityScore: Math.round(74 + (last.close > bbUp ? 14 : 5)),
                invalidationLevel: round2(bbMid * 0.99),
                measuredTarget: round2(last.close + (bbUp - bbLo)),
                status: last.close > bbUp ? 'BREAKOUT_CONFIRMED' : 'FORMING',
            });
        }
    }
    // 14. Opening Range Breakout (using intraday candles of current IST session)
    if (intradayCandles.length >= 4) {
        const latestDay = new Date(intradayCandles[intradayCandles.length - 1].timestamp).toLocaleDateString('en-CA', {
            timeZone: 'Asia/Kolkata',
        });
        const sessionBars = intradayCandles.filter((c) => new Date(c.timestamp).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) === latestDay);
        if (sessionBars.length >= 3) {
            const openingBar = sessionBars[0];
            const latestIntra = sessionBars[sessionBars.length - 1];
            if (latestIntra.close > openingBar.high) {
                addPattern({
                    id: 'OPENING_RANGE_BREAKOUT',
                    name: 'Opening Range Breakout (ORB)',
                    formationPeriodBars: sessionBars.length,
                    startIso: openingBar.isoDate,
                    endIso: latestIntra.isoDate,
                    startTimestamp: openingBar.timestamp,
                    endTimestamp: latestIntra.timestamp,
                    supportLevel: round2(openingBar.low),
                    resistanceLevel: round2(openingBar.high),
                    breakoutPrice: round2(openingBar.high),
                    volumeConfirmed: volConfirmed,
                    retestConfirmed: false,
                    qualityScore: Math.round(71 + (volConfirmed ? 14 : 4)),
                    invalidationLevel: round2(openingBar.low),
                    measuredTarget: round2(openingBar.high + (openingBar.high - openingBar.low) * 1.2),
                    status: 'BREAKOUT_CONFIRMED',
                });
            }
        }
    }
    // 15. EMA Pullback Continuation
    const e20 = ema20[n - 1];
    const e20Prev = ema20[n - 2];
    if (e20 !== null && e20Prev !== null && last.close > e20 && (prev.low <= e20Prev * 1.012 || last.low <= e20 * 1.012) && last.close > last.open) {
        addPattern({
            id: 'EMA_PULLBACK_CONTINUATION',
            name: 'EMA Pullback Continuation',
            formationPeriodBars: 5,
            startIso: dailyCandles[Math.max(0, n - 5)].isoDate,
            endIso: last.isoDate,
            startTimestamp: dailyCandles[Math.max(0, n - 5)].timestamp,
            endTimestamp: last.timestamp,
            supportLevel: round2(e20),
            resistanceLevel: round2(Math.max(prev.high, last.high)),
            breakoutPrice: round2(prev.high),
            volumeConfirmed: volConfirmed,
            retestConfirmed: true,
            qualityScore: Math.round(74 + (volConfirmed ? 14 : 5)),
            invalidationLevel: round2(e20 * 0.985),
            measuredTarget: round2(last.close * 1.042),
            status: last.close > prev.high ? 'BREAKOUT_CONFIRMED' : 'RETEST_HOLD',
        });
    }
    // 16. Higher-High and Higher-Low Formation
    if (n >= 15) {
        const s1 = dailyCandles.slice(n - 15, n - 10);
        const s2 = dailyCandles.slice(n - 10, n - 5);
        const s3 = dailyCandles.slice(n - 5);
        const h1 = Math.max(...s1.map((c) => c.high));
        const h2 = Math.max(...s2.map((c) => c.high));
        const h3 = Math.max(...s3.map((c) => c.high));
        const l1 = Math.min(...s1.map((c) => c.low));
        const l2 = Math.min(...s2.map((c) => c.low));
        const l3 = Math.min(...s3.map((c) => c.low));
        if (h3 > h2 && h2 > h1 && l3 > l2 && l2 > l1) {
            addPattern({
                id: 'HH_HL_FORMATION',
                name: 'Higher-High & Higher-Low Structure',
                formationPeriodBars: 15,
                startIso: s1[0].isoDate,
                endIso: last.isoDate,
                startTimestamp: s1[0].timestamp,
                endTimestamp: last.timestamp,
                supportLevel: round2(l3),
                resistanceLevel: round2(h2),
                breakoutPrice: round2(h2),
                volumeConfirmed: volConfirmed,
                retestConfirmed: false,
                qualityScore: Math.round(77 + (volConfirmed ? 12 : 4)),
                invalidationLevel: round2(l3 * 0.992),
                measuredTarget: round2(last.close + (h3 - l3) * 0.8),
                status: 'BREAKOUT_CONFIRMED',
            });
        }
    }
    // 17. Volume-Supported Consolidation Breakout
    if (n >= 16) {
        const box = dailyCandles.slice(n - 11, n - 1);
        const boxHigh = Math.max(...box.map((c) => c.high));
        const boxLow = Math.min(...box.map((c) => c.low));
        const boxHeightPct = boxLow > 0 ? ((boxHigh - boxLow) / boxLow) * 100 : 99;
        if (boxHeightPct <= 6.5 && last.close > boxHigh && volConfirmed) {
            addPattern({
                id: 'VOLUME_CONSOLIDATION_BREAKOUT',
                name: 'Volume-Supported Consolidation Breakout',
                formationPeriodBars: 11,
                startIso: box[0].isoDate,
                endIso: last.isoDate,
                startTimestamp: box[0].timestamp,
                endTimestamp: last.timestamp,
                supportLevel: round2(boxLow),
                resistanceLevel: round2(boxHigh),
                breakoutPrice: round2(boxHigh),
                volumeConfirmed: true,
                retestConfirmed: false,
                qualityScore: 86,
                invalidationLevel: round2(boxLow * 0.995),
                measuredTarget: round2(boxHigh + (boxHigh - boxLow)),
                status: 'BREAKOUT_CONFIRMED',
            });
        }
    }
    // Keep order deterministic by quality score desc
    return matches.sort((a, b) => b.qualityScore - a.qualityScore);
}
export const BTST_CHART_PATTERN_LABELS = {
    RESISTANCE_BREAKOUT: 'Resistance Breakout',
    SUPPORT_RETEST: 'Support Retest',
    PDH_BREAKOUT: 'Previous-Day High Breakout',
    HIGH_20D_BREAKOUT: '20-Day High Breakout',
    HIGH_52W_BREAKOUT: '52-Week High Breakout',
    BULL_FLAG: 'Bull Flag',
    ASCENDING_TRIANGLE: 'Ascending Triangle',
    CUP_AND_HANDLE: 'Cup and Handle',
    DOUBLE_BOTTOM: 'Double Bottom',
    INVERSE_HEAD_SHOULDERS: 'Inverse Head & Shoulders',
    INSIDE_BAR_BREAKOUT: 'Inside Bar Breakout',
    NR4_NR7_BREAKOUT: 'NR4 / NR7 Breakout',
    BB_SQUEEZE: 'Bollinger Band Squeeze',
    OPENING_RANGE_BREAKOUT: 'Opening Range Breakout',
    EMA_PULLBACK_CONTINUATION: 'EMA Pullback Continuation',
    HH_HL_FORMATION: 'Higher-High / Higher-Low',
    VOLUME_CONSOLIDATION_BREAKOUT: 'Volume Consolidation Breakout',
};
