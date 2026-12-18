import type { Candle, GateStatus, HorizonId, QuoteSnapshot } from '../shared/types.js';

export interface GateCheckConfig {
  minCandles: number;
  maxStalenessSec: number;
  minAvgTurnoverInr: number;
  simulateStaleReject?: boolean;
}

export const DEFAULT_GATE_CONFIGS: Record<HorizonId, GateCheckConfig> = {
  intraday: {
    minCandles: 20,
    maxStalenessSec: 15 * 60, // 15 minutes during active market hours
    minAvgTurnoverInr: 2_00_00_000, // Rs 2 Cr
  },
  btst: {
    minCandles: 30,
    maxStalenessSec: 4 * 24 * 3600,
    minAvgTurnoverInr: 2_00_00_000,
  },
  swing: {
    minCandles: 60,
    maxStalenessSec: 5 * 24 * 3600,
    minAvgTurnoverInr: 1_00_00_000,
  },
  short_term: {
    minCandles: 90,
    maxStalenessSec: 5 * 24 * 3600,
    minAvgTurnoverInr: 1_00_00_000,
  },
  long_term: {
    minCandles: 120,
    maxStalenessSec: 7 * 24 * 3600,
    minAvgTurnoverInr: 50_00_000,
  },
  multibagger: {
    minCandles: 120,
    maxStalenessSec: 7 * 24 * 3600,
    minAvgTurnoverInr: 25_00_000,
  },
};

/**
 * Checks whether NSE/BSE is currently inside regular cash session (Mon-Fri, 09:15 - 15:30 IST).
 */
export function isIndianMarketOpen(nowMs = Date.now()): boolean {
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const ist = new Date(nowMs + istOffsetMs);
  const day = ist.getUTCDay();
  if (day === 0 || day === 6) return false;
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30;
}

export function evaluateComplianceGate(
  quote: QuoteSnapshot,
  candles: Candle[],
  horizon: HorizonId,
  overrideConfig?: Partial<GateCheckConfig>,
  nowMs = Date.now(),
): { status: GateStatus; reasons: string[] } {
  const cfg = { ...DEFAULT_GATE_CONFIGS[horizon], ...overrideConfig };
  const reasons: string[] = [];

  if (cfg.simulateStaleReject) {
    reasons.push('Compliance simulation active: forced stale-data rejection gate triggered.');
    return { status: 'REJECTED_STALE', reasons };
  }

  if (!Number.isFinite(quote.price) || quote.price <= 0) {
    reasons.push('Missing or invalid last traded price (LTP <= 0).');
    return { status: 'REJECTED_STALE', reasons };
  }

  if (candles.length < cfg.minCandles) {
    reasons.push(
      `Insufficient historical candle depth: received ${candles.length}, required ${cfg.minCandles} for ${horizon}.`,
    );
    return { status: 'REJECTED_RISK', reasons };
  }

  const latestCandleMs = candles[candles.length - 1].timestamp;
  const ageSec = Math.max(0, (nowMs - latestCandleMs) / 1000);

  if (horizon === 'intraday') {
    // Only enforce strict 15m intraday staleness during active NSE/BSE hours; outside hours allow up to 4 days (weekend/holidays)
    const allowedSec = isIndianMarketOpen(nowMs) ? cfg.maxStalenessSec : 4 * 24 * 3600;
    if (ageSec > allowedSec) {
      reasons.push(
        `Intraday feed is stale (${Math.round(ageSec / 60)}m old; max ${Math.round(allowedSec / 60)}m allowed). Signal blocked.`,
      );
      return { status: 'REJECTED_STALE', reasons };
    }
  } else if (ageSec > cfg.maxStalenessSec) {
    reasons.push(
      `Daily market data is stale (${(ageSec / 86400).toFixed(1)} days old; max ${(cfg.maxStalenessSec / 86400).toFixed(1)} days).`,
    );
    return { status: 'REJECTED_STALE', reasons };
  }

  // Liquidity & zero-volume / circuit-lock check
  const recentVol = candles.slice(-20).reduce((s, c) => s + c.volume, 0) / Math.min(20, candles.length);
  const avgTurnoverInr = recentVol * quote.price;
  if (recentVol <= 0 || avgTurnoverInr < cfg.minAvgTurnoverInr) {
    reasons.push(
      `Liquidity risk gate: 20-day avg turnover ₹${(avgTurnoverInr / 1e7).toFixed(2)} Cr is below minimum threshold.`,
    );
    return { status: 'REJECTED_RISK', reasons };
  }

  // Circuit-lock check: if high === low and |changePct| >= 4.9%
  if (
    quote.dayHigh > 0 &&
    Math.abs(quote.dayHigh - quote.dayLow) < 0.01 &&
    Math.abs(quote.changePct) >= 4.9
  ) {
    reasons.push('Possible upper/lower circuit lock detected (zero intraday range with >=4.9% move).');
    return { status: 'REJECTED_RISK', reasons };
  }

  reasons.push('Data freshness, candle depth, liquidity, and price-integrity checks passed.');
  return { status: 'APPROVED', reasons };
}
