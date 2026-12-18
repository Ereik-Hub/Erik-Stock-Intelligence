import { evaluateComplianceGate } from './gates.js';
import { round2 } from './indicators.js';
export const DEFAULT_SCORING_MODELS = [
    {
        id: 'intraday-v1.0.0',
        horizon: 'intraday',
        label: 'Intraday Momentum & VWAP',
        version: '1.0.0',
        holdingWindow: 'Same trading session (09:15–15:20 IST)',
        maxStalenessSec: 15 * 60,
        minCandles: 20,
        isCalibrated: false,
        weights: {
            vwapAlignment: 25,
            emaCrossover: 25,
            rsiMomentum: 20,
            relativeVolume: 20,
            atrVolatility: 10,
        },
    },
    {
        id: 'btst-v1.0.0',
        horizon: 'btst',
        label: 'BTST Closing Strength & Follow-Through',
        version: '1.0.0',
        holdingWindow: '1–2 trading sessions (Overnight)',
        maxStalenessSec: 4 * 24 * 3600,
        minCandles: 30,
        isCalibrated: false,
        weights: {
            closingRangePosition: 30,
            volumeExpansion: 25,
            emaTrend: 25,
            overnightAtrGuard: 20,
        },
    },
    {
        id: 'swing-v1.0.0',
        horizon: 'swing',
        label: 'Swing Trend & Pullback Matrix',
        version: '1.0.0',
        holdingWindow: '5–20 trading sessions',
        maxStalenessSec: 5 * 24 * 3600,
        minCandles: 60,
        isCalibrated: false,
        weights: {
            movingAverageStack: 30,
            adxTrendStrength: 20,
            rsiZone: 20,
            macdHistogram: 15,
            supertrendAlignment: 15,
        },
    },
    {
        id: 'short_term-v1.0.0',
        horizon: 'short_term',
        label: 'Short-Term Momentum & Earnings Catalyst',
        version: '1.0.0',
        holdingWindow: '1–3 months',
        maxStalenessSec: 5 * 24 * 3600,
        minCandles: 90,
        isCalibrated: false,
        weights: {
            priceMomentum60d: 30,
            sma50Alignment: 20,
            earningsGrowth: 30,
            valuationGuard: 20,
        },
    },
    {
        id: 'long_term-v1.0.0',
        horizon: 'long_term',
        label: 'Long-Term Quality & Intrinsic Value',
        version: '1.0.0',
        holdingWindow: '12–36+ months',
        maxStalenessSec: 7 * 24 * 3600,
        minCandles: 120,
        isCalibrated: false,
        weights: {
            capitalEfficiency: 30,
            balanceSheetSafety: 25,
            cashFlowAndMargins: 25,
            valuationMargin: 20,
        },
    },
    {
        id: 'multibagger-v1.0.0',
        horizon: 'multibagger',
        label: 'Multibagger & Hidden-Value Screener',
        version: '1.0.0',
        holdingWindow: '3–5+ years',
        maxStalenessSec: 7 * 24 * 3600,
        minCandles: 120,
        isCalibrated: false,
        weights: {
            pegValuation: 25,
            roceEfficiency: 25,
            lowLeverage: 20,
            growthRunway: 30,
        },
    },
];
function clampScore(v) {
    return Math.max(0, Math.min(100, Math.round(v)));
}
function stanceFromScore(score) {
    if (score >= 65)
        return 'Positive';
    if (score >= 42)
        return 'Neutral';
    return 'Negative';
}
function bandFromScore(score) {
    if (score >= 75)
        return 'Strong';
    if (score >= 58)
        return 'Constructive';
    if (score >= 42)
        return 'Neutral';
    return 'Weak';
}
export function scoreStockHorizon(params) {
    const { horizon, quote, candles, technicals, fundamentals, modelOverride, gateOverride, nowMs } = params;
    const baseModel = DEFAULT_SCORING_MODELS.find((m) => m.horizon === horizon) ?? DEFAULT_SCORING_MODELS[2];
    const model = {
        ...baseModel,
        ...modelOverride,
        weights: { ...baseModel.weights, ...(modelOverride?.weights ?? {}) },
    };
    const gate = evaluateComplianceGate(quote, candles, horizon, {
        minCandles: model.minCandles,
        maxStalenessSec: model.maxStalenessSec,
        ...gateOverride,
    }, nowMs);
    const factors = [];
    const supporting = [];
    const contradictory = [];
    const price = quote.price;
    const atr = technicals.atr14 ?? round2(price * 0.02);
    if (horizon === 'intraday') {
        const w = model.weights;
        const vwap = technicals.vwap ?? price;
        const vwapDiffPct = ((price - vwap) / vwap) * 100;
        const vwapScore = clampScore(vwapDiffPct >= 0 && vwapDiffPct <= 2.5 ? 78 : vwapDiffPct > 2.5 ? 52 : 30);
        factors.push({
            factor: 'VWAP Deviation',
            weightPct: w.vwapAlignment ?? 25,
            rawValue: `₹${vwap.toFixed(2)} (${vwapDiffPct >= 0 ? '+' : ''}${vwapDiffPct.toFixed(2)}%)`,
            subscore: vwapScore,
            stance: stanceFromScore(vwapScore),
        });
        const e9 = technicals.ema9 ?? price;
        const e21 = technicals.ema21 ?? price;
        const emaBull = e9 > e21;
        const emaScore = clampScore(emaBull && price > e9 ? 84 : emaBull ? 66 : 32);
        factors.push({
            factor: 'EMA 9/21 Alignment',
            weightPct: w.emaCrossover ?? 25,
            rawValue: `EMA9 ₹${e9.toFixed(2)} / EMA21 ₹${e21.toFixed(2)}`,
            subscore: emaScore,
            stance: stanceFromScore(emaScore),
        });
        const rsi = technicals.rsi14 ?? 50;
        const rsiScore = clampScore(rsi >= 55 && rsi <= 72 ? 80 : rsi > 72 ? 48 : rsi >= 45 ? 55 : 30);
        factors.push({
            factor: 'RSI-14 Intraday Momentum',
            weightPct: w.rsiMomentum ?? 20,
            rawValue: rsi.toFixed(1),
            subscore: rsiScore,
            stance: stanceFromScore(rsiScore),
        });
        const rvol = technicals.relativeVolume ?? 1;
        const volScore = clampScore(rvol >= 1.5 ? 88 : rvol >= 1.1 ? 68 : rvol >= 0.8 ? 48 : 25);
        factors.push({
            factor: 'Relative Volume Surge',
            weightPct: w.relativeVolume ?? 20,
            rawValue: `${rvol.toFixed(2)}x 20D avg`,
            subscore: volScore,
            stance: stanceFromScore(volScore),
        });
        const atrPct = technicals.atrPct ?? 1.8;
        const atrScore = clampScore(atrPct >= 1.0 && atrPct <= 3.5 ? 76 : atrPct > 4.5 ? 35 : 55);
        factors.push({
            factor: 'ATR Volatility Window',
            weightPct: w.atrVolatility ?? 10,
            rawValue: `${atrPct.toFixed(2)}%`,
            subscore: atrScore,
            stance: stanceFromScore(atrScore),
        });
    }
    else if (horizon === 'btst') {
        const w = model.weights;
        const dayRange = Math.max(0.01, quote.dayHigh - quote.dayLow);
        const closePos = ((price - quote.dayLow) / dayRange) * 100;
        const closeScore = clampScore(closePos >= 75 ? 86 : closePos >= 55 ? 65 : 34);
        factors.push({
            factor: 'Closing Strength in Day Range',
            weightPct: w.closingRangePosition ?? 30,
            rawValue: `${closePos.toFixed(0)}% of H-L range`,
            subscore: closeScore,
            stance: stanceFromScore(closeScore),
        });
        const rvol = technicals.relativeVolume ?? 1;
        const volScore = clampScore(rvol >= 1.35 ? 85 : rvol >= 1.0 ? 62 : 35);
        factors.push({
            factor: 'Volume Expansion',
            weightPct: w.volumeExpansion ?? 25,
            rawValue: `${rvol.toFixed(2)}x`,
            subscore: volScore,
            stance: stanceFromScore(volScore),
        });
        const e9 = technicals.ema9 ?? price;
        const e21 = technicals.ema21 ?? price;
        const trendScore = clampScore(price > e9 && e9 > e21 ? 82 : price > e21 ? 60 : 30);
        factors.push({
            factor: 'Short-Term EMA Trend',
            weightPct: w.emaTrend ?? 25,
            rawValue: price > e9 ? 'Above EMA9 & EMA21' : 'Below EMA9',
            subscore: trendScore,
            stance: stanceFromScore(trendScore),
        });
        const atrPct = technicals.atrPct ?? 2;
        const gapGuard = clampScore(atrPct <= 3.2 ? 75 : atrPct <= 4.5 ? 52 : 28);
        factors.push({
            factor: 'Overnight Gap-Risk ATR Guard',
            weightPct: w.overnightAtrGuard ?? 20,
            rawValue: `ATR ${atrPct.toFixed(2)}%`,
            subscore: gapGuard,
            stance: stanceFromScore(gapGuard),
        });
    }
    else if (horizon === 'swing') {
        const w = model.weights;
        const s20 = technicals.sma20 ?? price;
        const s50 = technicals.sma50 ?? price;
        const s200 = technicals.sma200 ?? price;
        const stackHits = [price > s20, s20 > s50, price > s200].filter(Boolean).length;
        const maScore = clampScore(stackHits === 3 ? 88 : stackHits === 2 ? 66 : stackHits === 1 ? 45 : 22);
        factors.push({
            factor: '20/50/200 DMA Stack',
            weightPct: w.movingAverageStack ?? 30,
            rawValue: `${stackHits}/3 MAs aligned`,
            subscore: maScore,
            stance: stanceFromScore(maScore),
        });
        const adx = technicals.adx14 ?? 18;
        const plusDi = technicals.plusDI ?? 20;
        const minusDi = technicals.minusDI ?? 20;
        const adxScore = clampScore(adx >= 25 && plusDi > minusDi ? 85 : adx >= 20 ? 60 : 38);
        factors.push({
            factor: 'ADX-14 Trend Strength',
            weightPct: w.adxTrendStrength ?? 20,
            rawValue: `ADX ${adx.toFixed(1)} (+DI ${plusDi.toFixed(1)} / -DI ${minusDi.toFixed(1)})`,
            subscore: adxScore,
            stance: stanceFromScore(adxScore),
        });
        const rsi = technicals.rsi14 ?? 50;
        const rsiScore = clampScore(rsi >= 48 && rsi <= 68 ? 82 : rsi < 40 ? 45 : rsi > 75 ? 40 : 58);
        factors.push({
            factor: 'RSI-14 Swing Zone',
            weightPct: w.rsiZone ?? 20,
            rawValue: rsi.toFixed(1),
            subscore: rsiScore,
            stance: stanceFromScore(rsiScore),
        });
        const hist = technicals.macd.histogram ?? 0;
        const macdScore = clampScore(hist > 0 ? 78 : 38);
        factors.push({
            factor: 'MACD Histogram',
            weightPct: w.macdHistogram ?? 15,
            rawValue: hist.toFixed(2),
            subscore: macdScore,
            stance: stanceFromScore(macdScore),
        });
        const stBull = technicals.supertrend.direction === 'BULLISH';
        const stScore = stBull ? 80 : 30;
        factors.push({
            factor: 'Supertrend (10,3)',
            weightPct: w.supertrendAlignment ?? 15,
            rawValue: `${technicals.supertrend.direction ?? 'N/A'} @ ₹${technicals.supertrend.value?.toFixed(2) ?? '—'}`,
            subscore: stScore,
            stance: stanceFromScore(stScore),
        });
    }
    else if (horizon === 'short_term') {
        const w = model.weights;
        const baseIdx = Math.max(0, candles.length - 61);
        const baseClose = candles[baseIdx]?.close ?? price;
        const ret60 = ((price - baseClose) / Math.max(0.01, baseClose)) * 100;
        const momScore = clampScore(ret60 >= 8 ? 85 : ret60 >= 2 ? 68 : ret60 >= -4 ? 48 : 26);
        factors.push({
            factor: '60-Session Price Momentum',
            weightPct: w.priceMomentum60d ?? 30,
            rawValue: `${ret60 >= 0 ? '+' : ''}${ret60.toFixed(1)}%`,
            subscore: momScore,
            stance: stanceFromScore(momScore),
        });
        const s50 = technicals.sma50 ?? price;
        const s50Score = clampScore(price > s50 ? 78 : 36);
        factors.push({
            factor: '50 DMA Structure',
            weightPct: w.sma50Alignment ?? 20,
            rawValue: `₹${s50.toFixed(2)}`,
            subscore: s50Score,
            stance: stanceFromScore(s50Score),
        });
        const eg = fundamentals.earningsGrowthYoYPct;
        const egScore = clampScore(eg === null ? 45 : eg >= 18 ? 88 : eg >= 8 ? 68 : eg >= 0 ? 48 : 25);
        factors.push({
            factor: 'Earnings Growth YoY',
            weightPct: w.earningsGrowth ?? 30,
            rawValue: eg !== null ? `${eg.toFixed(1)}%` : 'Unavailable',
            subscore: egScore,
            stance: stanceFromScore(egScore),
        });
        const pe = fundamentals.trailingPE;
        const valScore = clampScore(pe === null ? 45 : pe <= 24 ? 82 : pe <= 38 ? 62 : 34);
        factors.push({
            factor: 'Trailing P/E Valuation Guard',
            weightPct: w.valuationGuard ?? 20,
            rawValue: pe !== null ? `${pe.toFixed(1)}x` : 'Unavailable',
            subscore: valScore,
            stance: stanceFromScore(valScore),
        });
    }
    else if (horizon === 'long_term') {
        const w = model.weights;
        const roce = fundamentals.rocePct ?? fundamentals.roePct;
        const capScore = clampScore(roce === null ? 45 : roce >= 20 ? 90 : roce >= 14 ? 72 : roce >= 9 ? 50 : 25);
        factors.push({
            factor: 'Capital Efficiency (ROCE/ROE)',
            weightPct: w.capitalEfficiency ?? 30,
            rawValue: roce !== null ? `${roce.toFixed(1)}%` : 'Unavailable',
            subscore: capScore,
            stance: stanceFromScore(capScore),
        });
        const de = fundamentals.debtToEquity;
        const bsScore = clampScore(de === null ? 45 : de <= 0.35 ? 88 : de <= 0.8 ? 68 : de <= 1.4 ? 45 : 22);
        factors.push({
            factor: 'Balance Sheet Leverage (D/E)',
            weightPct: w.balanceSheetSafety ?? 25,
            rawValue: de !== null ? `${de.toFixed(2)}x` : 'Unavailable',
            subscore: bsScore,
            stance: stanceFromScore(bsScore),
        });
        const fcfY = fundamentals.fcfYieldPct;
        const opm = fundamentals.operatingMarginPct;
        const cfScore = clampScore(fcfY !== null && opm !== null
            ? (fcfY > 2.5 ? 45 : fcfY > 0 ? 30 : 10) + (opm >= 18 ? 45 : opm >= 10 ? 30 : 15)
            : 45);
        factors.push({
            factor: 'Cash Flow & Operating Margin',
            weightPct: w.cashFlowAndMargins ?? 25,
            rawValue: `OPM ${opm !== null ? opm.toFixed(1) + '%' : 'N/A'} · FCFY ${fcfY !== null ? fcfY.toFixed(1) + '%' : 'N/A'}`,
            subscore: cfScore,
            stance: stanceFromScore(cfScore),
        });
        const pe = fundamentals.trailingPE;
        const graham = fundamentals.grahamNumber;
        const marginScore = clampScore(graham !== null && price <= graham * 1.15
            ? 85
            : pe !== null && pe <= 28
                ? 70
                : pe !== null && pe <= 45
                    ? 50
                    : 32);
        factors.push({
            factor: 'Valuation Margin of Safety',
            weightPct: w.valuationMargin ?? 20,
            rawValue: `P/E ${pe !== null ? pe.toFixed(1) + 'x' : 'N/A'} · Graham ₹${graham ?? 'N/A'}`,
            subscore: marginScore,
            stance: stanceFromScore(marginScore),
        });
    }
    else {
        // multibagger
        const w = model.weights;
        const peg = fundamentals.pegRatio;
        const pegScore = clampScore(peg === null ? 42 : peg > 0 && peg <= 1.2 ? 90 : peg <= 1.8 ? 70 : 32);
        factors.push({
            factor: 'PEG Valuation Discount',
            weightPct: w.pegValuation ?? 25,
            rawValue: peg !== null ? `${peg.toFixed(2)}x` : 'Unavailable',
            subscore: pegScore,
            stance: stanceFromScore(pegScore),
        });
        const roce = fundamentals.rocePct ?? fundamentals.roePct;
        const roceScore = clampScore(roce === null ? 42 : roce >= 22 ? 92 : roce >= 16 ? 72 : 35);
        factors.push({
            factor: 'ROCE Compounding Engine',
            weightPct: w.roceEfficiency ?? 25,
            rawValue: roce !== null ? `${roce.toFixed(1)}%` : 'Unavailable',
            subscore: roceScore,
            stance: stanceFromScore(roceScore),
        });
        const de = fundamentals.debtToEquity;
        const levScore = clampScore(de === null ? 45 : de <= 0.3 ? 90 : de <= 0.7 ? 65 : 25);
        factors.push({
            factor: 'Low Debt Structural Runway',
            weightPct: w.lowLeverage ?? 20,
            rawValue: de !== null ? `${de.toFixed(2)}x` : 'Unavailable',
            subscore: levScore,
            stance: stanceFromScore(levScore),
        });
        const revG = fundamentals.revenueGrowthYoYPct;
        const egG = fundamentals.earningsGrowthYoYPct;
        const mcap = fundamentals.marketCapCr;
        const runwayBase = (revG !== null && revG >= 15 ? 40 : revG !== null && revG >= 8 ? 25 : 10) +
            (egG !== null && egG >= 20 ? 40 : egG !== null && egG >= 10 ? 25 : 10) +
            (mcap !== null && mcap < 75000 ? 15 : 8);
        const runwayScore = clampScore(runwayBase);
        factors.push({
            factor: 'Growth Runway & Scale',
            weightPct: w.growthRunway ?? 30,
            rawValue: `Rev ${revG !== null ? revG.toFixed(1) + '%' : 'N/A'} · EPS ${egG !== null ? egG.toFixed(1) + '%' : 'N/A'}`,
            subscore: runwayScore,
            stance: stanceFromScore(runwayScore),
        });
    }
    const totalWeight = Math.max(1, factors.reduce((s, f) => s + f.weightPct, 0));
    const weightedSum = factors.reduce((s, f) => s + f.subscore * f.weightPct, 0);
    const researchScore = gate.status === 'APPROVED' ? clampScore(weightedSum / totalWeight) : 0;
    for (const f of factors) {
        if (f.stance === 'Positive') {
            supporting.push(`${f.factor} scored ${f.subscore}/100 (${f.rawValue}).`);
        }
        else if (f.stance === 'Negative') {
            contradictory.push(`${f.factor} is weak at ${f.subscore}/100 (${f.rawValue}).`);
        }
    }
    if (fundamentals.missingFields.length > 0) {
        contradictory.push(`Missing fundamental disclosures: ${fundamentals.missingFields.join(', ')}.`);
    }
    if (gate.status !== 'APPROVED') {
        contradictory.unshift(...gate.reasons);
    }
    if (supporting.length === 0) {
        supporting.push(`Active price reference verified at ₹${price.toFixed(2)} as of ${quote.dataTimestamp}.`);
    }
    if (contradictory.length === 0) {
        contradictory.push('Monitor broader NIFTY 50 volatility and sector rotation shifts before position sizing.');
    }
    // Horizon-appropriate stop loss and target scenarios grounded in ATR & S/R levels
    const atrMultStop = horizon === 'intraday' ? 1.0 : horizon === 'btst' ? 1.3 : horizon === 'swing' ? 1.6 : horizon === 'short_term' ? 2.2 : 3.0;
    const atrMultTarget = horizon === 'intraday' ? 2.0 : horizon === 'btst' ? 2.6 : horizon === 'swing' ? 3.5 : horizon === 'short_term' ? 5.0 : 8.0;
    const nearestSupport = technicals.supportLevels[0] ?? round2(price - atr * atrMultStop);
    const stopLoss = round2(Math.max(0.05, Math.min(price - atr * atrMultStop, nearestSupport * 0.992)));
    const invalidationLevel = round2(Math.max(0.05, stopLoss - atr * 0.35));
    const conservative = round2(price + atr * atrMultTarget * 0.7);
    const base = round2(price + atr * atrMultTarget);
    const stretch = round2(price + atr * atrMultTarget * 1.45);
    const riskPerShare = Math.max(0.01, price - stopLoss);
    const rewardToRisk = round2((base - price) / riskPerShare);
    const entryCondition = gate.status !== 'APPROVED'
        ? 'SIGNAL REJECTED BY COMPLIANCE GATE — Do not initiate positions until fresh, liquid data is restored.'
        : horizon === 'intraday'
            ? `Enter above VWAP ₹${(technicals.vwap ?? price).toFixed(2)} with EMA9 > EMA21 confirmation and relative volume >= 1.1x.`
            : horizon === 'btst'
                ? `Confirm close in top 30% of session range above ₹${(technicals.ema9 ?? price).toFixed(2)} with no negative post-close corporate filing.`
                : horizon === 'swing'
                    ? technicals.supertrend.direction === 'BULLISH'
                        ? `Enter on sustained hold above SMA20 ₹${(technicals.sma20 ?? price).toFixed(2)} with Supertrend BULLISH support.`
                        : `Wait for reclaim above SMA20 ₹${(technicals.sma20 ?? price).toFixed(2)} and Supertrend flip from BEARISH to BULLISH.`
                    : `Accumulate in staggered tranches near support ₹${nearestSupport.toFixed(2)}–₹${price.toFixed(2)} subject to quarterly earnings continuity.`;
    return {
        symbol: quote.symbol,
        ticker: quote.ticker,
        exchange: quote.exchange,
        companyName: quote.companyName,
        horizon,
        modelVersion: `${horizon}-v${model.version}`,
        researchScore,
        isCalibratedProbability: false,
        scoreBand: gate.status === 'APPROVED' ? bandFromScore(researchScore) : 'Halted',
        gateStatus: gate.status,
        gateReasons: gate.reasons,
        entryCondition,
        entryPrice: round2(price),
        targetScenarios: { conservative, base, stretch },
        stopLoss,
        invalidationLevel,
        holdingPeriod: model.holdingWindow,
        supportLevels: technicals.supportLevels,
        resistanceLevels: technicals.resistanceLevels,
        rewardToRisk,
        factorBreakdown: factors,
        supportingEvidence: supporting,
        contradictoryEvidence: contradictory,
        citations: [
            {
                title: `${quote.ticker} Market Quote & OHLCV Feed`,
                url: quote.sourceUrl,
                source: quote.sourceName,
                publishedAt: quote.dataTimestamp,
            },
        ],
        dataTimestamp: quote.dataTimestamp,
        disclaimer: 'Composite Research Score (0–100) is an uncalibrated deterministic factor summary, not a calibrated probability of profit. Past performance and backtests do not guarantee future returns.',
    };
}
export function buildHorizonScanRow(report, sector) {
    const stopLossPct = report.entryPrice > 0
        ? round2(((report.entryPrice - report.stopLoss) / report.entryPrice) * 100)
        : 0;
    return {
        symbol: report.symbol,
        ticker: report.ticker,
        exchange: report.exchange,
        companyName: report.companyName,
        sector,
        horizon: report.horizon,
        researchScore: report.researchScore,
        scoreBand: report.scoreBand,
        gateStatus: report.gateStatus,
        entryPrice: report.entryPrice,
        targetConservative: report.targetScenarios.conservative,
        targetBase: report.targetScenarios.base,
        targetStretch: report.targetScenarios.stretch,
        stopLoss: report.stopLoss,
        stopLossPct,
        invalidationLevel: report.invalidationLevel,
        rewardToRisk: report.rewardToRisk,
        entryCondition: report.entryCondition,
        dataTimestamp: report.dataTimestamp,
    };
}
export function filterHorizonScanRows(rows, options = {}) {
    const minScore = Number.isFinite(options.minScore) ? Number(options.minScore) : 58;
    const minRR = Number.isFinite(options.minRewardToRisk) ? Number(options.minRewardToRisk) : 1.5;
    const approvedOnly = options.approvedOnly ?? true;
    const filtered = rows.filter((row) => {
        const validTradeLevels = row.entryPrice > 0 &&
            row.stopLoss > 0 &&
            row.stopLoss < row.entryPrice &&
            row.targetBase > row.entryPrice &&
            row.targetConservative > row.entryPrice &&
            row.targetStretch >= row.targetBase;
        if (!validTradeLevels)
            return false;
        if (approvedOnly && row.gateStatus !== 'APPROVED')
            return false;
        if (row.researchScore < minScore)
            return false;
        if (row.rewardToRisk < minRR)
            return false;
        return true;
    });
    return filtered.sort((a, b) => {
        const aApp = a.gateStatus === 'APPROVED' ? 1 : 0;
        const bApp = b.gateStatus === 'APPROVED' ? 1 : 0;
        if (bApp !== aApp)
            return bApp - aApp;
        if (b.researchScore !== a.researchScore)
            return b.researchScore - a.researchScore;
        return b.rewardToRisk - a.rewardToRisk;
    });
}
