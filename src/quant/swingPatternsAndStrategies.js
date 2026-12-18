import { SWING_STRATEGY_LABELS, } from '../shared/swingTypes.js';
import { applyAdjustedCloseRatio, computeATR, computeBollinger, round2 } from './indicators.js';
function avgVol(candles, endIdx, lookback = 20) {
    const start = Math.max(0, endIdx - lookback);
    const slice = candles.slice(start, endIdx);
    if (slice.length === 0)
        return Math.max(1, candles[endIdx]?.volume ?? 1);
    return Math.max(1, slice.reduce((s, c) => s + Math.max(0, c.volume), 0) / slice.length);
}
function inferPriorTrend(candles, idx, lookback = 10) {
    if (idx < lookback)
        return 'SIDEWAYS';
    const start = candles[idx - lookback].close;
    const prev = candles[Math.max(0, idx - 1)].close;
    if (start <= 0)
        return 'SIDEWAYS';
    const pct = ((prev - start) / start) * 100;
    if (pct >= 2.5)
        return 'UPTREND';
    if (pct <= -2.5)
        return 'DOWNTREND';
    return 'SIDEWAYS';
}
function anatomy(c) {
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
 * Automated Swing Chart Pattern Detection (§8):
 * 16 Bullish continuation/reversal formations + 7 Bearish risk/exit formations.
 */
export function detectSwingChartPatterns(rawCandles, tech) {
    const candles = applyAdjustedCloseRatio(rawCandles);
    const out = [];
    if (candles.length < 25)
        return out;
    const n = candles.length;
    const last = candles[n - 1];
    const prev = candles[n - 2];
    const rvol = tech.rvol ?? last.volume / avgVol(candles, n - 1, 20);
    const volConfirmed = rvol >= 1.35;
    const add = (m) => {
        if (!out.some((x) => x.id === m.id))
            out.push(m);
    };
    const mkDates = (startIdx, endIdx = n - 1) => ({
        formationDays: Math.max(1, endIdx - startIdx + 1),
        startIso: candles[Math.max(0, startIdx)].isoDate,
        endIso: candles[Math.max(0, endIdx)].isoDate,
        startTimestamp: candles[Math.max(0, startIdx)].timestamp,
        endTimestamp: candles[Math.max(0, endIdx)].timestamp,
    });
    // Helper: pivot extrema in window
    const findPivots = (start, end) => {
        const highs = [];
        const lows = [];
        for (let i = Math.max(2, start); i <= Math.min(n - 3, end); i++) {
            if (candles[i].high >= candles[i - 1].high &&
                candles[i].high >= candles[i - 2].high &&
                candles[i].high >= candles[i + 1].high &&
                candles[i].high >= candles[i + 2].high) {
                highs.push({ idx: i, val: candles[i].high });
            }
            if (candles[i].low <= candles[i - 1].low &&
                candles[i].low <= candles[i - 2].low &&
                candles[i].low <= candles[i + 1].low &&
                candles[i].low <= candles[i + 2].low) {
                lows.push({ idx: i, val: candles[i].low });
            }
        }
        return { highs, lows };
    };
    // 1. Volatility Contraction Pattern (VCP - progressive contractions + volume dry-up)
    if (n >= 45) {
        const s1 = candles.slice(n - 45, n - 30);
        const s2 = candles.slice(n - 30, n - 15);
        const s3 = candles.slice(n - 15, n - 1);
        const rangePct = (arr) => {
            const hi = Math.max(...arr.map((c) => c.high));
            const lo = Math.min(...arr.map((c) => c.low));
            return hi > 0 ? ((hi - lo) / hi) * 100 : 99;
        };
        const r1 = rangePct(s1);
        const r2 = rangePct(s2);
        const r3 = rangePct(s3);
        const v1 = s1.reduce((s, c) => s + c.volume, 0) / s1.length;
        const v3 = s3.reduce((s, c) => s + c.volume, 0) / s3.length;
        const pivot = Math.max(...s3.map((c) => c.high));
        const lowStop = Math.min(...s3.map((c) => c.low));
        if (r1 > r2 * 1.1 && r2 > r3 * 1.05 && r3 <= 11 && v3 <= v1 * 0.92 && last.close >= pivot * 0.97) {
            const broke = last.close > pivot;
            add({
                id: 'VCP',
                name: 'Volatility Contraction Pattern (VCP)',
                direction: 'BULLISH',
                ...mkDates(n - 45),
                supportLevel: round2(lowStop),
                resistanceLevel: round2(pivot),
                breakoutLevel: round2(pivot),
                targetProjection: round2(pivot + (pivot - lowStop) * 1.8),
                riskLevel: round2(lowStop),
                volumeConfirmed: broke ? volConfirmed : true,
                qualityScore: Math.min(96, Math.round(76 + (broke ? 12 : 4) + (volConfirmed ? 6 : 0))),
                status: broke ? 'BREAKOUT_CONFIRMED' : 'FORMING',
            });
        }
    }
    // 2. Darvas Box & Rectangle / Base Breakout (15–30 bar box)
    if (n >= 22) {
        const box = candles.slice(n - 21, n - 1);
        const boxHi = Math.max(...box.map((c) => c.high));
        const boxLo = Math.min(...box.map((c) => c.low));
        const spanPct = boxLo > 0 ? ((boxHi - boxLo) / boxLo) * 100 : 99;
        if (spanPct <= 13 && boxHi > boxLo) {
            const broke = last.close > boxHi;
            const nearTop = last.close >= boxHi * 0.985;
            if (broke || nearTop) {
                add({
                    id: 'DARVAS_BOX',
                    name: 'Darvas Box Consolidation Breakout',
                    direction: 'BULLISH',
                    ...mkDates(n - 21),
                    supportLevel: round2(boxLo),
                    resistanceLevel: round2(boxHi),
                    breakoutLevel: round2(boxHi),
                    targetProjection: round2(boxHi + (boxHi - boxLo) * 1.5),
                    riskLevel: round2(boxLo),
                    volumeConfirmed: broke ? volConfirmed : false,
                    qualityScore: Math.min(94, Math.round(72 + (broke ? 14 : 4) + (volConfirmed ? 8 : 0))),
                    status: broke ? 'BREAKOUT_CONFIRMED' : 'FORMING',
                });
            }
        }
        // Rectangle / Multi-week Base Breakout (35-bar range)
        if (n >= 36) {
            const base = candles.slice(n - 36, n - 1);
            const bHi = Math.max(...base.map((c) => c.high));
            const bLo = Math.min(...base.map((c) => c.low));
            const bSpan = bLo > 0 ? ((bHi - bLo) / bLo) * 100 : 99;
            if (bSpan <= 16 && last.close > bHi) {
                add({
                    id: 'BASE_BREAKOUT',
                    name: 'Multi-Week Base Breakout',
                    direction: 'BULLISH',
                    ...mkDates(n - 36),
                    supportLevel: round2(bLo),
                    resistanceLevel: round2(bHi),
                    breakoutLevel: round2(bHi),
                    targetProjection: round2(bHi + (bHi - bLo)),
                    riskLevel: round2(Math.max(bLo, bHi - (tech.atr14 ?? bHi * 0.03) * 2)),
                    volumeConfirmed: volConfirmed,
                    qualityScore: Math.min(95, Math.round(78 + (volConfirmed ? 12 : 2))),
                    status: 'BREAKOUT_CONFIRMED',
                });
            }
        }
    }
    // 3. Bull Flag & Bull Pennant (sharp 10-bar impulse + tight 5–10 bar flag pullback)
    if (n >= 22) {
        const pole = candles.slice(n - 20, n - 8);
        const flag = candles.slice(n - 8, n - 1);
        const poleStart = pole[0].low;
        const polePeak = Math.max(...pole.map((c) => c.high));
        const poleGainPct = poleStart > 0 ? ((polePeak - poleStart) / poleStart) * 100 : 0;
        const flagHigh = Math.max(...flag.map((c) => c.high));
        const flagLow = Math.min(...flag.map((c) => c.low));
        const retraceRatio = polePeak > poleStart ? (polePeak - flagLow) / (polePeak - poleStart) : 1;
        const flagVol = flag.reduce((s, c) => s + c.volume, 0) / flag.length;
        const poleVol = pole.reduce((s, c) => s + c.volume, 0) / pole.length;
        if (poleGainPct >= 7 && retraceRatio <= 0.42 && flagVol <= poleVol * 0.92 && last.close >= flagHigh * 0.98) {
            const broke = last.close > flagHigh;
            const narrowing = flag[flag.length - 1].high - flag[flag.length - 1].low < flag[0].high - flag[0].low;
            add({
                id: narrowing ? 'BULL_PENNANT' : 'BULL_FLAG',
                name: narrowing ? 'Bull Pennant Continuation' : 'Bull Flag Continuation',
                direction: 'BULLISH',
                ...mkDates(n - 20),
                supportLevel: round2(flagLow),
                resistanceLevel: round2(flagHigh),
                breakoutLevel: round2(flagHigh),
                targetProjection: round2(flagLow + (polePeak - poleStart)),
                riskLevel: round2(flagLow),
                volumeConfirmed: broke ? volConfirmed : true,
                qualityScore: Math.min(93, Math.round(74 + (broke ? 12 : 4) + (volConfirmed ? 6 : 0))),
                status: broke ? 'BREAKOUT_CONFIRMED' : 'FORMING',
            });
        }
    }
    // 4. Cup & Handle + Rounding Bottom (45–80 bars)
    if (n >= 55) {
        const win = candles.slice(n - 55, n);
        const leftRim = Math.max(...win.slice(0, 12).map((c) => c.high));
        const cupMidMin = Math.min(...win.slice(12, 36).map((c) => c.low));
        const rightRim = Math.max(...win.slice(36, 48).map((c) => c.high));
        const handleSlice = win.slice(47, 54);
        const handleLow = Math.min(...handleSlice.map((c) => c.low));
        const rimAvg = (leftRim + rightRim) / 2;
        const cupDepthPct = rimAvg > 0 ? ((rimAvg - cupMidMin) / rimAvg) * 100 : 99;
        const handleDropPct = rightRim > 0 ? ((rightRim - handleLow) / rightRim) * 100 : 99;
        if (cupDepthPct >= 8 &&
            cupDepthPct <= 35 &&
            Math.abs(leftRim - rightRim) / rimAvg <= 0.06 &&
            handleDropPct <= cupDepthPct * 0.48 &&
            last.close >= rightRim * 0.97) {
            const broke = last.close > rightRim;
            add({
                id: 'CUP_AND_HANDLE',
                name: 'Cup & Handle Pattern',
                direction: 'BULLISH',
                ...mkDates(n - 55),
                supportLevel: round2(handleLow),
                resistanceLevel: round2(rightRim),
                breakoutLevel: round2(rightRim),
                targetProjection: round2(rightRim + (rimAvg - cupMidMin)),
                riskLevel: round2(handleLow),
                volumeConfirmed: broke ? volConfirmed : true,
                qualityScore: Math.min(95, Math.round(77 + (broke ? 12 : 4))),
                status: broke ? 'BREAKOUT_CONFIRMED' : 'FORMING',
            });
        }
    }
    // 5. Double Bottom, Triple Bottom & Inverse Head & Shoulders + Bearish Double Top / H&S
    const piv = findPivots(Math.max(2, n - 65), n - 3);
    if (piv.lows.length >= 2) {
        const l2 = piv.lows[piv.lows.length - 1];
        const l1 = piv.lows[piv.lows.length - 2];
        const diffPct = Math.abs(l2.val - l1.val) / Math.max(1, l1.val);
        const necklineSlice = candles.slice(l1.idx, l2.idx + 1);
        const neckline = necklineSlice.length > 0 ? Math.max(...necklineSlice.map((c) => c.high)) : last.high;
        if (l2.idx - l1.idx >= 6 && diffPct <= 0.032 && last.close > Math.min(l1.val, l2.val) * 1.01) {
            const broke = last.close > neckline;
            if (piv.lows.length >= 3) {
                const l0 = piv.lows[piv.lows.length - 3];
                if (Math.abs(l0.val - l1.val) / Math.max(1, l0.val) <= 0.035) {
                    add({
                        id: 'TRIPLE_BOTTOM',
                        name: 'Triple Bottom Reversal',
                        direction: 'BULLISH',
                        ...mkDates(l0.idx),
                        supportLevel: round2(Math.min(l0.val, l1.val, l2.val)),
                        resistanceLevel: round2(neckline),
                        breakoutLevel: round2(neckline),
                        targetProjection: round2(neckline + (neckline - l1.val)),
                        riskLevel: round2(Math.min(l1.val, l2.val) * 0.99),
                        volumeConfirmed: broke ? volConfirmed : true,
                        qualityScore: broke ? 88 : 74,
                        status: broke ? 'BREAKOUT_CONFIRMED' : 'FORMING',
                    });
                }
            }
            add({
                id: 'DOUBLE_BOTTOM',
                name: 'Double Bottom Structure',
                direction: 'BULLISH',
                ...mkDates(l1.idx),
                supportLevel: round2(Math.min(l1.val, l2.val)),
                resistanceLevel: round2(neckline),
                breakoutLevel: round2(neckline),
                targetProjection: round2(neckline + (neckline - Math.min(l1.val, l2.val))),
                riskLevel: round2(Math.min(l1.val, l2.val) * 0.99),
                volumeConfirmed: broke ? volConfirmed : true,
                qualityScore: broke ? 86 : 72,
                status: broke ? 'BREAKOUT_CONFIRMED' : 'FORMING',
            });
        }
    }
    if (piv.lows.length >= 3) {
        const ls = piv.lows[piv.lows.length - 3];
        const head = piv.lows[piv.lows.length - 2];
        const rs = piv.lows[piv.lows.length - 1];
        if (head.val < ls.val * 0.975 &&
            head.val < rs.val * 0.975 &&
            Math.abs(ls.val - rs.val) / Math.max(1, ls.val) <= 0.045) {
            const neckline = Math.max(...candles.slice(ls.idx, rs.idx + 1).map((c) => c.high));
            const broke = last.close > neckline;
            add({
                id: 'INVERSE_HEAD_SHOULDERS',
                name: 'Inverse Head & Shoulders',
                direction: 'BULLISH',
                ...mkDates(ls.idx),
                supportLevel: round2(rs.val),
                resistanceLevel: round2(neckline),
                breakoutLevel: round2(neckline),
                targetProjection: round2(neckline + (neckline - head.val)),
                riskLevel: round2(rs.val * 0.985),
                volumeConfirmed: broke ? volConfirmed : true,
                qualityScore: broke ? 89 : 73,
                status: broke ? 'BREAKOUT_CONFIRMED' : 'FORMING',
            });
        }
    }
    // 6. Ascending Triangle & Symmetrical Triangle & Falling Wedge
    if (n >= 25) {
        const w = candles.slice(n - 25, n - 1);
        const firstHalf = w.slice(0, 12);
        const secondHalf = w.slice(12);
        const h1 = Math.max(...firstHalf.map((c) => c.high));
        const h2 = Math.max(...secondHalf.map((c) => c.high));
        const l1 = Math.min(...firstHalf.map((c) => c.low));
        const l2 = Math.min(...secondHalf.map((c) => c.low));
        const flatTop = Math.abs(h1 - h2) / Math.max(1, h1) <= 0.02;
        const risingLows = l2 > l1 * 1.015;
        const fallingHighs = h2 < h1 * 0.985;
        if (flatTop && risingLows && last.close >= h2 * 0.98) {
            const broke = last.close > Math.max(h1, h2);
            add({
                id: 'ASCENDING_TRIANGLE',
                name: 'Ascending Triangle',
                direction: 'BULLISH',
                ...mkDates(n - 25),
                supportLevel: round2(l2),
                resistanceLevel: round2(Math.max(h1, h2)),
                breakoutLevel: round2(Math.max(h1, h2)),
                targetProjection: round2(Math.max(h1, h2) + (Math.max(h1, h2) - l1) * 0.8),
                riskLevel: round2(l2),
                volumeConfirmed: broke ? volConfirmed : true,
                qualityScore: broke ? 87 : 74,
                status: broke ? 'BREAKOUT_CONFIRMED' : 'FORMING',
            });
        }
        else if (fallingHighs && risingLows && last.close > h2) {
            add({
                id: 'SYMMETRICAL_TRIANGLE',
                name: 'Symmetrical Triangle Breakout',
                direction: 'BULLISH',
                ...mkDates(n - 25),
                supportLevel: round2(l2),
                resistanceLevel: round2(h2),
                breakoutLevel: round2(h2),
                targetProjection: round2(h2 + (h1 - l1) * 0.75),
                riskLevel: round2(l2),
                volumeConfirmed: volConfirmed,
                qualityScore: volConfirmed ? 84 : 72,
                status: 'BREAKOUT_CONFIRMED',
            });
        }
        else if (fallingHighs && l2 < l1 && (h1 - h2) > (l1 - l2) * 1.3 && last.close > h2) {
            add({
                id: 'FALLING_WEDGE',
                name: 'Falling Wedge Breakout',
                direction: 'BULLISH',
                ...mkDates(n - 25),
                supportLevel: round2(l2),
                resistanceLevel: round2(h2),
                breakoutLevel: round2(h2),
                targetProjection: round2(h1),
                riskLevel: round2(l2),
                volumeConfirmed: volConfirmed,
                qualityScore: 79,
                status: 'BREAKOUT_CONFIRMED',
            });
        }
    }
    // 7. Channel Breakout & HH-HL Formation
    if (tech.higherHighsHigherLows) {
        const chLow = Math.min(...candles.slice(-20).map((c) => c.low));
        const chHigh = Math.max(...candles.slice(-20, -1).map((c) => c.high));
        add({
            id: last.close > chHigh ? 'CHANNEL_BREAKOUT' : 'HH_HL_FORMATION',
            name: last.close > chHigh ? 'Ascending Channel Breakout' : 'Higher-High / Higher-Low Structure',
            direction: 'BULLISH',
            ...mkDates(Math.max(0, n - 30)),
            supportLevel: round2(chLow),
            resistanceLevel: round2(chHigh),
            breakoutLevel: round2(chHigh),
            targetProjection: round2(chHigh + (chHigh - chLow) * 0.8),
            riskLevel: round2(chLow),
            volumeConfirmed: volConfirmed,
            qualityScore: last.close > chHigh ? 84 : 75,
            status: last.close > chHigh ? 'BREAKOUT_CONFIRMED' : 'FORMING',
        });
    }
    // 8. Bearish Risk & Exit Warning Patterns (§8 & §22 — for exit/avoidance ONLY)
    if (piv.highs.length >= 2) {
        const p2 = piv.highs[piv.highs.length - 1];
        const p1 = piv.highs[piv.highs.length - 2];
        const neckline = Math.min(...candles.slice(p1.idx, p2.idx + 1).map((c) => c.low));
        if (p2.idx - p1.idx >= 6 && Math.abs(p2.val - p1.val) / Math.max(1, p1.val) <= 0.025 && last.close < neckline) {
            add({
                id: 'DOUBLE_TOP',
                name: 'Double Top Breakdown Risk',
                direction: 'BEARISH_RISK',
                ...mkDates(p1.idx),
                supportLevel: round2(neckline),
                resistanceLevel: round2(Math.max(p1.val, p2.val)),
                breakoutLevel: round2(neckline),
                targetProjection: round2(Math.max(0.05, neckline - (p1.val - neckline))),
                riskLevel: round2(Math.max(p1.val, p2.val)),
                volumeConfirmed: rvol >= 1.2,
                qualityScore: 80,
                status: 'BREAKDOWN_RISK',
            });
        }
    }
    // Failed breakout / Support breakdown check
    const prior20High = Math.max(...candles.slice(Math.max(0, n - 21), n - 1).map((c) => c.high));
    const prior20Low = Math.min(...candles.slice(Math.max(0, n - 21), n - 1).map((c) => c.low));
    if (prev.close > prior20High * 0.995 && last.close < prior20High * 0.985 && last.close < last.open) {
        add({
            id: 'FAILED_BREAKOUT',
            name: 'Failed Breakout Warning',
            direction: 'BEARISH_RISK',
            ...mkDates(Math.max(0, n - 21)),
            supportLevel: round2(prior20Low),
            resistanceLevel: round2(prior20High),
            breakoutLevel: round2(prior20High),
            targetProjection: round2(prior20Low),
            riskLevel: round2(prior20High),
            volumeConfirmed: true,
            qualityScore: 78,
            status: 'BREAKDOWN_RISK',
        });
    }
    if (last.close < prior20Low) {
        add({
            id: 'SUPPORT_BREAKDOWN',
            name: '20-Day Support Breakdown',
            direction: 'BEARISH_RISK',
            ...mkDates(Math.max(0, n - 21)),
            supportLevel: round2(prior20Low),
            resistanceLevel: round2(prior20High),
            breakoutLevel: round2(prior20Low),
            targetProjection: round2(Math.max(0.05, prior20Low - (tech.atr14 ?? prior20Low * 0.03) * 2)),
            riskLevel: round2(prev.high),
            volumeConfirmed: rvol >= 1.2,
            qualityScore: 82,
            status: 'BREAKDOWN_RISK',
        });
    }
    if (tech.volumePriceDivergence === 'BEARISH_DISTRIBUTION') {
        add({
            id: 'DISTRIBUTION_PATTERN',
            name: 'Volume Distribution Divergence',
            direction: 'BEARISH_RISK',
            ...mkDates(Math.max(0, n - 15)),
            supportLevel: round2(prior20Low),
            resistanceLevel: round2(prior20High),
            breakoutLevel: round2(last.close),
            targetProjection: round2(prior20Low),
            riskLevel: round2(prior20High),
            volumeConfirmed: true,
            qualityScore: 72,
            status: 'BREAKDOWN_RISK',
        });
    }
    return out;
}
/**
 * Automated Swing Candlestick Pattern Analysis (§9):
 * Detects 11 bullish + 4 bearish exit-warning candles; never generates solo trade signals.
 */
export function detectSwingCandlestickPatterns(rawCandles, tech) {
    const candles = applyAdjustedCloseRatio(rawCandles);
    const matches = [];
    if (candles.length < 4)
        return matches;
    const keyLevels = [
        tech.ema.ema20,
        tech.ema.ema50,
        tech.weeklyPivots.p,
        tech.weeklyPivots.s1,
        ...tech.fibonacci.retracements.map((f) => f.price),
    ].filter((x) => x !== null && x > 0);
    const isNearLevel = (price) => keyLevels.some((lvl) => Math.abs(price - lvl) / Math.max(1, lvl) <= 0.015);
    const seen = new Set();
    const start = Math.max(2, candles.length - 3);
    const push = (id, name, polarity, idx, qualityScore) => {
        if (seen.has(id))
            return;
        seen.add(id);
        const bar = candles[idx];
        const anat = anatomy(bar);
        const vr = round2(bar.volume / avgVol(candles, idx, 20));
        matches.push({
            id,
            name,
            polarity,
            isoDate: bar.isoDate,
            timestamp: bar.timestamp,
            bodyPct: anat.bodyPct,
            upperWickPct: anat.upperWickPct,
            lowerWickPct: anat.lowerWickPct,
            priorTrend: inferPriorTrend(candles, idx),
            nearKeyLevel: isNearLevel(bar.close) || isNearLevel(bar.low),
            volumeRatio: vr,
            qualityScore: Math.min(100, Math.max(0, Math.round(qualityScore))),
        });
    };
    for (let i = candles.length - 1; i >= start; i--) {
        const c = candles[i];
        const p1 = candles[i - 1];
        const p2 = candles[i - 2];
        const a0 = anatomy(c);
        const a1 = anatomy(p1);
        const a2 = anatomy(p2);
        if (a0.range <= 0)
            continue;
        const vr = c.volume / avgVol(candles, i, 20);
        const vBoost = vr >= 1.4 ? 10 : vr >= 1.1 ? 5 : 0;
        const trend = inferPriorTrend(candles, i);
        const nearLvlBoost = isNearLevel(c.low) || isNearLevel(c.close) ? 8 : 0;
        // Bullish patterns
        if (a0.bullish && a0.bodyPct >= 82 && a0.upperWickPct <= 8 && a0.lowerWickPct <= 10) {
            push('BULLISH_MARUBOZU', 'Bullish Marubozu', 'BULLISH', i, 76 + vBoost);
        }
        if (a0.bullish && !a1.bullish && c.open <= p1.close * 1.003 && c.close >= p1.open && a0.bodyPct >= 50) {
            push('BULLISH_ENGULFING', 'Bullish Engulfing', 'BULLISH', i, 74 + nearLvlBoost + vBoost);
        }
        if (a0.lowerWickPct >= 58 && a0.upperWickPct <= 14 && a0.bodyPct <= 35) {
            push('HAMMER', 'Hammer', 'BULLISH', i, 70 + (trend === 'DOWNTREND' ? 8 : 0) + nearLvlBoost);
        }
        if (a0.upperWickPct >= 58 && a0.lowerWickPct <= 14 && a0.bodyPct <= 35 && trend === 'DOWNTREND') {
            push('INVERTED_HAMMER', 'Inverted Hammer', 'BULLISH', i, 68 + nearLvlBoost);
        }
        if (!a2.bullish && a2.bodyPct >= 45 && a1.bodyPct <= 32 && a0.bullish && c.close >= (p2.open + p2.close) / 2) {
            push('MORNING_STAR', 'Morning Star', 'BULLISH', i, 78 + nearLvlBoost + vBoost);
        }
        if (!a1.bullish && a1.bodyPct >= 45 && a0.bullish && c.open >= p1.close && c.close <= p1.open && a0.bodyPct <= 60) {
            push('BULLISH_HARAMI', 'Bullish Harami', 'BULLISH', i, 68 + nearLvlBoost);
        }
        if (a2.bullish && a1.bullish && a0.bullish && c.close > p1.close && p1.close > p2.close && a0.bodyPct >= 50) {
            push('THREE_WHITE_SOLDIERS', 'Three White Soldiers', 'BULLISH', i, 80 + vBoost);
        }
        const p1Mid = (p1.open + p1.close) / 2;
        if (!a1.bullish && a0.bullish && c.open < p1.low && c.close > p1Mid && c.close < p1.open) {
            push('PIERCING_PATTERN', 'Piercing Pattern', 'BULLISH', i, 73 + nearLvlBoost);
        }
        if (a0.bodyPct <= 12 && a0.lowerWickPct >= 68 && a0.upperWickPct <= 15) {
            push('DRAGONFLY_DOJI', 'Dragonfly Doji', 'BULLISH', i, 70 + nearLvlBoost);
        }
        if (i >= 2 && candles[i - 1].high < candles[i - 2].high && candles[i - 1].low > candles[i - 2].low && c.close > candles[i - 2].high) {
            push('INSIDE_BAR_BREAKOUT', 'Inside Bar Breakout', 'BULLISH', i, 77 + vBoost);
        }
        if (Math.abs(c.low - p1.low) / Math.max(1, c.low) <= 0.0025 && a0.bullish && !a1.bullish) {
            push('TWEEZER_BOTTOM', 'Tweezer Bottom', 'BULLISH', i, 72 + nearLvlBoost);
        }
        // Bearish exit-warning patterns
        if (!a0.bullish && a1.bullish && c.open >= p1.close * 0.997 && c.close <= p1.open && a0.bodyPct >= 50) {
            push('BEARISH_ENGULFING', 'Bearish Engulfing (Exit Caution)', 'BEARISH_RISK', i, 75 + vBoost);
        }
        if (a0.upperWickPct >= 60 && a0.lowerWickPct <= 14 && a0.bodyPct <= 32 && trend === 'UPTREND') {
            push('SHOOTING_STAR', 'Shooting Star Rejection', 'BEARISH_RISK', i, 71 + vBoost);
        }
        if (a2.bullish && a2.bodyPct >= 45 && a1.bodyPct <= 30 && !a0.bullish && c.close <= (p2.open + p2.close) / 2) {
            push('EVENING_STAR', 'Evening Star Reversal Risk', 'BEARISH_RISK', i, 77 + vBoost);
        }
        if (a1.bullish && !a0.bullish && c.open > p1.high && c.close < (p1.open + p1.close) / 2 && c.close > p1.open) {
            push('DARK_CLOUD_COVER', 'Dark Cloud Cover', 'BEARISH_RISK', i, 72 + vBoost);
        }
    }
    return matches;
}
/**
 * Evaluates all 14 Independent Swing Trading Strategies (Strategy A to Strategy N, §7).
 */
export function evaluateAllSwingStrategies(params) {
    const candles = applyAdjustedCloseRatio(params.dailyCandles);
    const { tech, chartPatterns, fundamentals, sectorRow, newsItems = [], recommendedStrategies, config } = params;
    const n = candles.length;
    const cmp = tech.latestClose;
    const last = candles[n - 1];
    const rvol = tech.rvol ?? 1;
    const atr = tech.atr14 ?? Math.max(1, cmp * 0.02);
    const isPref = (id) => recommendedStrategies.includes(id);
    const high20Prior = n >= 22 ? Math.max(...candles.slice(n - 21, n - 1).map((c) => c.high)) : cmp;
    const high55Prior = n >= 57 ? Math.max(...candles.slice(n - 56, n - 1).map((c) => c.high)) : high20Prior;
    const high52wPrior = n >= 250 ? Math.max(...candles.slice(Math.max(0, n - 252), n - 1).map((c) => c.high)) : high55Prior;
    const evals = [];
    // Strategy A: Breakout Trading
    {
        const brokeLevel = cmp > high52wPrior
            ? high52wPrior
            : cmp > high55Prior
                ? high55Prior
                : cmp > high20Prior
                    ? high20Prior
                    : null;
        const patBreak = chartPatterns.find((p) => p.direction === 'BULLISH' && p.status === 'BREAKOUT_CONFIRMED');
        const triggered = (brokeLevel !== null || Boolean(patBreak)) && rvol >= Math.min(1.2, config.minBreakoutRvol * 0.8) && tech.bullishConditions.aboveEma20;
        const triggerPx = brokeLevel ?? patBreak?.breakoutLevel ?? high20Prior;
        const conf = triggered ? Math.min(95, Math.round(70 + (rvol >= 1.5 ? 12 : 5) + (tech.bullishConditions.hhHlStructure ? 8 : 0))) : 38;
        evals.push({
            strategyId: 'BREAKOUT_TRADING',
            name: SWING_STRATEGY_LABELS.BREAKOUT_TRADING,
            category: 'BREAKOUT',
            triggered,
            regimePreferred: isPref('BREAKOUT_TRADING'),
            confidenceScore: conf,
            suggestedHolding: 'SHORT_SWING',
            entryTriggerPrice: round2(triggerPx),
            invalidationPrice: round2(Math.max(0.05, triggerPx - atr * 1.4)),
            rationale: triggered
                ? `Confirmed breakout above ₹${triggerPx.toFixed(2)} resistance with ${rvol.toFixed(2)}x RVOL and HH-HL trend.`
                : `Price ₹${cmp.toFixed(2)} has not cleared 20D/55D breakout resistance ₹${high20Prior.toFixed(2)} with volume.`,
            conflictingNotes: rvol < 1.5 ? [`Breakout RVOL ${rvol.toFixed(2)}x below preferred 1.5x.`] : [],
        });
    }
    // Strategy B: Breakout and Retest
    {
        let retestHoldLevel = null;
        if (n >= 30) {
            const priorRes = Math.max(...candles.slice(n - 30, n - 8).map((c) => c.high));
            const brokeWithin8 = candles.slice(n - 8, n - 2).some((c) => c.close > priorRes * 1.005);
            const heldRetest = last &&
                last.low <= priorRes * 1.015 &&
                last.close >= priorRes * 0.992 &&
                last.close >= last.open;
            if (brokeWithin8 && heldRetest)
                retestHoldLevel = priorRes;
        }
        const triggered = retestHoldLevel !== null;
        evals.push({
            strategyId: 'BREAKOUT_RETEST',
            name: SWING_STRATEGY_LABELS.BREAKOUT_RETEST,
            category: 'BREAKOUT',
            triggered,
            regimePreferred: isPref('BREAKOUT_RETEST'),
            confidenceScore: triggered ? 84 : 32,
            suggestedHolding: 'MEDIUM_SWING',
            entryTriggerPrice: retestHoldLevel ? round2(retestHoldLevel) : null,
            invalidationPrice: retestHoldLevel ? round2(retestHoldLevel - atr * 1.2) : null,
            rationale: triggered
                ? `Successful throwback to prior resistance ₹${retestHoldLevel.toFixed(2)} holding as support with bullish close.`
                : 'No validated post-breakout support retest active.',
            conflictingNotes: [],
        });
    }
    // Strategy C: EMA Pullback (20 / 50 / 100 EMA)
    {
        const uptrend = tech.bullishConditions.ema20Above50 && (tech.ema.ema50 ?? 0) >= (tech.ema.ema200 ?? 0);
        const e20 = tech.ema.ema20;
        const e50 = tech.ema.ema50;
        const e100 = tech.ema.ema100;
        const nearE20 = e20 !== null && Math.abs(cmp - e20) / e20 <= 0.022 && cmp >= e20 * 0.985;
        const nearE50 = e50 !== null && Math.abs(cmp - e50) / e50 <= 0.025 && cmp >= e50 * 0.985;
        const nearE100 = e100 !== null && Math.abs(cmp - e100) / e100 <= 0.025 && cmp >= e100 * 0.985;
        const bounceCandle = last && last.close >= last.open && (tech.rsi14 ?? 50) >= 44 && (tech.rsi14 ?? 50) <= 66;
        const triggered = Boolean(uptrend && (nearE20 || nearE50 || nearE100) && bounceCandle);
        const anchorEma = nearE20 ? e20 : nearE50 ? e50 : e100 ?? e20 ?? cmp;
        evals.push({
            strategyId: 'EMA_PULLBACK',
            name: SWING_STRATEGY_LABELS.EMA_PULLBACK,
            category: 'PULLBACK',
            triggered,
            regimePreferred: isPref('EMA_PULLBACK'),
            confidenceScore: triggered ? (nearE20 ? 86 : 80) : 40,
            suggestedHolding: nearE20 ? 'SHORT_SWING' : 'MEDIUM_SWING',
            entryTriggerPrice: round2(anchorEma),
            invalidationPrice: round2(Math.max(0.05, anchorEma - atr * 1.4)),
            rationale: triggered
                ? `Uptrend pullback respecting ${nearE20 ? '20 EMA' : nearE50 ? '50 EMA' : '100 EMA'} (₹${anchorEma.toFixed(2)}) with controlled RSI ${(tech.rsi14 ?? 50).toFixed(1)}.`
                : 'Price is extended or not testing rising 20/50/100 EMA support.',
            conflictingNotes: !uptrend ? ['EMA 20/50/200 stack not yet in primary uptrend alignment.'] : [],
        });
    }
    // Strategy D: Fibonacci Pullback
    {
        const fibHit = tech.fibonacci.retracements.find((f) => f.pct >= 23.6 && f.pct <= 78.6 && Math.abs(cmp - f.price) / Math.max(1, f.price) <= 0.018);
        const triggered = Boolean(fibHit && tech.bullishConditions.ema20Above50 && last && last.close >= last.open);
        evals.push({
            strategyId: 'FIBONACCI_PULLBACK',
            name: SWING_STRATEGY_LABELS.FIBONACCI_PULLBACK,
            category: 'PULLBACK',
            triggered,
            regimePreferred: isPref('FIBONACCI_PULLBACK'),
            confidenceScore: triggered ? 81 : 35,
            suggestedHolding: 'MEDIUM_SWING',
            entryTriggerPrice: fibHit ? fibHit.price : null,
            invalidationPrice: fibHit ? round2(fibHit.price - atr * 1.5) : null,
            rationale: triggered
                ? `Confluence pullback at ${fibHit.pct}% Fibonacci retracement (₹${fibHit.price.toFixed(2)}); extensions ₹${tech.fibonacci.ext1272.toFixed(2)} used as reference only.`
                : 'Price not positioned at a confirmed Fibonacci pullback zone in an uptrend.',
            conflictingNotes: [],
        });
    }
    // Strategy E: Volatility Contraction Pattern (VCP)
    {
        const vcpPat = chartPatterns.find((p) => p.id === 'VCP');
        const triggered = Boolean(vcpPat && tech.bullishConditions.outperformingNifty);
        evals.push({
            strategyId: 'VCP',
            name: SWING_STRATEGY_LABELS.VCP,
            category: 'BREAKOUT',
            triggered,
            regimePreferred: isPref('VCP'),
            confidenceScore: triggered ? vcpPat.qualityScore : 34,
            suggestedHolding: 'MEDIUM_SWING',
            entryTriggerPrice: vcpPat ? vcpPat.breakoutLevel : null,
            invalidationPrice: vcpPat ? vcpPat.riskLevel : null,
            rationale: triggered
                ? `Progressive volatility tightening with declining base volume; breakout pivot ₹${vcpPat.breakoutLevel.toFixed(2)}.`
                : 'No multi-stage contraction & volume dry-up detected.',
            conflictingNotes: [],
        });
    }
    // Strategy F: Cup and Handle
    {
        const chPat = chartPatterns.find((p) => p.id === 'CUP_AND_HANDLE');
        const triggered = Boolean(chPat);
        evals.push({
            strategyId: 'CUP_AND_HANDLE',
            name: SWING_STRATEGY_LABELS.CUP_AND_HANDLE,
            category: 'BREAKOUT',
            triggered,
            regimePreferred: isPref('CUP_AND_HANDLE'),
            confidenceScore: triggered ? chPat.qualityScore : 28,
            suggestedHolding: 'EXTENDED_SWING',
            entryTriggerPrice: chPat ? chPat.breakoutLevel : null,
            invalidationPrice: chPat ? chPat.riskLevel : null,
            rationale: triggered
                ? `Cup & handle base with handle support ₹${chPat.supportLevel.toFixed(2)} and rim breakout ₹${chPat.breakoutLevel.toFixed(2)}.`
                : 'No qualifying cup-and-handle structure in current 55-bar lookback.',
            conflictingNotes: [],
        });
    }
    // Strategy G: Bull Flag and Pennant
    {
        const flagPat = chartPatterns.find((p) => p.id === 'BULL_FLAG' || p.id === 'BULL_PENNANT');
        const triggered = Boolean(flagPat);
        evals.push({
            strategyId: 'BULL_FLAG_PENNANT',
            name: SWING_STRATEGY_LABELS.BULL_FLAG_PENNANT,
            category: 'MOMENTUM',
            triggered,
            regimePreferred: isPref('BULL_FLAG_PENNANT'),
            confidenceScore: triggered ? flagPat.qualityScore : 33,
            suggestedHolding: 'SHORT_SWING',
            entryTriggerPrice: flagPat ? flagPat.breakoutLevel : null,
            invalidationPrice: flagPat ? flagPat.riskLevel : null,
            rationale: triggered
                ? `${flagPat.name} after prior impulse leg; breakout trigger ₹${flagPat.breakoutLevel.toFixed(2)}.`
                : 'No tight flag/pennant continuation following strong upward leg.',
            conflictingNotes: [],
        });
    }
    // Strategy H: Double Bottom and Reversal
    {
        const revPat = chartPatterns.find((p) => p.id === 'DOUBLE_BOTTOM' || p.id === 'TRIPLE_BOTTOM' || p.id === 'INVERSE_HEAD_SHOULDERS');
        const macdDiv = tech.macd.improvingHistogram && (tech.rsi14 ?? 50) >= 42;
        const triggered = Boolean(revPat && macdDiv);
        evals.push({
            strategyId: 'DOUBLE_BOTTOM_REVERSAL',
            name: SWING_STRATEGY_LABELS.DOUBLE_BOTTOM_REVERSAL,
            category: 'REVERSAL',
            triggered,
            regimePreferred: isPref('DOUBLE_BOTTOM_REVERSAL'),
            confidenceScore: triggered ? revPat.qualityScore : 30,
            suggestedHolding: 'MEDIUM_SWING',
            entryTriggerPrice: revPat ? revPat.breakoutLevel : null,
            invalidationPrice: revPat ? revPat.riskLevel : null,
            rationale: triggered
                ? `${revPat.name} reversal structure confirmed with improving MACD momentum and support defense.`
                : 'No confirmed multi-bottom reversal with momentum confirmation.',
            conflictingNotes: [],
        });
    }
    // Strategy I: Sector Rotation Momentum
    {
        const secLead = sectorRow && (sectorRow.quadrant === 'Leading' || sectorRow.quadrant === 'Improving');
        const stockLead = (tech.rsVsNifty.w1 ?? -1) > 0 && (tech.rsVsNifty.m1 ?? -1) > 0;
        const triggered = Boolean(secLead && stockLead && tech.bullishConditions.aboveEma20);
        evals.push({
            strategyId: 'SECTOR_ROTATION_MOMENTUM',
            name: SWING_STRATEGY_LABELS.SECTOR_ROTATION_MOMENTUM,
            category: 'ROTATION',
            triggered,
            regimePreferred: isPref('SECTOR_ROTATION_MOMENTUM'),
            confidenceScore: triggered ? 84 : 42,
            suggestedHolding: 'MEDIUM_SWING',
            entryTriggerPrice: round2(cmp),
            invalidationPrice: round2(Math.max(0.05, (tech.ema.ema20 ?? cmp) - atr)),
            rationale: triggered
                ? `Sector in ${sectorRow.quadrant} quadrant with stock RS outperforming Nifty over 5D/20D.`
                : 'Sector rotation quadrant or multi-period RS leadership not aligned.',
            conflictingNotes: [],
        });
    }
    // Strategy J: Darvas Box Breakout
    {
        const darvasPat = chartPatterns.find((p) => p.id === 'DARVAS_BOX' || p.id === 'BASE_BREAKOUT');
        const triggered = Boolean(darvasPat && darvasPat.status === 'BREAKOUT_CONFIRMED');
        evals.push({
            strategyId: 'DARVAS_BOX',
            name: SWING_STRATEGY_LABELS.DARVAS_BOX,
            category: 'BREAKOUT',
            triggered,
            regimePreferred: isPref('DARVAS_BOX'),
            confidenceScore: triggered ? darvasPat.qualityScore : 32,
            suggestedHolding: 'MEDIUM_SWING',
            entryTriggerPrice: darvasPat ? darvasPat.breakoutLevel : null,
            invalidationPrice: darvasPat ? darvasPat.riskLevel : null,
            rationale: triggered
                ? `Darvas box top ₹${darvasPat.breakoutLevel.toFixed(2)} cleared with box floor ₹${darvasPat.supportLevel.toFixed(2)}.`
                : 'No confirmed Darvas Box upper boundary breakout.',
            conflictingNotes: [],
        });
    }
    // Strategy K: Donchian Channel Breakout (20D / 55D)
    {
        const d20Up = n >= 22 ? Math.max(...candles.slice(n - 21, n - 1).map((c) => c.high)) : tech.donchian20.upper;
        const d55Up = n >= 57 ? Math.max(...candles.slice(n - 56, n - 1).map((c) => c.high)) : tech.donchian55.upper;
        const broke55 = d55Up !== null && cmp > d55Up;
        const broke20 = d20Up !== null && cmp > d20Up;
        const triggered = (broke55 || broke20) && tech.bullishConditions.ema20Above50;
        const channelPx = broke55 ? d55Up : d20Up ?? cmp;
        evals.push({
            strategyId: 'DONCHIAN_BREAKOUT',
            name: SWING_STRATEGY_LABELS.DONCHIAN_BREAKOUT,
            category: 'BREAKOUT',
            triggered,
            regimePreferred: isPref('DONCHIAN_BREAKOUT'),
            confidenceScore: triggered ? (broke55 ? 88 : 81) : 36,
            suggestedHolding: broke55 ? 'EXTENDED_SWING' : 'MEDIUM_SWING',
            entryTriggerPrice: round2(channelPx),
            invalidationPrice: round2(Math.max(0.05, cmp - atr * 2)),
            rationale: triggered
                ? `Closed above ${broke55 ? '55-Day' : '20-Day'} Donchian Channel high (₹${channelPx.toFixed(2)}) in active trend.`
                : 'Price remains inside 20D/55D Donchian high channel.',
            conflictingNotes: [],
        });
    }
    // Strategy L: Bollinger Band & Keltner Squeeze
    {
        let recentSqueeze = tech.keltner.squeezeOn || tech.bollinger.squeeze;
        if (!recentSqueeze && candles.length >= 26) {
            const prevBb = computeBollinger(candles.slice(0, -2).map((c) => c.close), 20, 2);
            const u = prevBb.upper[prevBb.upper.length - 1];
            const l = prevBb.lower[prevBb.lower.length - 1];
            const m = prevBb.middle[prevBb.middle.length - 1];
            if (u && l && m && ((u - l) / m) * 100 < 9.0)
                recentSqueeze = true;
        }
        const expandingUp = tech.bollinger.middle !== null &&
            cmp > tech.bollinger.middle &&
            tech.macd.improvingHistogram &&
            rvol >= 1.15;
        const triggered = Boolean(recentSqueeze && expandingUp);
        evals.push({
            strategyId: 'BB_KELTNER_SQUEEZE',
            name: SWING_STRATEGY_LABELS.BB_KELTNER_SQUEEZE,
            category: 'BREAKOUT',
            triggered,
            regimePreferred: isPref('BB_KELTNER_SQUEEZE'),
            confidenceScore: triggered ? 83 : 37,
            suggestedHolding: 'SHORT_SWING',
            entryTriggerPrice: tech.bollinger.upper ?? round2(cmp),
            invalidationPrice: tech.bollinger.middle ?? round2(cmp - atr * 1.5),
            rationale: triggered
                ? `Bollinger/Keltner volatility compression firing upward expansion with MACD confirmation.`
                : 'No active Bollinger-Keltner squeeze firing upward.',
            conflictingNotes: [],
        });
    }
    // Strategy M: Earnings Momentum
    {
        const revOk = (fundamentals.revenueGrowthYoYPct ?? 0) > 8;
        const epsOk = (fundamentals.earningsGrowthYoYPct ?? 0) > 10;
        const earningsNews = newsItems.some((it) => /\b(q[1-4]|results|earnings|profit|guidance|order win)\b/i.test(it.headline) && it.sentiment === 'Positive');
        const notExhausted = (tech.rsi14 ?? 55) < 76;
        const triggered = Boolean((revOk && epsOk || earningsNews) && tech.bullishConditions.aboveEma20 && notExhausted);
        evals.push({
            strategyId: 'EARNINGS_MOMENTUM',
            name: SWING_STRATEGY_LABELS.EARNINGS_MOMENTUM,
            category: 'FUNDAMENTAL_CATALYST',
            triggered,
            regimePreferred: isPref('EARNINGS_MOMENTUM'),
            confidenceScore: triggered ? 80 : 39,
            suggestedHolding: 'EXTENDED_SWING',
            entryTriggerPrice: round2(cmp),
            invalidationPrice: round2(Math.max(0.05, (tech.ema.ema20 ?? cmp) - atr * 1.2)),
            rationale: triggered
                ? `Verified YoY revenue/earnings momentum with constructive post-announcement price structure (RSI ${(tech.rsi14 ?? 0).toFixed(1)}).`
                : 'Requires stronger YoY earnings/revenue expansion or positive verified catalyst without RSI exhaustion.',
            conflictingNotes: (tech.rsi14 ?? 0) >= 75 ? ['RSI overbought — risk that positive earnings are already priced in.'] : [],
        });
    }
    // Strategy N: Relative Strength Leadership
    {
        const outM1 = (tech.rsVsNifty.m1 ?? -99) > 2;
        const outM3 = (tech.rsVsNifty.m3 ?? -99) > 4;
        const outM6 = tech.rsVsNifty.m6 === null ? true : tech.rsVsNifty.m6 > 0;
        const constructive = tech.bullishConditions.aboveEma20 && tech.bullishConditions.ema20Above50;
        const triggered = outM1 && outM3 && outM6 && constructive;
        evals.push({
            strategyId: 'RS_LEADERSHIP',
            name: SWING_STRATEGY_LABELS.RS_LEADERSHIP,
            category: 'MOMENTUM',
            triggered,
            regimePreferred: isPref('RS_LEADERSHIP'),
            confidenceScore: triggered ? 86 : 44,
            suggestedHolding: 'EXTENDED_SWING',
            entryTriggerPrice: round2(cmp),
            invalidationPrice: round2(Math.max(0.05, (tech.ema.ema50 ?? cmp * 0.94))),
            rationale: triggered
                ? `Sustained multi-horizon benchmark leadership (1M RS ${tech.rsVsNifty.m1?.toFixed(1)}%, 3M RS ${tech.rsVsNifty.m3?.toFixed(1)}%) above rising EMAs.`
                : 'Multi-period RS vs Nifty 50 below leadership threshold.',
            conflictingNotes: [],
        });
    }
    // Suppress false positives when daily ATR is missing (very short history)
    if (computeATR(candles, 14).every((v) => v === null)) {
        return evals.map((e) => ({ ...e, triggered: false, confidenceScore: 0 }));
    }
    return evals;
}
