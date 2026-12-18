import { computeRSI, computeSMA, round2 } from './indicators.js';
import { filterCurrentIstSessionCandles } from './intradayIndicators.js';
function bodyStats(c) {
    const range = Math.max(0, c.high - c.low);
    const body = Math.abs(c.close - c.open);
    const upperWick = Math.max(0, c.high - Math.max(c.open, c.close));
    const lowerWick = Math.max(0, Math.min(c.open, c.close) - c.low);
    return {
        range,
        body,
        bodyPct: range > 0 ? (body / range) * 100 : 0,
        upperWickPct: range > 0 ? (upperWick / range) * 100 : 0,
        lowerWickPct: range > 0 ? (lowerWick / range) * 100 : 0,
        isBull: c.close > c.open,
        isBear: c.close < c.open,
    };
}
/**
 * Automated Bullish, Bearish, and Bilateral Candlestick + Chart Pattern Recognition (§9).
 */
export function detectIntradayPatterns(params) {
    const { dailyCandles, intradayCandles, technicals } = params;
    const matches = [];
    const workBars = intradayCandles.length >= 25 ? intradayCandles : dailyCandles;
    const tf = intradayCandles.length >= 25 ? '15m' : '1d';
    const n = workBars.length;
    const vols = workBars.map((c) => c.volume);
    const volMa20 = computeSMA(vols, 20);
    const avgVol = volMa20[n - 1] ?? (vols.slice(-10).reduce((a, b) => a + b, 0) / Math.max(1, Math.min(10, n)));
    const last = workBars[n - 1];
    const prev = n >= 2 ? workBars[n - 2] : null;
    const prev2 = n >= 3 ? workBars[n - 3] : null;
    if (!last)
        return matches;
    const volConfirmed = avgVol > 0 ? last.volume >= avgVol * 1.25 : false;
    const sLast = bodyStats(last);
    const sPrev = prev ? bodyStats(prev) : null;
    const sPrev2 = prev2 ? bodyStats(prev2) : null;
    // 1) Bullish Engulfing
    if (prev &&
        sPrev &&
        sPrev.isBear &&
        sLast.isBull &&
        last.open <= prev.close &&
        last.close >= prev.open &&
        sLast.bodyPct >= 50) {
        matches.push({
            id: 'BULLISH_ENGULFING',
            name: 'Bullish Engulfing',
            category: 'CANDLESTICK',
            bias: 'BULLISH',
            timeframe: tf,
            definition: 'Bullish candle body completely engulfs prior bearish body.',
            confidenceScore: volConfirmed ? 84 : 70,
            invalidationLevel: round2(Math.min(last.low, prev.low)),
            volumeConfirmed: volConfirmed,
            measuredTarget: round2(last.close + sLast.range * 1.5),
            detail: `Close ₹${last.close} engulfed prior ₹${prev.open}–₹${prev.close}.`,
        });
    }
    // 2) Bearish Engulfing
    if (prev &&
        sPrev &&
        sPrev.isBull &&
        sLast.isBear &&
        last.open >= prev.close &&
        last.close <= prev.open &&
        sLast.bodyPct >= 50) {
        matches.push({
            id: 'BEARISH_ENGULFING',
            name: 'Bearish Engulfing',
            category: 'CANDLESTICK',
            bias: 'BEARISH',
            timeframe: tf,
            definition: 'Bearish candle body completely engulfs prior bullish body.',
            confidenceScore: volConfirmed ? 84 : 70,
            invalidationLevel: round2(Math.max(last.high, prev.high)),
            volumeConfirmed: volConfirmed,
            measuredTarget: round2(Math.max(0.05, last.close - sLast.range * 1.5)),
            detail: `Close ₹${last.close} engulfed prior ₹${prev.open}–₹${prev.close}.`,
        });
    }
    // 3) Hammer (Bullish)
    if (sLast.range > 0 && sLast.lowerWickPct >= 55 && sLast.upperWickPct <= 15 && sLast.bodyPct <= 35) {
        matches.push({
            id: 'HAMMER',
            name: 'Hammer',
            category: 'CANDLESTICK',
            bias: 'BULLISH',
            timeframe: tf,
            definition: 'Lower wick >= 55% of candle range with compact upper body.',
            confidenceScore: volConfirmed ? 79 : 66,
            invalidationLevel: round2(last.low),
            volumeConfirmed: volConfirmed,
            measuredTarget: round2(last.high + sLast.range),
            detail: `Lower wick ${sLast.lowerWickPct.toFixed(0)}% rejecting lows near ₹${last.low}.`,
        });
    }
    // 4) Shooting Star (Bearish)
    if (sLast.range > 0 && sLast.upperWickPct >= 55 && sLast.lowerWickPct <= 15 && sLast.bodyPct <= 35) {
        matches.push({
            id: 'SHOOTING_STAR',
            name: 'Shooting Star',
            category: 'CANDLESTICK',
            bias: 'BEARISH',
            timeframe: tf,
            definition: 'Upper wick >= 55% of candle range with compact lower body.',
            confidenceScore: volConfirmed ? 79 : 66,
            invalidationLevel: round2(last.high),
            volumeConfirmed: volConfirmed,
            measuredTarget: round2(Math.max(0.05, last.low - sLast.range)),
            detail: `Upper wick ${sLast.upperWickPct.toFixed(0)}% rejecting highs near ₹${last.high}.`,
        });
    }
    // 5) Bullish & Bearish Marubozu
    if (sLast.isBull && sLast.bodyPct >= 78 && sLast.upperWickPct <= 12) {
        matches.push({
            id: 'BULLISH_MARUBOZU',
            name: 'Bullish Marubozu',
            category: 'CANDLESTICK',
            bias: 'BULLISH',
            timeframe: tf,
            definition: 'Strong bullish body >= 78% of range closing near bar high.',
            confidenceScore: volConfirmed ? 86 : 73,
            invalidationLevel: round2(last.low),
            volumeConfirmed: volConfirmed,
            measuredTarget: round2(last.close + sLast.range * 1.4),
            detail: `Body ${sLast.bodyPct.toFixed(0)}% with close ₹${last.close}.`,
        });
    }
    else if (sLast.isBear && sLast.bodyPct >= 78 && sLast.lowerWickPct <= 12) {
        matches.push({
            id: 'BEARISH_MARUBOZU',
            name: 'Bearish Marubozu',
            category: 'CANDLESTICK',
            bias: 'BEARISH',
            timeframe: tf,
            definition: 'Strong bearish body >= 78% of range closing near bar low.',
            confidenceScore: volConfirmed ? 86 : 73,
            invalidationLevel: round2(last.high),
            volumeConfirmed: volConfirmed,
            measuredTarget: round2(Math.max(0.05, last.close - sLast.range * 1.4)),
            detail: `Body ${sLast.bodyPct.toFixed(0)}% with close ₹${last.close}.`,
        });
    }
    // 6) Morning Star & Evening Star
    if (prev && prev2 && sPrev && sPrev2) {
        if (sPrev2.isBear && sPrev2.bodyPct >= 45 && sPrev.bodyPct <= 35 && sLast.isBull && last.close >= (prev2.open + prev2.close) / 2) {
            matches.push({
                id: 'MORNING_STAR',
                name: 'Morning Star',
                category: 'CANDLESTICK',
                bias: 'BULLISH',
                timeframe: tf,
                definition: '3-bar bullish reversal: bearish bar, tight indecision bar, strong bullish reclaim.',
                confidenceScore: volConfirmed ? 84 : 71,
                invalidationLevel: round2(Math.min(prev2.low, prev.low, last.low)),
                volumeConfirmed: volConfirmed,
                measuredTarget: round2(last.close + (last.high - Math.min(prev2.low, prev.low))),
                detail: `3-bar reclaim above ₹${round2((prev2.open + prev2.close) / 2)}.`,
            });
        }
        if (sPrev2.isBull && sPrev2.bodyPct >= 45 && sPrev.bodyPct <= 35 && sLast.isBear && last.close <= (prev2.open + prev2.close) / 2) {
            matches.push({
                id: 'EVENING_STAR',
                name: 'Evening Star',
                category: 'CANDLESTICK',
                bias: 'BEARISH',
                timeframe: tf,
                definition: '3-bar bearish reversal: bullish bar, tight indecision bar, bearish breakdown.',
                confidenceScore: volConfirmed ? 84 : 71,
                invalidationLevel: round2(Math.max(prev2.high, prev.high, last.high)),
                volumeConfirmed: volConfirmed,
                measuredTarget: round2(Math.max(0.05, last.close - (Math.max(prev2.high, prev.high) - last.low))),
                detail: `3-bar drop below ₹${round2((prev2.open + prev2.close) / 2)}.`,
            });
        }
        // 7) Three White Soldiers / Three Black Crows
        if (sPrev2.isBull && sPrev.isBull && sLast.isBull && prev.close > prev2.close && last.close > prev.close) {
            matches.push({
                id: 'THREE_WHITE_SOLDIERS',
                name: 'Three White Soldiers',
                category: 'CANDLESTICK',
                bias: 'BULLISH',
                timeframe: tf,
                definition: 'Three consecutive higher-close bullish candles.',
                confidenceScore: volConfirmed ? 82 : 69,
                invalidationLevel: round2(prev2.low),
                volumeConfirmed: volConfirmed,
                measuredTarget: round2(last.close + (last.close - prev2.low) * 0.75),
                detail: `Consistent advance ₹${prev2.open} → ₹${last.close}.`,
            });
        }
        if (sPrev2.isBear && sPrev.isBear && sLast.isBear && prev.close < prev2.close && last.close < prev.close) {
            matches.push({
                id: 'THREE_BLACK_CROWS',
                name: 'Three Black Crows',
                category: 'CANDLESTICK',
                bias: 'BEARISH',
                timeframe: tf,
                definition: 'Three consecutive lower-close bearish candles.',
                confidenceScore: volConfirmed ? 82 : 69,
                invalidationLevel: round2(prev2.high),
                volumeConfirmed: volConfirmed,
                measuredTarget: round2(Math.max(0.05, last.close - (prev2.high - last.close) * 0.75)),
                detail: `Consistent decline ₹${prev2.open} → ₹${last.close}.`,
            });
        }
    }
    // 8) Inside Bar / Outside Bar / NR4 / NR7
    if (prev) {
        if (last.high <= prev.high && last.low >= prev.low) {
            matches.push({
                id: 'INSIDE_BAR',
                name: 'Inside Bar Compression',
                category: 'CHART_PATTERN',
                bias: 'NEUTRAL',
                timeframe: tf,
                definition: 'Current bar completely contained inside prior high–low range.',
                confidenceScore: 72,
                invalidationLevel: round2(prev.low),
                volumeConfirmed: volConfirmed,
                measuredTarget: round2(prev.high + (prev.high - prev.low)),
                detail: `Inside mother bar ₹${prev.low}–₹${prev.high}.`,
            });
        }
        else if (last.high > prev.high && last.low < prev.low) {
            matches.push({
                id: 'OUTSIDE_BAR',
                name: 'Outside Expansion Bar',
                category: 'CHART_PATTERN',
                bias: sLast.isBull ? 'BULLISH' : sLast.isBear ? 'BEARISH' : 'NEUTRAL',
                timeframe: tf,
                definition: 'Current bar sweeps both prior high and low.',
                confidenceScore: volConfirmed ? 78 : 65,
                invalidationLevel: sLast.isBull ? round2(last.low) : round2(last.high),
                volumeConfirmed: volConfirmed,
                measuredTarget: sLast.isBull ? round2(last.close + sLast.range) : round2(Math.max(0.05, last.close - sLast.range)),
                detail: `Engulfed full range ₹${last.low}–₹${last.high}.`,
            });
        }
    }
    if (n >= 7) {
        const ranges7 = workBars.slice(-7).map((c) => c.high - c.low);
        const min7 = Math.min(...ranges7);
        const min4 = Math.min(...ranges7.slice(-4));
        const latestRange = ranges7[ranges7.length - 1];
        if (latestRange <= min7) {
            matches.push({
                id: 'NR7',
                name: 'NR7 Tight Range',
                category: 'CHART_PATTERN',
                bias: 'NEUTRAL',
                timeframe: tf,
                definition: 'Narrowest bar range in the last 7 bars signaling volatility expansion setup.',
                confidenceScore: 77,
                invalidationLevel: round2(last.low),
                volumeConfirmed: volConfirmed,
                measuredTarget: round2(last.high + (workBars[n - 2]?.high - workBars[n - 2]?.low || latestRange * 2)),
                detail: `Range ₹${round2(latestRange)} is tightest in 7 bars.`,
            });
        }
        else if (latestRange <= min4) {
            matches.push({
                id: 'NR4',
                name: 'NR4 Tight Range',
                category: 'CHART_PATTERN',
                bias: 'NEUTRAL',
                timeframe: tf,
                definition: 'Narrowest bar range in the last 4 bars.',
                confidenceScore: 70,
                invalidationLevel: round2(last.low),
                volumeConfirmed: volConfirmed,
                measuredTarget: null,
                detail: `Range ₹${round2(latestRange)} tightest in 4 bars.`,
            });
        }
    }
    // 9) Range Expansion & Failed Breakout
    if (n >= 10) {
        const prior10 = workBars.slice(-10, -1);
        const avgRange10 = prior10.reduce((a, b) => a + (b.high - b.low), 0) / prior10.length;
        if (avgRange10 > 0 && sLast.range >= avgRange10 * 1.75 && volConfirmed) {
            matches.push({
                id: 'RANGE_EXPANSION',
                name: 'Volume Range Expansion',
                category: 'CHART_PATTERN',
                bias: sLast.isBull ? 'BULLISH' : 'BEARISH',
                timeframe: tf,
                definition: 'Current bar range >= 1.75x 9-bar average with volume confirmation.',
                confidenceScore: 81,
                invalidationLevel: sLast.isBull ? round2(last.low) : round2(last.high),
                volumeConfirmed: true,
                measuredTarget: sLast.isBull ? round2(last.close + sLast.range) : round2(Math.max(0.05, last.close - sLast.range)),
                detail: `Bar range ₹${round2(sLast.range)} vs avg ₹${round2(avgRange10)}.`,
            });
        }
        const priorHigh = Math.max(...prior10.map((c) => c.high));
        const priorLow = Math.min(...prior10.map((c) => c.low));
        if (last.high > priorHigh && last.close < priorHigh && sLast.isBear) {
            matches.push({
                id: 'FAILED_BREAKOUT',
                name: 'Failed Bullish Breakout (Trap)',
                category: 'CHART_PATTERN',
                bias: 'BEARISH',
                timeframe: tf,
                definition: 'Price wicked above 9-bar high then closed back below level.',
                confidenceScore: volConfirmed ? 82 : 71,
                invalidationLevel: round2(last.high),
                volumeConfirmed: volConfirmed,
                measuredTarget: round2(priorLow),
                detail: `Wick high ₹${last.high} rejected back under ₹${round2(priorHigh)}.`,
            });
        }
        else if (last.low < priorLow && last.close > priorLow && sLast.isBull) {
            matches.push({
                id: 'FAILED_BREAKOUT',
                name: 'Failed Bearish Breakdown (Reclaim)',
                category: 'CHART_PATTERN',
                bias: 'BULLISH',
                timeframe: tf,
                definition: 'Price dipped below 9-bar low then reclaimed back inside.',
                confidenceScore: volConfirmed ? 82 : 71,
                invalidationLevel: round2(last.low),
                volumeConfirmed: volConfirmed,
                measuredTarget: round2(priorHigh),
                detail: `Wick low ₹${last.low} reclaimed above ₹${round2(priorLow)}.`,
            });
        }
    }
    // 10) Structural Chart Formations over 20–35 bars: Bull/Bear Flag, Double Top/Bottom, Triangles, Consolidation
    if (n >= 22) {
        const win = workBars.slice(-22);
        const pole = win.slice(0, 10);
        const flag = win.slice(10, 21);
        const poleGainPct = ((pole[pole.length - 1].close - pole[0].open) / Math.max(0.01, pole[0].open)) * 100;
        const flagHigh = Math.max(...flag.map((c) => c.high));
        const flagLow = Math.min(...flag.map((c) => c.low));
        const flagRangePct = ((flagHigh - flagLow) / Math.max(0.01, flagLow)) * 100;
        if (poleGainPct >= 2.2 && flagRangePct <= 3.5 && last.close > flagHigh * 0.998) {
            matches.push({
                id: 'BULL_FLAG',
                name: 'Bull Flag Continuation',
                category: 'CHART_PATTERN',
                bias: 'BULLISH',
                timeframe: tf,
                definition: 'Impulse rally followed by tight consolidation flag and upper break.',
                confidenceScore: volConfirmed ? 85 : 74,
                invalidationLevel: round2(flagLow),
                volumeConfirmed: volConfirmed,
                measuredTarget: round2(last.close + (pole[pole.length - 1].close - pole[0].low) * 0.7),
                detail: `Impulse +${poleGainPct.toFixed(1)}% then ${flagRangePct.toFixed(1)}% tight flag.`,
            });
        }
        else if (poleGainPct <= -2.2 && flagRangePct <= 3.5 && last.close < flagLow * 1.002) {
            matches.push({
                id: 'BEAR_FLAG',
                name: 'Bear Flag Continuation',
                category: 'CHART_PATTERN',
                bias: 'BEARISH',
                timeframe: tf,
                definition: 'Impulse sell-off followed by tight consolidation and lower break.',
                confidenceScore: volConfirmed ? 85 : 74,
                invalidationLevel: round2(flagHigh),
                volumeConfirmed: volConfirmed,
                measuredTarget: round2(Math.max(0.05, last.close - (pole[0].high - pole[pole.length - 1].close) * 0.7)),
                detail: `Drop ${poleGainPct.toFixed(1)}% then ${flagRangePct.toFixed(1)}% flag breakdown.`,
            });
        }
        // Tight Consolidation & Triangles
        const h1 = Math.max(...win.slice(0, 11).map((c) => c.high));
        const h2 = Math.max(...win.slice(11, 21).map((c) => c.high));
        const l1 = Math.min(...win.slice(0, 11).map((c) => c.low));
        const l2 = Math.min(...win.slice(11, 21).map((c) => c.low));
        const resDiffPct = Math.abs(h1 - h2) / Math.max(0.01, h1);
        const supDiffPct = Math.abs(l1 - l2) / Math.max(0.01, l1);
        if (resDiffPct <= 0.008 && l2 > l1 * 1.003 && last.close >= h2 * 0.995) {
            matches.push({
                id: 'ASCENDING_TRIANGLE',
                name: 'Ascending Triangle',
                category: 'CHART_PATTERN',
                bias: 'BULLISH',
                timeframe: tf,
                definition: 'Flat horizontal resistance with rising swing lows.',
                confidenceScore: volConfirmed ? 83 : 72,
                invalidationLevel: round2(l2),
                volumeConfirmed: volConfirmed,
                measuredTarget: round2(h2 + (h2 - l1) * 0.75),
                detail: `Flat resistance ₹${round2(h2)} with rising low ₹${round2(l2)} vs ₹${round2(l1)}.`,
            });
        }
        else if (supDiffPct <= 0.008 && h2 < h1 * 0.997 && last.close <= l2 * 1.005) {
            matches.push({
                id: 'DESCENDING_TRIANGLE',
                name: 'Descending Triangle',
                category: 'CHART_PATTERN',
                bias: 'BEARISH',
                timeframe: tf,
                definition: 'Flat horizontal support with lower swing highs.',
                confidenceScore: volConfirmed ? 83 : 72,
                invalidationLevel: round2(h2),
                volumeConfirmed: volConfirmed,
                measuredTarget: round2(Math.max(0.05, l2 - (h1 - l2) * 0.75)),
                detail: `Flat support ₹${round2(l2)} with lower high ₹${round2(h2)} vs ₹${round2(h1)}.`,
            });
        }
        else if (h2 < h1 * 0.996 && l2 > l1 * 1.004) {
            matches.push({
                id: 'SYMMETRICAL_TRIANGLE',
                name: 'Symmetrical Triangle Coil',
                category: 'CHART_PATTERN',
                bias: 'NEUTRAL',
                timeframe: tf,
                definition: 'Lower highs converging against higher lows.',
                confidenceScore: 73,
                invalidationLevel: round2(l2),
                volumeConfirmed: volConfirmed,
                measuredTarget: null,
                detail: `Coiling inside ₹${round2(l2)}–₹${round2(h2)}.`,
            });
        }
        // Double Bottom / Double Top
        if (supDiffPct <= 0.007 && last.close > Math.max(...win.slice(6, 16).map((c) => c.high)) * 0.995) {
            matches.push({
                id: 'DOUBLE_BOTTOM',
                name: 'Double Bottom',
                category: 'CHART_PATTERN',
                bias: 'BULLISH',
                timeframe: tf,
                definition: 'Two matched lows followed by neckline reclaim.',
                confidenceScore: volConfirmed ? 81 : 70,
                invalidationLevel: round2(Math.min(l1, l2)),
                volumeConfirmed: volConfirmed,
                measuredTarget: round2(h1 + (h1 - Math.min(l1, l2)) * 0.7),
                detail: `Base support tested twice near ₹${round2((l1 + l2) / 2)}.`,
            });
        }
        else if (resDiffPct <= 0.007 && last.close < Math.min(...win.slice(6, 16).map((c) => c.low)) * 1.005) {
            matches.push({
                id: 'DOUBLE_TOP',
                name: 'Double Top',
                category: 'CHART_PATTERN',
                bias: 'BEARISH',
                timeframe: tf,
                definition: 'Two matched swing highs followed by neckline break.',
                confidenceScore: volConfirmed ? 81 : 70,
                invalidationLevel: round2(Math.max(h1, h2)),
                volumeConfirmed: volConfirmed,
                measuredTarget: round2(Math.max(0.05, l1 - (Math.max(h1, h2) - l1) * 0.7)),
                detail: `Resistance tested twice near ₹${round2((h1 + h2) / 2)}.`,
            });
        }
        if (technicals.bollinger.squeeze) {
            matches.push({
                id: 'CONSOLIDATION',
                name: 'Bollinger Volatility Consolidation',
                category: 'CHART_PATTERN',
                bias: 'NEUTRAL',
                timeframe: tf,
                definition: 'Bollinger bandwidth compressed near multi-bar lows.',
                confidenceScore: 74,
                invalidationLevel: technicals.bollinger.lower,
                volumeConfirmed: volConfirmed,
                measuredTarget: technicals.bollinger.upper,
                detail: `Band width ${technicals.bollinger.bandwidthPct ?? '—'}% compression.`,
            });
        }
    }
    return matches.sort((a, b) => b.confidenceScore - a.confidenceScore).slice(0, 8);
}
/**
 * Evaluate all 10 Intraday Strategies (A–J) independently & score regime compatibility (§8).
 */
export function evaluateIntradayStrategies(params) {
    const { dailyCandles, intraday5m, intraday15m, technicals, enabledStrategies, patterns, config, livePrice, dayOpen, prevClose, marketBias, sectorBias, } = params;
    const session5m = filterCurrentIstSessionCandles(intraday5m);
    const session15m = filterCurrentIstSessionCandles(intraday15m);
    const bars = session5m.length >= 4 ? session5m : intraday5m.length >= 10 ? intraday5m : dailyCandles;
    const lastBar = bars[bars.length - 1];
    const prevDaily = dailyCandles.length >= 2 ? dailyCandles[dailyCandles.length - 2] : null;
    const pdh = prevDaily?.high ?? livePrice * 1.01;
    const pdl = prevDaily?.low ?? livePrice * 0.99;
    const atr = technicals.atr14 ?? livePrice * 0.02;
    const vwap = technicals.sessionVwap;
    const rvol = technicals.rvol ?? 1.0;
    const isEnabled = (id) => enabledStrategies.includes(id);
    const signals = [];
    // Strategy A: Opening Range Breakout (5m / 15m / 30m)
    {
        const id = 'ORB';
        const orbBarsNeeded = Math.max(1, Math.round(config.orbWindowMinutes / 5));
        const orbSource = session5m.length > orbBarsNeeded ? session5m.slice(0, orbBarsNeeded) : session15m.slice(0, 1);
        let triggered = false;
        let direction = 'WAIT';
        let confidence = 0;
        let entryLevel = null;
        let invalidationLevel = null;
        let targetProjection = null;
        let reason = `Waiting for ${config.orbWindowMinutes}m opening range completion/breakout.`;
        const conflicts = [];
        if (orbSource.length >= 1 && (session5m.length > orbBarsNeeded || session15m.length >= 2)) {
            const orHigh = Math.max(...orbSource.map((c) => c.high));
            const orLow = Math.min(...orbSource.map((c) => c.low));
            const orSpan = Math.max(0.05, orHigh - orLow);
            const breakAbove = livePrice > orHigh && (lastBar?.close ?? livePrice) > orHigh;
            const breakBelow = livePrice < orLow && (lastBar?.close ?? livePrice) < orLow;
            const roomToR1 = technicals.pivots ? technicals.pivots.r1 - livePrice : atr;
            const roomToS1 = technicals.pivots ? livePrice - technicals.pivots.s1 : atr;
            if (breakAbove) {
                if (vwap !== null && livePrice < vwap)
                    conflicts.push('Price below VWAP fails bullish ORB filter.');
                if (rvol < 1.25)
                    conflicts.push(`Weak breakout RVOL ${rvol}x.`);
                if (roomToR1 < orSpan * 0.4)
                    conflicts.push('Limited room before Pivot R1.');
                if (conflicts.length === 0) {
                    triggered = true;
                    direction = 'BUY';
                    confidence = Math.min(96, 68 + (rvol >= 2 ? 16 : 8) + (marketBias === 'BULLISH' ? 8 : 0) + (sectorBias === 'BULLISH' ? 4 : 0));
                    entryLevel = round2(orHigh * 1.001);
                    invalidationLevel = round2(Math.max(orLow, vwap ?? orLow, orHigh - atr * 0.6));
                    targetProjection = round2(orHigh + orSpan * 1.5);
                    reason = `${config.orbWindowMinutes}m ORB High ₹${round2(orHigh)} broken upward on ${rvol}x RVOL above VWAP.`;
                }
            }
            else if (breakBelow) {
                if (vwap !== null && livePrice > vwap)
                    conflicts.push('Price above VWAP fails bearish ORB filter.');
                if (rvol < 1.25)
                    conflicts.push(`Weak breakdown RVOL ${rvol}x.`);
                if (roomToS1 < orSpan * 0.4)
                    conflicts.push('Limited room before Pivot S1.');
                if (conflicts.length === 0) {
                    triggered = true;
                    direction = 'SELL';
                    confidence = Math.min(96, 68 + (rvol >= 2 ? 16 : 8) + (marketBias === 'BEARISH' ? 8 : 0) + (sectorBias === 'BEARISH' ? 4 : 0));
                    entryLevel = round2(orLow * 0.999);
                    invalidationLevel = round2(Math.min(orHigh, vwap ?? orHigh, orLow + atr * 0.6));
                    targetProjection = round2(Math.max(0.05, orLow - orSpan * 1.5));
                    reason = `${config.orbWindowMinutes}m ORB Low ₹${round2(orLow)} broken downward on ${rvol}x RVOL below VWAP.`;
                }
            }
            else {
                reason = `Inside ${config.orbWindowMinutes}m OR (₹${round2(orLow)}–₹${round2(orHigh)}); awaiting range breakout.`;
            }
        }
        signals.push({
            strategyId: id,
            strategyName: `Opening Range Breakout (${config.orbWindowMinutes}m)`,
            triggered,
            direction,
            confidenceScore: confidence,
            regimeCompatible: isEnabled(id),
            entryLevel,
            invalidationLevel,
            targetProjection,
            reason,
            conflicts,
        });
    }
    // Strategy B: VWAP Pullback
    {
        const id = 'VWAP_PULLBACK';
        let triggered = false;
        let direction = 'WAIT';
        let confidence = 0;
        let entryLevel = null;
        let invalidationLevel = null;
        let targetProjection = null;
        let reason = 'No clean pullback-to-VWAP setup detected.';
        const conflicts = [];
        if (vwap !== null && lastBar) {
            const distPct = Math.abs(livePrice - vwap) / vwap * 100;
            const bullTrend = (technicals.ema.ema9 ?? 0) > (technicals.ema.ema20 ?? 0) && (technicals.plusDI ?? 0) >= (technicals.minusDI ?? 0);
            const bearTrend = (technicals.ema.ema9 ?? 0) < (technicals.ema.ema20 ?? 0) && (technicals.minusDI ?? 0) > (technicals.plusDI ?? 0);
            if (bullTrend && lastBar.low <= vwap * 1.003 && livePrice > vwap && distPct <= 0.75) {
                triggered = true;
                direction = 'BUY';
                confidence = Math.min(92, 72 + (rvol >= 1.5 ? 10 : 4) + (technicals.obvDirection === 'RISING' ? 8 : 0));
                entryLevel = round2(Math.max(livePrice, vwap * 1.001));
                invalidationLevel = round2(Math.min(lastBar.low, vwap - atr * 0.45));
                targetProjection = round2(livePrice + atr * 0.85);
                reason = `Uptrend pulled back to VWAP ₹${vwap} and bounced cleanly (LTP ₹${livePrice}).`;
            }
            else if (bearTrend && lastBar.high >= vwap * 0.997 && livePrice < vwap && distPct <= 0.75) {
                triggered = true;
                direction = 'SELL';
                confidence = Math.min(92, 72 + (rvol >= 1.5 ? 10 : 4) + (technicals.obvDirection === 'FALLING' ? 8 : 0));
                entryLevel = round2(Math.min(livePrice, vwap * 0.999));
                invalidationLevel = round2(Math.max(lastBar.high, vwap + atr * 0.45));
                targetProjection = round2(Math.max(0.05, livePrice - atr * 0.85));
                reason = `Downtrend rejected off VWAP resistance ₹${vwap} (LTP ₹${livePrice}).`;
            }
        }
        signals.push({
            strategyId: id,
            strategyName: 'VWAP Pullback',
            triggered,
            direction,
            confidenceScore: confidence,
            regimeCompatible: isEnabled(id),
            entryLevel,
            invalidationLevel,
            targetProjection,
            reason,
            conflicts,
        });
    }
    // Strategy C: EMA Pullback (9 / 20 / 50)
    {
        const id = 'EMA_PULLBACK';
        let triggered = false;
        let direction = 'WAIT';
        let confidence = 0;
        let entryLevel = null;
        let invalidationLevel = null;
        let targetProjection = null;
        let reason = 'No EMA 9/20/50 trend pullback trigger.';
        const { ema9, ema20, ema50 } = technicals.ema;
        if (ema9 !== null && ema20 !== null && ema50 !== null && lastBar) {
            if (ema9 > ema20 && ema20 > ema50 && lastBar.low <= ema20 * 1.003 && livePrice >= ema9 * 0.998) {
                triggered = true;
                direction = 'BUY';
                confidence = 78 + (rvol >= 1.5 ? 8 : 0);
                entryLevel = round2(livePrice);
                invalidationLevel = round2(Math.min(ema20 * 0.997, lastBar.low));
                targetProjection = round2(livePrice + atr * 0.85);
                reason = `Bullish EMA stack (9>20>50) with controlled pullback bounce off ₹${ema20}.`;
            }
            else if (ema9 < ema20 && ema20 < ema50 && lastBar.high >= ema20 * 0.997 && livePrice <= ema9 * 1.002) {
                triggered = true;
                direction = 'SELL';
                confidence = 78 + (rvol >= 1.5 ? 8 : 0);
                entryLevel = round2(livePrice);
                invalidationLevel = round2(Math.max(ema20 * 1.003, lastBar.high));
                targetProjection = round2(Math.max(0.05, livePrice - atr * 0.85));
                reason = `Bearish EMA stack (9<20<50) with rejection from ₹${ema20}.`;
            }
        }
        signals.push({
            strategyId: id,
            strategyName: 'EMA 9/20/50 Pullback',
            triggered,
            direction,
            confidenceScore: confidence,
            regimeCompatible: isEnabled(id),
            entryLevel,
            invalidationLevel,
            targetProjection,
            reason,
            conflicts: [],
        });
    }
    // Strategy D: Support & Resistance / PDH / PDL Breakout
    {
        const id = 'SR_BREAKOUT';
        let triggered = false;
        let direction = 'WAIT';
        let confidence = 0;
        let entryLevel = null;
        let invalidationLevel = null;
        let targetProjection = null;
        let reason = `Monitoring PDH ₹${round2(pdh)} & PDL ₹${round2(pdl)}.`;
        if (livePrice > pdh && rvol >= 1.3) {
            triggered = true;
            direction = 'BUY';
            confidence = Math.min(93, 75 + (rvol >= 1.8 ? 12 : 5));
            entryLevel = round2(pdh * 1.001);
            invalidationLevel = round2(pdh - atr * 0.45);
            targetProjection = round2(livePrice + atr * 0.9);
            reason = `Previous-day high ₹${round2(pdh)} broken out with ${rvol}x RVOL.`;
        }
        else if (livePrice < pdl && rvol >= 1.3) {
            triggered = true;
            direction = 'SELL';
            confidence = Math.min(93, 75 + (rvol >= 1.8 ? 12 : 5));
            entryLevel = round2(pdl * 0.999);
            invalidationLevel = round2(pdl + atr * 0.45);
            targetProjection = round2(Math.max(0.05, livePrice - atr * 0.9));
            reason = `Previous-day low ₹${round2(pdl)} broken down with ${rvol}x RVOL.`;
        }
        signals.push({
            strategyId: id,
            strategyName: 'S/R & PDH/PDL Breakout',
            triggered,
            direction,
            confidenceScore: confidence,
            regimeCompatible: isEnabled(id),
            entryLevel,
            invalidationLevel,
            targetProjection,
            reason,
            conflicts: [],
        });
    }
    // Strategy E: Gap-Up & Gap-Down (Gap-and-Go / Gap-Fill / Opening Reversal)
    {
        const id = 'GAP_STRATEGY';
        const gapPct = prevClose > 0 ? ((dayOpen - prevClose) / prevClose) * 100 : 0;
        let triggered = false;
        let direction = 'WAIT';
        let confidence = 0;
        let entryLevel = null;
        let invalidationLevel = null;
        let targetProjection = null;
        let reason = `Opening gap ${gapPct.toFixed(2)}% (normal range).`;
        if (Math.abs(gapPct) >= 0.75) {
            if (gapPct > 0 && livePrice > dayOpen && (vwap === null || livePrice >= vwap)) {
                triggered = true;
                direction = 'BUY';
                confidence = 78 + (rvol >= 1.8 ? 10 : 0);
                entryLevel = round2(dayOpen * 1.001);
                invalidationLevel = round2(Math.min(dayOpen, vwap ?? dayOpen) - atr * 0.35);
                targetProjection = round2(livePrice + atr * 0.8);
                reason = `Gap-and-Go: +${gapPct.toFixed(2)}% gap holding above open ₹${round2(dayOpen)} & VWAP.`;
            }
            else if (gapPct > 0 && livePrice < dayOpen * 0.996 && vwap !== null && livePrice < vwap) {
                triggered = true;
                direction = 'SELL';
                confidence = 75;
                entryLevel = round2(livePrice);
                invalidationLevel = round2(dayOpen * 1.002);
                targetProjection = round2(prevClose);
                reason = `Gap-Fill / Opening Reversal: +${gapPct.toFixed(2)}% gap failing below open towards prev close ₹${round2(prevClose)}.`;
            }
            else if (gapPct < 0 && livePrice < dayOpen && (vwap === null || livePrice <= vwap)) {
                triggered = true;
                direction = 'SELL';
                confidence = 78 + (rvol >= 1.8 ? 10 : 0);
                entryLevel = round2(dayOpen * 0.999);
                invalidationLevel = round2(Math.max(dayOpen, vwap ?? dayOpen) + atr * 0.35);
                targetProjection = round2(Math.max(0.05, livePrice - atr * 0.8));
                reason = `Gap-Down Continuation: ${gapPct.toFixed(2)}% gap breaking below open ₹${round2(dayOpen)}.`;
            }
            else if (gapPct < 0 && livePrice > dayOpen * 1.004 && vwap !== null && livePrice > vwap) {
                triggered = true;
                direction = 'BUY';
                confidence = 75;
                entryLevel = round2(livePrice);
                invalidationLevel = round2(dayOpen * 0.998);
                targetProjection = round2(prevClose);
                reason = `Gap-Fill Reversal: ${gapPct.toFixed(2)}% gap reclaiming above open towards ₹${round2(prevClose)}.`;
            }
        }
        signals.push({
            strategyId: id,
            strategyName: 'Gap-Up / Gap-Down Strategy',
            triggered,
            direction,
            confidenceScore: confidence,
            regimeCompatible: isEnabled(id),
            entryLevel,
            invalidationLevel,
            targetProjection,
            reason,
            conflicts: [],
        });
    }
    // Strategy F: CPR & Pivot Point Strategy
    {
        const id = 'CPR_PIVOT';
        const piv = technicals.pivots;
        let triggered = false;
        let direction = 'WAIT';
        let confidence = 0;
        let entryLevel = null;
        let invalidationLevel = null;
        let targetProjection = null;
        let reason = 'No CPR breakout or rejection triggered.';
        if (piv) {
            const topCpr = Math.max(piv.bc, piv.tc);
            const botCpr = Math.min(piv.bc, piv.tc);
            if (livePrice > topCpr && dayOpen <= topCpr && rvol >= 1.2) {
                triggered = true;
                direction = 'BUY';
                confidence = 74 + (piv.isNarrowCpr ? 12 : 4);
                entryLevel = round2(topCpr * 1.001);
                invalidationLevel = round2(botCpr);
                targetProjection = piv.r1;
                reason = `${piv.isNarrowCpr ? 'Narrow ' : ''}CPR Breakout above TC ₹${topCpr} targeting R1 ₹${piv.r1}.`;
            }
            else if (livePrice < botCpr && dayOpen >= botCpr && rvol >= 1.2) {
                triggered = true;
                direction = 'SELL';
                confidence = 74 + (piv.isNarrowCpr ? 12 : 4);
                entryLevel = round2(botCpr * 0.999);
                invalidationLevel = round2(topCpr);
                targetProjection = piv.s1;
                reason = `${piv.isNarrowCpr ? 'Narrow ' : ''}CPR Breakdown below BC ₹${botCpr} targeting S1 ₹${piv.s1}.`;
            }
        }
        signals.push({
            strategyId: id,
            strategyName: 'CPR & Pivot Strategy',
            triggered,
            direction,
            confidenceScore: confidence,
            regimeCompatible: isEnabled(id),
            entryLevel,
            invalidationLevel,
            targetProjection,
            reason,
            conflicts: [],
        });
    }
    // Strategy G: Bollinger Band Squeeze / Expansion / Mean-Reversion
    {
        const id = 'BOLLINGER_STRATEGY';
        const { upper, middle, lower, squeeze } = technicals.bollinger;
        let triggered = false;
        let direction = 'WAIT';
        let confidence = 0;
        let entryLevel = null;
        let invalidationLevel = null;
        let targetProjection = null;
        let reason = 'Inside Bollinger bands without squeeze breakout.';
        if (upper !== null && middle !== null && lower !== null) {
            if (livePrice > upper && rvol >= 1.4) {
                triggered = true;
                direction = 'BUY';
                confidence = squeeze ? 85 : 74;
                entryLevel = round2(livePrice);
                invalidationLevel = round2(middle);
                targetProjection = round2(livePrice + atr * 0.8);
                reason = `${squeeze ? 'Post-Squeeze ' : ''}Upper Bollinger expansion above ₹${upper}.`;
            }
            else if (livePrice < lower && rvol >= 1.4) {
                triggered = true;
                direction = 'SELL';
                confidence = squeeze ? 85 : 74;
                entryLevel = round2(livePrice);
                invalidationLevel = round2(middle);
                targetProjection = round2(Math.max(0.05, livePrice - atr * 0.8));
                reason = `${squeeze ? 'Post-Squeeze ' : ''}Lower Bollinger breakdown below ₹${lower}.`;
            }
            else if (params.marketRegime === 'RANGE_BOUND' && lastBar) {
                if (lastBar.low <= lower && livePrice > lower && (technicals.rsi14 ?? 50) <= 42) {
                    triggered = true;
                    direction = 'BUY';
                    confidence = 73;
                    entryLevel = round2(livePrice);
                    invalidationLevel = round2(lastBar.low * 0.996);
                    targetProjection = round2(middle);
                    reason = `Range-bound mean-reversion bounce off lower BB ₹${lower} toward midline ₹${middle}.`;
                }
                else if (lastBar.high >= upper && livePrice < upper && (technicals.rsi14 ?? 50) >= 58) {
                    triggered = true;
                    direction = 'SELL';
                    confidence = 73;
                    entryLevel = round2(livePrice);
                    invalidationLevel = round2(lastBar.high * 1.004);
                    targetProjection = round2(middle);
                    reason = `Range-bound mean-reversion rejection at upper BB ₹${upper} toward midline ₹${middle}.`;
                }
            }
        }
        signals.push({
            strategyId: id,
            strategyName: 'Bollinger Squeeze & Reversion',
            triggered,
            direction,
            confidenceScore: confidence,
            regimeCompatible: isEnabled(id),
            entryLevel,
            invalidationLevel,
            targetProjection,
            reason,
            conflicts: [],
        });
    }
    // Strategy H: Momentum Trading (Unusual RVOL + RS + Trend)
    {
        const id = 'MOMENTUM';
        let triggered = false;
        let direction = 'WAIT';
        let confidence = 0;
        let entryLevel = null;
        let invalidationLevel = null;
        let targetProjection = null;
        let reason = 'Momentum velocity below trigger threshold.';
        const adxOk = (technicals.adx14 ?? 0) >= 22;
        if (rvol >= 1.8 &&
            adxOk &&
            (technicals.rsVsNiftyPct ?? 0) >= 0.6 &&
            technicals.supertrend.direction === 'BULLISH' &&
            vwap !== null &&
            livePrice > vwap) {
            triggered = true;
            direction = 'BUY';
            confidence = Math.min(94, 78 + (rvol >= 2.5 ? 10 : 5) + ((technicals.clpPct ?? 0) >= 80 ? 5 : 0));
            entryLevel = round2(livePrice);
            invalidationLevel = round2(Math.max(vwap, technicals.ema.ema20 ?? vwap));
            targetProjection = round2(livePrice + atr * 0.9);
            reason = `High-velocity upside momentum: ${rvol}x RVOL, ADX ${technicals.adx14}, RS vs Nifty +${technicals.rsVsNiftyPct}%.`;
        }
        else if (rvol >= 1.8 &&
            adxOk &&
            (technicals.rsVsNiftyPct ?? 0) <= -0.6 &&
            technicals.supertrend.direction === 'BEARISH' &&
            vwap !== null &&
            livePrice < vwap) {
            triggered = true;
            direction = 'SELL';
            confidence = Math.min(94, 78 + (rvol >= 2.5 ? 10 : 5) + ((technicals.clpPct ?? 100) <= 20 ? 5 : 0));
            entryLevel = round2(livePrice);
            invalidationLevel = round2(Math.min(vwap, technicals.ema.ema20 ?? vwap));
            targetProjection = round2(Math.max(0.05, livePrice - atr * 0.9));
            reason = `High-velocity downside momentum: ${rvol}x RVOL, ADX ${technicals.adx14}, RS vs Nifty ${technicals.rsVsNiftyPct}%.`;
        }
        signals.push({
            strategyId: id,
            strategyName: 'Momentum Surge',
            triggered,
            direction,
            confidenceScore: confidence,
            regimeCompatible: isEnabled(id),
            entryLevel,
            invalidationLevel,
            targetProjection,
            reason,
            conflicts: [],
        });
    }
    // Strategy I: Reversal Trading (Double Top/Bottom + RSI Divergence + Failed Break)
    {
        const id = 'REVERSAL';
        let triggered = false;
        let direction = 'WAIT';
        let confidence = 0;
        let entryLevel = null;
        let invalidationLevel = null;
        let targetProjection = null;
        let reason = 'No confirmed countertrend divergence/reversal.';
        const rsiSeries = computeRSI(bars.map((c) => c.close), 14);
        let bullDiv = false;
        let bearDiv = false;
        if (bars.length >= 16) {
            const firstHalf = bars.slice(-16, -8);
            const secHalf = bars.slice(-8);
            const low1 = Math.min(...firstHalf.map((c) => c.low));
            const low2 = Math.min(...secHalf.map((c) => c.low));
            const rLow1 = Math.min(...rsiSeries.slice(-16, -8).filter((v) => v !== null));
            const rLow2 = Math.min(...rsiSeries.slice(-8).filter((v) => v !== null));
            if (Number.isFinite(rLow1) && Number.isFinite(rLow2) && low2 < low1 && rLow2 > rLow1 + 2.5) {
                bullDiv = true;
            }
            const high1 = Math.max(...firstHalf.map((c) => c.high));
            const high2 = Math.max(...secHalf.map((c) => c.high));
            const rHigh1 = Math.max(...rsiSeries.slice(-16, -8).filter((v) => v !== null));
            const rHigh2 = Math.max(...rsiSeries.slice(-8).filter((v) => v !== null));
            if (Number.isFinite(rHigh1) && Number.isFinite(rHigh2) && high2 > high1 && rHigh2 < rHigh1 - 2.5) {
                bearDiv = true;
            }
        }
        const bullPat = patterns.find((p) => (p.id === 'DOUBLE_BOTTOM' || p.id === 'HAMMER' || p.id === 'BULLISH_ENGULFING') && p.bias === 'BULLISH');
        const bearPat = patterns.find((p) => (p.id === 'DOUBLE_TOP' || p.id === 'SHOOTING_STAR' || p.id === 'BEARISH_ENGULFING') && p.bias === 'BEARISH');
        if ((bullDiv && bullPat) || (bullPat && lastBar && lastBar.close > lastBar.open && rvol >= 1.4)) {
            triggered = true;
            direction = 'BUY';
            confidence = bullDiv && bullPat ? 82 : 71;
            entryLevel = round2(livePrice);
            invalidationLevel = bullPat.invalidationLevel ?? round2(livePrice - atr * 0.6);
            targetProjection = bullPat.measuredTarget ?? round2(vwap ?? livePrice + atr * 0.8);
            reason = `${bullDiv ? 'Bullish RSI Divergence + ' : ''}${bullPat.name} reversal confirmation.`;
        }
        else if ((bearDiv && bearPat) || (bearPat && lastBar && lastBar.close < lastBar.open && rvol >= 1.4)) {
            triggered = true;
            direction = 'SELL';
            confidence = bearDiv && bearPat ? 82 : 71;
            entryLevel = round2(livePrice);
            invalidationLevel = bearPat.invalidationLevel ?? round2(livePrice + atr * 0.6);
            targetProjection = bearPat.measuredTarget ?? round2(vwap ?? Math.max(0.05, livePrice - atr * 0.8));
            reason = `${bearDiv ? 'Bearish RSI Divergence + ' : ''}${bearPat.name} reversal confirmation.`;
        }
        signals.push({
            strategyId: id,
            strategyName: 'Reversal & Divergence',
            triggered,
            direction,
            confidenceScore: confidence,
            regimeCompatible: isEnabled(id),
            entryLevel,
            invalidationLevel,
            targetProjection,
            reason,
            conflicts: [],
        });
    }
    // Strategy J: Market Structure, FVG & Liquidity Sweep (explicitly price-action defined, zero hidden institutional claims)
    {
        const id = 'LIQUIDITY_STRUCTURE';
        let triggered = false;
        let direction = 'WAIT';
        let confidence = 0;
        let entryLevel = null;
        let invalidationLevel = null;
        let targetProjection = null;
        let reason = 'No observable BOS/CHoCH, FVG, or PDH/PDL sweep triggered.';
        const failedPat = patterns.find((p) => p.id === 'FAILED_BREAKOUT');
        // Check observable 3-bar Fair Value Gap (FVG)
        let fvgBull = false;
        let fvgBear = false;
        if (bars.length >= 4) {
            const c1 = bars[bars.length - 3];
            const c3 = bars[bars.length - 1];
            if (c3.low > c1.high)
                fvgBull = true;
            if (c3.high < c1.low)
                fvgBear = true;
        }
        if ((failedPat && failedPat.bias === 'BULLISH') || (livePrice > pdh && fvgBull && rvol >= 1.4)) {
            triggered = true;
            direction = 'BUY';
            confidence = 78;
            entryLevel = round2(livePrice);
            invalidationLevel = failedPat?.invalidationLevel ?? round2(pdh - atr * 0.45);
            targetProjection = failedPat?.measuredTarget ?? round2(livePrice + atr * 0.85);
            reason = failedPat
                ? `Price-action sweep below support followed by high-volume reclaim (${failedPat.detail})`
                : `Bullish Break of Structure + 3-bar Fair Value Gap above PDH ₹${round2(pdh)}.`;
        }
        else if ((failedPat && failedPat.bias === 'BEARISH') || (livePrice < pdl && fvgBear && rvol >= 1.4)) {
            triggered = true;
            direction = 'SELL';
            confidence = 78;
            entryLevel = round2(livePrice);
            invalidationLevel = failedPat?.invalidationLevel ?? round2(pdl + atr * 0.45);
            targetProjection = failedPat?.measuredTarget ?? round2(Math.max(0.05, livePrice - atr * 0.85));
            reason = failedPat
                ? `Price-action sweep above resistance followed by rejection (${failedPat.detail})`
                : `Bearish Break of Structure + 3-bar Fair Value Gap below PDL ₹${round2(pdl)}.`;
        }
        signals.push({
            strategyId: id,
            strategyName: 'Structure, FVG & Level Sweep',
            triggered,
            direction,
            confidenceScore: confidence,
            regimeCompatible: isEnabled(id),
            entryLevel,
            invalidationLevel,
            targetProjection,
            reason,
            conflicts: [],
        });
    }
    return signals;
}
