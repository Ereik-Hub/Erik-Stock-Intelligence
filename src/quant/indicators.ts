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

export function computeWMA(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  const weightSum = (period * (period + 1)) / 2;
  for (let i = period - 1; i < values.length; i++) {
    let weighted = 0;
    for (let j = 0; j < period; j++) {
      weighted += values[i - period + 1 + j] * (j + 1);
    }
    out[i] = round2(weighted / weightSum);
  }
  return out;
}

/**
 * Rolling session VWAP anchored by IST calendar day (resets each trading session when intraday bars are present).
 */
export function computeRollingVWAP(candles: Candle[]): Array<number | null> {
  const out: Array<number | null> = new Array(candles.length).fill(null);
  let currentDay = '';
  let cumPV = 0;
  let cumVol = 0;
  const istOffsetMs = 19_800_000; // +05:30 IST

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const istDay = new Date(c.timestamp + istOffsetMs).toISOString().slice(0, 10);
    if (istDay !== currentDay) {
      currentDay = istDay;
      cumPV = 0;
      cumVol = 0;
    }
    const typical = (c.high + c.low + c.close) / 3;
    const vol = c.volume > 0 ? c.volume : 1;
    cumPV += typical * vol;
    cumVol += vol;
    out[i] = cumVol > 0 ? round2(cumPV / cumVol) : null;
  }
  return out;
}

export function computeParabolicSAR(
  candles: Candle[],
  step = 0.02,
  maxStep = 0.2,
): Array<number | null> {
  const out: Array<number | null> = new Array(candles.length).fill(null);
  if (candles.length < 3) return out;

  let isUp = candles[1].close >= candles[0].close;
  let af = step;
  let ep = isUp ? Math.max(candles[0].high, candles[1].high) : Math.min(candles[0].low, candles[1].low);
  let sar = isUp ? candles[0].low : candles[0].high;
  out[1] = round2(sar);

  for (let i = 2; i < candles.length; i++) {
    const prev = candles[i - 1];
    const curr = candles[i];
    sar = sar + af * (ep - sar);

    if (isUp) {
      sar = Math.min(sar, prev.low, candles[i - 2].low);
      if (curr.low < sar) {
        isUp = false;
        sar = ep;
        ep = curr.low;
        af = step;
      } else {
        if (curr.high > ep) {
          ep = curr.high;
          af = Math.min(maxStep, af + step);
        }
      }
    } else {
      sar = Math.max(sar, prev.high, candles[i - 2].high);
      if (curr.high > sar) {
        isUp = true;
        sar = ep;
        ep = curr.high;
        af = step;
      } else {
        if (curr.low < ep) {
          ep = curr.low;
          af = Math.min(maxStep, af + step);
        }
      }
    }
    out[i] = round2(sar);
  }
  return out;
}

export function computeIchimoku(
  candles: Candle[],
  tenkanPeriod = 9,
  kijunPeriod = 26,
  senkouBPeriod = 52,
): {
  tenkan: Array<number | null>;
  kijun: Array<number | null>;
  senkouA: Array<number | null>;
  senkouB: Array<number | null>;
} {
  const len = candles.length;
  const midpoint = (endIdx: number, period: number): number | null => {
    if (endIdx < period - 1) return null;
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = endIdx - period + 1; j <= endIdx; j++) {
      if (candles[j].high > hi) hi = candles[j].high;
      if (candles[j].low < lo) lo = candles[j].low;
    }
    return round2((hi + lo) / 2);
  };

  const tenkan = candles.map((_, i) => midpoint(i, tenkanPeriod));
  const kijun = candles.map((_, i) => midpoint(i, kijunPeriod));
  const senkouA: Array<number | null> = new Array(len).fill(null);
  const senkouB: Array<number | null> = new Array(len).fill(null);

  for (let i = 0; i < len; i++) {
    const t = tenkan[i];
    const k = kijun[i];
    if (t !== null && k !== null) {
      senkouA[i] = round2((t + k) / 2);
    }
    senkouB[i] = midpoint(i, senkouBPeriod);
  }
  return { tenkan, kijun, senkouA, senkouB };
}

export function computeDonchian(
  candles: Candle[],
  period = 20,
): {
  upper: Array<number | null>;
  middle: Array<number | null>;
  lower: Array<number | null>;
} {
  const len = candles.length;
  const upper: Array<number | null> = new Array(len).fill(null);
  const middle: Array<number | null> = new Array(len).fill(null);
  const lower: Array<number | null> = new Array(len).fill(null);

  for (let i = period - 1; i < len; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (candles[j].high > hi) hi = candles[j].high;
      if (candles[j].low < lo) lo = candles[j].low;
    }
    upper[i] = round2(hi);
    lower[i] = round2(lo);
    middle[i] = round2((hi + lo) / 2);
  }
  return { upper, middle, lower };
}

export function computeKeltner(
  candles: Candle[],
  period = 20,
  mult = 2,
): {
  upper: Array<number | null>;
  middle: Array<number | null>;
  lower: Array<number | null>;
} {
  const closes = candles.map((c) => c.close);
  const middle = computeEMA(closes, period);
  const atr = computeATR(candles, Math.min(14, period));
  const upper: Array<number | null> = new Array(candles.length).fill(null);
  const lower: Array<number | null> = new Array(candles.length).fill(null);

  for (let i = 0; i < candles.length; i++) {
    const m = middle[i];
    const a = atr[i];
    if (m !== null && a !== null) {
      upper[i] = round2(m + mult * a);
      lower[i] = round2(m - mult * a);
    }
  }
  return { upper, middle, lower };
}

export function computeStochastic(
  candles: Candle[],
  kPeriod = 14,
  smoothK = 3,
  dPeriod = 3,
): {
  kLine: Array<number | null>;
  dLine: Array<number | null>;
} {
  const len = candles.length;
  const rawK: Array<number | null> = new Array(len).fill(null);

  for (let i = kPeriod - 1; i < len; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (candles[j].high > hi) hi = candles[j].high;
      if (candles[j].low < lo) lo = candles[j].low;
    }
    const span = hi - lo;
    rawK[i] = span <= 0 ? 50 : round2(((candles[i].close - lo) / span) * 100);
  }

  const smoothNullable = (src: Array<number | null>, win: number): Array<number | null> => {
    const out: Array<number | null> = new Array(src.length).fill(null);
    if (win <= 1) return [...src];
    for (let i = 0; i < src.length; i++) {
      let sum = 0;
      let count = 0;
      for (let j = i - win + 1; j <= i; j++) {
        if (j >= 0 && src[j] !== null) {
          sum += src[j] as number;
          count++;
        }
      }
      if (count === win) out[i] = round2(sum / win);
    }
    return out;
  };

  const kLine = smoothNullable(rawK, smoothK);
  const dLine = smoothNullable(kLine, dPeriod);
  return { kLine, dLine };
}

export function computeCCI(candles: Candle[], period = 20): Array<number | null> {
  const len = candles.length;
  const out: Array<number | null> = new Array(len).fill(null);
  if (period <= 1 || len < period) return out;
  const typicals = candles.map((c) => (c.high + c.low + c.close) / 3);

  for (let i = period - 1; i < len; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += typicals[j];
    const sma = sum / period;
    let madSum = 0;
    for (let j = i - period + 1; j <= i; j++) madSum += Math.abs(typicals[j] - sma);
    const mad = madSum / period;
    out[i] = mad === 0 ? 0 : round2((typicals[i] - sma) / (0.015 * mad));
  }
  return out;
}

export function computeWilliamsR(candles: Candle[], period = 14): Array<number | null> {
  const len = candles.length;
  const out: Array<number | null> = new Array(len).fill(null);
  if (period <= 0 || len < period) return out;

  for (let i = period - 1; i < len; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (candles[j].high > hi) hi = candles[j].high;
      if (candles[j].low < lo) lo = candles[j].low;
    }
    const span = hi - lo;
    out[i] = span <= 0 ? -50 : round2(((hi - candles[i].close) / span) * -100);
  }
  return out;
}

export function computeOBV(candles: Candle[]): number[] {
  if (candles.length === 0) return [];
  const out: number[] = [0];
  let obv = 0;
  for (let i = 1; i < candles.length; i++) {
    if (candles[i].close > candles[i - 1].close) obv += candles[i].volume;
    else if (candles[i].close < candles[i - 1].close) obv -= candles[i].volume;
    out.push(obv);
  }
  return out;
}

export function computeHeikinAshi(candles: Candle[]): Candle[] {
  if (candles.length === 0) return [];
  const out: Candle[] = [];
  let prevOpen = (candles[0].open + candles[0].close) / 2;
  let prevClose = (candles[0].open + candles[0].high + candles[0].low + candles[0].close) / 4;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const haClose = (c.open + c.high + c.low + c.close) / 4;
    const haOpen = i === 0 ? prevOpen : (prevOpen + prevClose) / 2;
    const haHigh = Math.max(c.high, haOpen, haClose);
    const haLow = Math.min(c.low, haOpen, haClose);
    out.push({
      ...c,
      open: round2(haOpen),
      high: round2(haHigh),
      low: round2(haLow),
      close: round2(haClose),
    });
    prevOpen = haOpen;
    prevClose = haClose;
  }
  return out;
}

