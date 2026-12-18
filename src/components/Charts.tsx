import React, { useMemo, useState } from 'react';
import type { BacktestResult, Candle, SectorRotationRow, TechnicalSummary } from '../shared/types.ts';

interface CandlestickChartProps {
  candles: Candle[];
  technicals: TechnicalSummary;
  overlays: {
    sma20: boolean;
    sma50: boolean;
    ema9: boolean;
    bollinger: boolean;
    supertrend: boolean;
    levels: boolean;
  };
  height?: number;
}

export const CandlestickTechnicalChart: React.FC<CandlestickChartProps> = ({
  candles,
  technicals,
  overlays,
  height = 360,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const sliceCount = Math.min(90, candles.length);
  const startIdx = candles.length - sliceCount;
  const visible = useMemo(() => candles.slice(startIdx), [candles, startIdx]);

  if (visible.length === 0) {
    return (
      <div className="h-72 flex items-center justify-center border border-slate-200 dark:border-slate-800 rounded-lg text-sm text-slate-500">
        No OHLCV candles available for charting.
      </div>
    );
  }

  const width = 920;
  const padLeft = 14;
  const padRight = 68;
  const padTop = 18;
  const volumeHeight = 54;
  const chartBottom = height - volumeHeight - 24;
  const plotW = width - padLeft - padRight;
  const plotH = chartBottom - padTop;

  let minP = Infinity;
  let maxP = -Infinity;
  let maxVol = 1;

  for (let i = 0; i < visible.length; i++) {
    const c = visible[i];
    if (c.low < minP) minP = c.low;
    if (c.high > maxP) maxP = c.high;
    if (c.volume > maxVol) maxVol = c.volume;
    const gIdx = startIdx + i;
    if (overlays.bollinger) {
      const u = technicals.series.bbUpper[gIdx];
      const l = technicals.series.bbLower[gIdx];
      if (u !== null && u > maxP) maxP = u;
      if (l !== null && l < minP) minP = l;
    }
  }

  const padRange = Math.max(0.5, (maxP - minP) * 0.06);
  minP -= padRange;
  maxP += padRange;
  const pSpan = Math.max(0.01, maxP - minP);

  const yOf = (price: number) => padTop + ((maxP - price) / pSpan) * plotH;
  const stepX = plotW / Math.max(1, visible.length);
  const xOf = (i: number) => padLeft + i * stepX + stepX / 2;
  const candleW = Math.max(2, Math.min(8, stepX * 0.65));

  const buildPath = (arr: Array<number | null>) => {
    let d = '';
    for (let i = 0; i < visible.length; i++) {
      const val = arr[startIdx + i];
      if (val === null || val === undefined) continue;
      const x = xOf(i).toFixed(1);
      const y = yOf(val).toFixed(1);
      d += d === '' ? `M ${x} ${y}` : ` L ${x} ${y}`;
    }
    return d;
  };

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => maxP - t * pSpan);
  const activeCandle = hoverIdx !== null ? visible[hoverIdx] : visible[visible.length - 1];

  return (
    <div className="w-full select-none">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2 text-xs text-slate-600 dark:text-slate-400 font-mono-tabular">
        <div className="flex flex-wrap items-center gap-4">
          <span className="font-medium text-slate-900 dark:text-slate-100">{activeCandle.isoDate}</span>
          <span>O {activeCandle.open.toFixed(2)}</span>
          <span>H {activeCandle.high.toFixed(2)}</span>
          <span>L {activeCandle.low.toFixed(2)}</span>
          <span>C {activeCandle.close.toFixed(2)}</span>
          <span>Vol {(activeCandle.volume / 1000).toFixed(1)}K</span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          {overlays.sma20 && <span className="text-blue-600 dark:text-blue-400">SMA20</span>}
          {overlays.sma50 && <span className="text-amber-600 dark:text-amber-400">SMA50</span>}
          {overlays.ema9 && <span className="text-violet-600 dark:text-violet-400">EMA9</span>}
          {overlays.bollinger && <span className="text-slate-500">BB(20,2)</span>}
          {overlays.supertrend && <span className="text-emerald-600 dark:text-emerald-400">Supertrend</span>}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block border border-[#E7E8EA] dark:border-white/[0.06] rounded-[16px] bg-white dark:bg-[#121212]"
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * width - padLeft;
          const idx = Math.floor(relX / stepX);
          if (idx >= 0 && idx < visible.length) setHoverIdx(idx);
        }}
      >
        {/* Horizontal price grid */}
        {yTicks.map((val, idx) => {
          const y = yOf(val);
          return (
            <g key={idx}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                className="stroke-slate-100 dark:stroke-slate-800/80"
                strokeWidth="1"
              />
              <text
                x={width - padRight + 6}
                y={y + 4}
                className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
              >
                {val.toFixed(1)}
              </text>
            </g>
          );
        })}

        {/* Support & Resistance Lines */}
        {overlays.levels && (
          <g>
            {technicals.supportLevels.slice(0, 2).map((lvl, i) =>
              lvl >= minP && lvl <= maxP ? (
                <line
                  key={`sup-${i}`}
                  x1={padLeft}
                  y1={yOf(lvl)}
                  x2={width - padRight}
                  y2={yOf(lvl)}
                  stroke="#16A34A"
                  strokeOpacity="0.45"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                />
              ) : null,
            )}
            {technicals.resistanceLevels.slice(0, 2).map((lvl, i) =>
              lvl >= minP && lvl <= maxP ? (
                <line
                  key={`res-${i}`}
                  x1={padLeft}
                  y1={yOf(lvl)}
                  x2={width - padRight}
                  y2={yOf(lvl)}
                  stroke="#DC2626"
                  strokeOpacity="0.45"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                />
              ) : null,
            )}
          </g>
        )}

        {/* Candles & Volume */}
        {visible.map((c, i) => {
          const cx = xOf(i);
          const up = c.close >= c.open;
          const color = up ? '#16A34A' : '#DC2626';
          const topBody = yOf(Math.max(c.open, c.close));
          const botBody = yOf(Math.min(c.open, c.close));
          const bodyH = Math.max(1.5, botBody - topBody);
          const volH = Math.max(1, (c.volume / maxVol) * (volumeHeight - 6));
          const volY = height - 20 - volH;

          return (
            <g key={c.timestamp}>
              <line x1={cx} y1={yOf(c.high)} x2={cx} y2={yOf(c.low)} stroke={color} strokeWidth="1.2" />
              <rect
                x={cx - candleW / 2}
                y={topBody}
                width={candleW}
                height={bodyH}
                fill={color}
                rx="0.5"
              />
              <rect
                x={cx - candleW / 2}
                y={volY}
                width={candleW}
                height={volH}
                fill={color}
                fillOpacity="0.28"
              />
            </g>
          );
        })}

        {/* Indicator Overlays */}
        {overlays.bollinger && (
          <>
            <path d={buildPath(technicals.series.bbUpper)} fill="none" stroke="#64748B" strokeWidth="1" strokeDasharray="3 3" />
            <path d={buildPath(technicals.series.bbLower)} fill="none" stroke="#64748B" strokeWidth="1" strokeDasharray="3 3" />
          </>
        )}
        {overlays.sma20 && (
          <path d={buildPath(technicals.series.sma20)} fill="none" stroke="#2563EB" strokeWidth="1.5" />
        )}
        {overlays.sma50 && (
          <path d={buildPath(technicals.series.sma50)} fill="none" stroke="#D97706" strokeWidth="1.5" />
        )}
        {overlays.ema9 && (
          <path d={buildPath(technicals.series.ema9)} fill="none" stroke="#7C3AED" strokeWidth="1.3" />
        )}
        {overlays.supertrend && (
          <path d={buildPath(technicals.series.supertrend)} fill="none" stroke="#10B981" strokeWidth="1.5" />
        )}

        {/* Crosshair */}
        {hoverIdx !== null && (
          <line
            x1={xOf(hoverIdx)}
            y1={padTop}
            x2={xOf(hoverIdx)}
            y2={height - 20}
            className="stroke-slate-400 dark:stroke-slate-500"
            strokeDasharray="2 2"
            strokeWidth="1"
          />
        )}

        {/* X-axis dates */}
        {[0, Math.floor(visible.length / 2), visible.length - 1].map((idx) => (
          <text
            key={idx}
            x={xOf(idx)}
            y={height - 6}
            textAnchor={idx === 0 ? 'start' : idx === visible.length - 1 ? 'end' : 'middle'}
            className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
          >
            {visible[idx]?.isoDate.slice(0, 10)}
          </text>
        ))}
      </svg>
    </div>
  );
};

export const OscillatorSubchart: React.FC<{
  values: Array<number | null>;
  label: string;
  mode: 'RSI' | 'MACD';
}> = ({ values, label, mode }) => {
  const slice = values.slice(-90);
  const valid = slice.filter((v): v is number => v !== null);
  const width = 920;
  const height = 105;
  const padL = 14;
  const padR = 68;
  const padT = 12;
  const padB = 12;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const minV = mode === 'RSI' ? 0 : Math.min(-1, ...valid);
  const maxV = mode === 'RSI' ? 100 : Math.max(1, ...valid);
  const span = Math.max(1, maxV - minV);
  const yOf = (v: number) => padT + ((maxV - v) / span) * plotH;
  const stepX = plotW / Math.max(1, slice.length);

  let path = '';
  slice.forEach((v, i) => {
    if (v === null) return;
    const x = (padL + i * stepX + stepX / 2).toFixed(1);
    const y = yOf(v).toFixed(1);
    path += path === '' ? `M ${x} ${y}` : ` L ${x} ${y}`;
  });

  return (
    <div className="mt-3">
      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">{label}</div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block border border-[#E7E8EA] dark:border-white/[0.06] rounded-[16px] bg-white dark:bg-[#121212]"
      >
        {mode === 'RSI' && (
          <>
            <line x1={padL} y1={yOf(70)} x2={width - padR} y2={yOf(70)} stroke="#DC2626" strokeOpacity="0.4" strokeDasharray="3 3" />
            <line x1={padL} y1={yOf(30)} x2={width - padR} y2={yOf(30)} stroke="#16A34A" strokeOpacity="0.4" strokeDasharray="3 3" />
            <text x={width - padR + 6} y={yOf(70) + 3} className="fill-slate-400 text-[10px] font-mono">70</text>
            <text x={width - padR + 6} y={yOf(30) + 3} className="fill-slate-400 text-[10px] font-mono">30</text>
          </>
        )}
        {mode === 'MACD' && (
          <>
            <line x1={padL} y1={yOf(0)} x2={width - padR} y2={yOf(0)} className="stroke-slate-300 dark:stroke-slate-700" />
            {slice.map((v, i) => {
              if (v === null) return null;
              const y0 = yOf(0);
              const yv = yOf(v);
              return (
                <rect
                  key={i}
                  x={padL + i * stepX + 1}
                  y={Math.min(y0, yv)}
                  width={Math.max(1.5, stepX * 0.6)}
                  height={Math.max(1, Math.abs(y0 - yv))}
                  fill={v >= 0 ? '#16A34A' : '#DC2626'}
                  fillOpacity="0.7"
                />
              );
            })}
          </>
        )}
        {mode === 'RSI' && <path d={path} fill="none" stroke="#2563EB" strokeWidth="1.5" />}
      </svg>
    </div>
  );
};

export const EquityCurveChart: React.FC<{ result: BacktestResult }> = ({ result }) => {
  const pts = result.equityCurve;
  if (pts.length < 2) return null;

  const width = 920;
  const height = 260;
  const padL = 16;
  const padR = 76;
  const padT = 18;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const allVals = pts.flatMap((p) => [p.equity, p.benchmark]);
  const minV = Math.min(...allVals) * 0.98;
  const maxV = Math.max(...allVals) * 1.02;
  const span = Math.max(1, maxV - minV);

  const xOf = (i: number) => padL + (i / (pts.length - 1)) * plotW;
  const yOf = (v: number) => padT + ((maxV - v) / span) * plotH;

  const oosStartIdx = pts.findIndex((p) => p.segment === 'OUT_OF_SAMPLE');
  const eqPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(p.equity).toFixed(1)}`).join(' ');
  const bmPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(p.benchmark).toFixed(1)}`).join(' ');

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-auto block border border-[#E7E8EA] dark:border-white/[0.06] rounded-[16px] bg-white dark:bg-[#121212]"
    >
      {oosStartIdx > 0 && (
        <rect
          x={xOf(oosStartIdx)}
          y={padT}
          width={width - padR - xOf(oosStartIdx)}
          height={plotH}
          className="fill-blue-50/70 dark:fill-blue-950/25"
        />
      )}
      {[0, 0.5, 1].map((t, i) => {
        const val = maxV - t * span;
        const y = yOf(val);
        return (
          <g key={i}>
            <line x1={padL} y1={y} x2={width - padR} y2={y} className="stroke-slate-100 dark:stroke-slate-800" />
            <text x={width - padR + 6} y={y + 4} className="fill-slate-500 text-[10px] font-mono">
              ₹{(val / 100000).toFixed(2)}L
            </text>
          </g>
        );
      })}
      <path d={bmPath} fill="none" stroke="#94A3B8" strokeWidth="1.4" strokeDasharray="4 4" />
      <path d={eqPath} fill="none" stroke="#2563EB" strokeWidth="2" />
      {oosStartIdx > 0 && (
        <>
          <line x1={xOf(oosStartIdx)} y1={padT} x2={xOf(oosStartIdx)} y2={padT + plotH} stroke="#2563EB" strokeDasharray="3 3" strokeOpacity="0.6" />
          <text x={xOf(oosStartIdx) + 6} y={padT + 14} className="fill-blue-600 dark:fill-blue-400 text-[10px] font-medium">
            Out-of-Sample Window
          </text>
        </>
      )}
      <text x={padL} y={height - 8} className="fill-slate-500 text-[10px] font-mono">{pts[0].date}</text>
      <text x={width - padR} y={height - 8} textAnchor="end" className="fill-slate-500 text-[10px] font-mono">{pts[pts.length - 1].date}</text>
    </svg>
  );
};

export const SectorRotationChart: React.FC<{ rows: SectorRotationRow[] }> = ({ rows }) => {
  if (rows.length === 0) return null;
  const width = 580;
  const height = 280;
  const pad = 42;
  const plotW = width - pad * 2;
  const plotH = height - pad * 2;

  const xs = rows.map((r) => r.relativeStrengthVsNifty ?? 0);
  const ys = rows.map((r) => r.change1M ?? 0);
  const maxAbsX = Math.max(5, ...xs.map(Math.abs)) * 1.2;
  const maxAbsY = Math.max(5, ...ys.map(Math.abs)) * 1.2;

  const xOf = (v: number) => pad + ((v + maxAbsX) / (2 * maxAbsX)) * plotW;
  const yOf = (v: number) => pad + ((maxAbsY - v) / (2 * maxAbsY)) * plotH;

  const cx = xOf(0);
  const cy = yOf(0);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-auto block border border-[#E7E8EA] dark:border-white/[0.06] rounded-[16px] bg-white dark:bg-[#121212]"
    >
      <line x1={cx} y1={pad} x2={cx} y2={height - pad} className="stroke-slate-300 dark:stroke-slate-700" strokeDasharray="3 3" />
      <line x1={pad} y1={cy} x2={width - pad} y2={cy} className="stroke-slate-300 dark:stroke-slate-700" strokeDasharray="3 3" />
      <text x={width - pad - 4} y={pad + 12} textAnchor="end" className="fill-emerald-600 dark:fill-emerald-400 text-[10px] font-medium">Leading</text>
      <text x={pad + 4} y={pad + 12} className="fill-blue-600 dark:fill-blue-400 text-[10px] font-medium">Improving</text>
      <text x={width - pad - 4} y={height - pad - 6} textAnchor="end" className="fill-amber-600 dark:fill-amber-400 text-[10px] font-medium">Weakening</text>
      <text x={pad + 4} y={height - pad - 6} className="fill-red-600 dark:fill-red-400 text-[10px] font-medium">Lagging</text>

      {rows.map((r) => {
        const x = xOf(r.relativeStrengthVsNifty ?? 0);
        const y = yOf(r.change1M ?? 0);
        const fill =
          r.quadrant === 'Leading'
            ? '#16A34A'
            : r.quadrant === 'Improving'
              ? '#2563EB'
              : r.quadrant === 'Weakening'
                ? '#D97706'
                : '#DC2626';
        return (
          <g key={r.sector}>
            <circle cx={x} cy={y} r="5" fill={fill} />
            <text x={x + 8} y={y + 3} className="fill-slate-700 dark:fill-slate-200 text-[11px] font-medium">
              {r.sector}
            </text>
          </g>
        );
      })}
      <text x={width / 2} y={height - 10} textAnchor="middle" className="fill-slate-400 text-[10px]">
        3M Relative Strength vs NIFTY 50 (%)
      </text>
    </svg>
  );
};
