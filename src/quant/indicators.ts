import type { Candle, TechnicalSummary } from '../shared/types.ts';

/**
 * Applies corporate-action adjustment factor (adjClose / close) proportionally
 * across Open, High, Low, Close so splits/bonuses/dividends do not create artificial gaps.
 */
export function applyAdjustedCloseRatio(candles: Candle[]): Candle[] {
  return candles.map((c) => {
    if (!Number.isFinite(c.close) || c.close <= 0 || !Number.isFinite(c.adjClose) || c.adjClose <= 0) {
      return c;
    }
    const factor = c.adjClose / c.close;
    if (Math.abs(factor - 1) < 1e-6) return c;
    return {
      ...c,
      open: round2(c.open * factor),
      high: round2(c.high * factor),
      low: round2(c.low * factor),
      close: round2(c.adjClose),
      adjClose: round2(c.adjClose),
    };
  });
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function computeSMA(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = round2(sum / period);
  }
  return out;
}

export function computeEMA(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  const k = 2 / (period + 1);
  let seed = 0;
  for (let i = 0; i < period; i++) seed += values[i];
  let prev = seed / period;
  out[period - 1] = round2(prev);
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = round2(prev);
  }
  return out;
}

/**
 * Wilder's RSI-14
 */
export function computeRSI(closes: number[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum -= diff;
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : round2(100 - 100 / (1 + avgGain / avgLoss));

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : round2(100 - 100 / (1 + avgGain / avgLoss));
  }
  return out;
}

export function computeMACD(
  closes: number[],
  fast = 12,
  slow = 26,
  signalPeriod = 9,
): {
  macdLine: Array<number | null>;
  signalLine: Array<number | null>;
  histogram: Array<number | null>;
} {
  const emaFast = computeEMA(closes, fast);
  const emaSlow = computeEMA(closes, slow);
  const macdLine: Array<number | null> = closes.map((_, i) => {
    const f = emaFast[i];
    const s = emaSlow[i];
    return f !== null && s !== null ? round2(f - s) : null;
  });

  const validMacd: number[] = [];
  const validIndices: number[] = [];
  macdLine.forEach((v, i) => {
    if (v !== null) {
      validMacd.push(v);
      validIndices.push(i);
    }
  });

  const signalRaw = computeEMA(validMacd, signalPeriod);
  const signalLine: Array<number | null> = new Array(closes.length).fill(null);
  const histogram: Array<number | null> = new Array(closes.length).fill(null);

  signalRaw.forEach((sig, idx) => {
    const origIdx = validIndices[idx];
    if (sig !== null && macdLine[origIdx] !== null) {
      signalLine[origIdx] = sig;
      histogram[origIdx] = round2((macdLine[origIdx] as number) - sig);
    }
  });

  return { macdLine, signalLine, histogram };
}

export function computeBollinger(
  closes: number[],
  period = 20,
  mult = 2,
): {
  upper: Array<number | null>;
  middle: Array<number | null>;
  lower: Array<number | null>;
} {
  const middle = computeSMA(closes, period);
  const upper: Array<number | null> = new Array(closes.length).fill(null);
  const lower: Array<number | null> = new Array(closes.length).fill(null);

  for (let i = period - 1; i < closes.length; i++) {
    const mean = middle[i];
    if (mean === null) continue;
    let sqSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - mean;
      sqSum += d * d;
    }
    const std = Math.sqrt(sqSum / period);
    upper[i] = round2(mean + mult * std);
    lower[i] = round2(mean - mult * std);
  }
  return { upper, middle, lower };
}

export function computeATR(candles: Candle[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;

  const trs: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - prevClose),
      Math.abs(candles[i].low - prevClose),
    );
    trs.push(tr);
  }

  let atr = 0;
  for (let i = 1; i <= period; i++) atr += trs[i];
  atr /= period;
  out[period] = round2(atr);

  for (let i = period + 1; i < candles.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out[i] = round2(atr);
  }
  return out;
}

export function computeADX(
  candles: Candle[],
  period = 14,
): { adx: Array<number | null>; plusDI: Array<number | null>; minusDI: Array<number | null> } {
  const len = candles.length;
  const adx: Array<number | null> = new Array(len).fill(null);
  const plusDI: Array<number | null> = new Array(len).fill(null);
  const minusDI: Array<number | null> = new Array(len).fill(null);
  if (len < period * 2 + 1) return { adx, plusDI, minusDI };

  const trArr: number[] = new Array(len).fill(0);
  const plusDm: number[] = new Array(len).fill(0);
  const minusDm: number[] = new Array(len).fill(0);

  for (let i = 1; i < len; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    plusDm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    trArr[i] = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close),
    );
  }

  let smoothTr = 0;
  let smoothPlus = 0;
  let smoothMinus = 0;
  for (let i = 1; i <= period; i++) {
    smoothTr += trArr[i];
    smoothPlus += plusDm[i];
    smoothMinus += minusDm[i];
  }

  const dxArr: Array<number | null> = new Array(len).fill(null);
  for (let i = period; i < len; i++) {
    if (i > period) {
      smoothTr = smoothTr - smoothTr / period + trArr[i];
      smoothPlus = smoothPlus - smoothPlus / period + plusDm[i];
      smoothMinus = smoothMinus - smoothMinus / period + minusDm[i];
    }
    const pdi = smoothTr === 0 ? 0 : (100 * smoothPlus) / smoothTr;
    const mdi = smoothTr === 0 ? 0 : (100 * smoothMinus) / smoothTr;
    plusDI[i] = round2(pdi);
    minusDI[i] = round2(mdi);
    const diSum = pdi + mdi;
    dxArr[i] = diSum === 0 ? 0 : (100 * Math.abs(pdi - mdi)) / diSum;
  }

  let adxVal = 0;
  for (let i = period; i < period * 2; i++) {
    adxVal += dxArr[i] ?? 0;
  }
  adxVal /= period;
  adx[period * 2 - 1] = round2(adxVal);

  for (let i = period * 2; i < len; i++) {
    adxVal = (adxVal * (period - 1) + (dxArr[i] ?? 0)) / period;
    adx[i] = round2(adxVal);
  }

  return { adx, plusDI, minusDI };
}

export function computeSupertrend(
  candles: Candle[],
  period = 10,
  multiplier = 3,
): { values: Array<number | null>; directions: Array<'BULLISH' | 'BEARISH' | null> } {
  const atr = computeATR(candles, period);
  const values: Array<number | null> = new Array(candles.length).fill(null);
  const directions: Array<'BULLISH' | 'BEARISH' | null> = new Array(candles.length).fill(null);
  if (candles.length <= period) return { values, directions };

  let prevUpper = 0;
  let prevLower = 0;
  let prevTrend: 'BULLISH' | 'BEARISH' = 'BULLISH';

  for (let i = period; i < candles.length; i++) {
    const a = atr[i];
    if (a === null) continue;
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const basicUpper = hl2 + multiplier * a;
    const basicLower = hl2 - multiplier * a;

    if (i === period) {
      prevUpper = basicUpper;
      prevLower = basicLower;
      prevTrend = candles[i].close >= basicUpper ? 'BULLISH' : 'BEARISH';
      values[i] = round2(prevTrend === 'BULLISH' ? prevLower : prevUpper);
      directions[i] = prevTrend;
      continue;
    }

    const prevClose = candles[i - 1].close;
    const finalUpper = basicUpper < prevUpper || prevClose > prevUpper ? basicUpper : prevUpper;
    const finalLower = basicLower > prevLower || prevClose < prevLower ? basicLower : prevLower;

    let trend: 'BULLISH' | 'BEARISH' = prevTrend;
    if (prevTrend === 'BULLISH' && candles[i].close < finalLower) {
      trend = 'BEARISH';
    } else if (prevTrend === 'BEARISH' && candles[i].close > finalUpper) {
      trend = 'BULLISH';
    }

    prevUpper = finalUpper;
    prevLower = finalLower;
    prevTrend = trend;
    values[i] = round2(trend === 'BULLISH' ? finalLower : finalUpper);
    directions[i] = trend;
  }

  return { values, directions };
}

export function computeVWAP(candles: Candle[]): number | null {
  let cumPV = 0;
  let cumVol = 0;
  for (const c of candles) {
    if (c.volume <= 0) continue;
    const typical = (c.high + c.low + c.close) / 3;
    cumPV += typical * c.volume;
    cumVol += c.volume;
  }
  return cumVol > 0 ? round2(cumPV / cumVol) : null;
}

export function detectSupportResistance(candles: Candle[]): { supportLevels: number[]; resistanceLevels: number[] } {
  const recent = candles.slice(-90);
  if (recent.length < 10) {
    const last = candles[candles.length - 1];
    return {
      supportLevels: [round2(last.low)],
      resistanceLevels: [round2(last.high)],
    };
  }

  const latestClose = recent[recent.length - 1].close;
  const swingLows: number[] = [];
  const swingHighs: number[] = [];

  for (let i = 2; i < recent.length - 2; i++) {
    const l = recent[i].low;
    const h = recent[i].high;
    if (l <= recent[i - 1].low && l <= recent[i - 2].low && l <= recent[i + 1].low && l <= recent[i + 2].low) {
      swingLows.push(l);
    }
    if (h >= recent[i - 1].high && h >= recent[i - 2].high && h >= recent[i + 1].high && h >= recent[i + 2].high) {
      swingHighs.push(h);
    }
  }

  const supports = clusterLevels(swingLows.filter((p) => p < latestClose)).sort((a, b) => b - a).slice(0, 3);
  const resistances = clusterLevels(swingHighs.filter((p) => p > latestClose)).sort((a, b) => a - b).slice(0, 3);

  if (supports.length === 0) {
    supports.push(round2(Math.min(...recent.slice(-20).map((c) => c.low))));
  }
  if (resistances.length === 0) {
    resistances.push(round2(Math.max(...recent.slice(-20).map((c) => c.high))));
  }

  return { supportLevels: supports, resistanceLevels: resistances };
}

function clusterLevels(levels: number[]): number[] {
  const sorted = [...levels].sort((a, b) => a - b);
  const clustered: number[] = [];
  for (const lvl of sorted) {
    const existing = clustered.find((c) => Math.abs(c - lvl) / c < 0.015);
    if (!existing) {
      clustered.push(round2(lvl));
    }
  }
  return clustered;
}

export function buildTechnicalSummary(rawCandles: Candle[], intradayCandles?: Candle[]): TechnicalSummary {
  const candles = applyAdjustedCloseRatio(rawCandles);
  const closes = candles.map((c) => c.close);
  const lastIdx = candles.length - 1;
  const latest = candles[lastIdx];
  const prev = candles[Math.max(0, lastIdx - 1)];

  const sma20 = computeSMA(closes, 20);
  const sma50 = computeSMA(closes, 50);
  const sma200 = computeSMA(closes, 200);
  const ema9 = computeEMA(closes, 9);
  const ema21 = computeEMA(closes, 21);
  const rsi14 = computeRSI(closes, 14);
  const macd = computeMACD(closes, 12, 26, 9);
  const bb = computeBollinger(closes, 20, 2);
  const atr14 = computeATR(candles, 14);
  const adx = computeADX(candles, 14);
  const st = computeSupertrend(candles, 10, 3);

  const vwapSource = intradayCandles && intradayCandles.length > 0 ? intradayCandles.slice(-40) : candles.slice(-20);
  const vwap = computeVWAP(vwapSource);

  const pivot = round2((prev.high + prev.low + prev.close) / 3);
  const bc = round2((prev.high + prev.low) / 2);
  const tc = round2(pivot - bc + pivot);
  const r1 = round2(2 * pivot - prev.low);
  const s1 = round2(2 * pivot - prev.high);
  const r2 = round2(pivot + (prev.high - prev.low));
  const s2 = round2(pivot - (prev.high - prev.low));

  const lookback60 = candles.slice(-60);
  const swingHigh = round2(Math.max(...lookback60.map((c) => c.high)));
  const swingLow = round2(Math.min(...lookback60.map((c) => c.low)));
  const range = Math.max(0.01, swingHigh - swingLow);

  const avgVol20 =
    candles.slice(-21, -1).reduce((acc, c) => acc + c.volume, 0) /
    Math.max(1, candles.slice(-21, -1).length);
  const relativeVolume = avgVol20 > 0 ? round2(latest.volume / avgVol20) : null;

  const latestAtr = atr14[lastIdx];
  const latestBbU = bb.upper[lastIdx];
  const latestBbL = bb.lower[lastIdx];
  const latestBbM = bb.middle[lastIdx];

  const { supportLevels, resistanceLevels } = detectSupportResistance(candles);

  return {
    latestClose: round2(latest.close),
    sma20: sma20[lastIdx],
    sma50: sma50[lastIdx],
    sma200: sma200[lastIdx],
    ema9: ema9[lastIdx],
    ema21: ema21[lastIdx],
    rsi14: rsi14[lastIdx],
    macd: {
      macdLine: macd.macdLine[lastIdx],
      signalLine: macd.signalLine[lastIdx],
      histogram: macd.histogram[lastIdx],
    },
    bollinger: {
      upper: latestBbU,
      middle: latestBbM,
      lower: latestBbL,
      bandwidthPct:
        latestBbU !== null && latestBbL !== null && latestBbM !== null && latestBbM > 0
          ? round2(((latestBbU - latestBbL) / latestBbM) * 100)
          : null,
    },
    atr14: latestAtr,
    atrPct: latestAtr !== null && latest.close > 0 ? round2((latestAtr / latest.close) * 100) : null,
    adx14: adx.adx[lastIdx],
    plusDI: adx.plusDI[lastIdx],
    minusDI: adx.minusDI[lastIdx],
    vwap,
    supertrend: {
      value: st.values[lastIdx],
      direction: st.directions[lastIdx],
    },
    pivots: {
      pivot,
      bc: Math.min(bc, tc),
      tc: Math.max(bc, tc),
      r1,
      r2,
      s1,
      s2,
    },
    fibonacci: {
      swingHigh,
      swingLow,
      retracement382: round2(swingHigh - 0.382 * range),
      retracement500: round2(swingHigh - 0.5 * range),
      retracement618: round2(swingHigh - 0.618 * range),
    },
    supportLevels,
    resistanceLevels,
    relativeVolume,
    series: {
      sma20,
      sma50,
      ema9,
      ema21,
      rsi14,
      macdHist: macd.histogram,
      bbUpper: bb.upper,
      bbLower: bb.lower,
      supertrend: st.values,
    },
  };
}
