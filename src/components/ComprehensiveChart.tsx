import {
  Activity,
  BarChart2,
  Expand,
  Minus,
  MousePointer,
  RotateCcw,
  Ruler,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
  TrendingUp,
  Undo2,
  X,
} from 'lucide-react';
import {
  AreaSeries,
  BarSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  applyAdjustedCloseRatio,
  computeADX,
  computeATR,
  computeBollinger,
  computeCCI,
  computeDonchian,
  computeEMA,
  computeHeikinAshi,
  computeIchimoku,
  computeKeltner,
  computeMACD,
  computeOBV,
  computeParabolicSAR,
  computeRSI,
  computeRollingVWAP,
  computeSMA,
  computeStochastic,
  computeSupertrend,
  computeWMA,
  computeWilliamsR,
  detectSupportResistance,
  round2,
} from '../quant/indicators.ts';
import type {
  Candle,
  ChartCandlesResponse,
  ChartInterval,
  MarketDepthSnapshot,
  QuoteSnapshot,
} from '../shared/types.ts';
import {
  CHART_STYLES,
  CHART_TIMEFRAMES,
  INDICATOR_CATALOG,
  loadSavedChartPrefs,
  loadSymbolDrawings,
  saveChartPrefs,
  saveSymbolDrawings,
  type ChartDrawing,
  type ChartDrawingPoint,
  type ChartStyle,
  type DrawingTool,
  type IndicatorId,
  type IndicatorSetting,
} from './chartTypes.ts';

interface ComprehensiveChartProps {
  symbol: string;
  liveQuote?: QuoteSnapshot | null;
  liveSyncEnabled?: boolean;
  onToggleLiveSync?: () => void;
  height?: number;
  compact?: boolean;
  onExpandFull?: () => void;
  onClose?: () => void;
  onQuoteSync?: (quote: QuoteSnapshot, depth: MarketDepthSnapshot | null) => void;
}

interface ProjectedDrawing {
  id: string;
  tool: ChartDrawing['tool'];
  color: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  p1: ChartDrawingPoint;
  p2?: ChartDrawingPoint;
}

function toUtcTimestamp(ms: number): UTCTimestamp {
  return Math.floor(ms / 1000) as UTCTimestamp;
}

function formatIstDateTime(unixSec: number, isIntraday: boolean): string {
  const date = new Date(unixSec * 1000);
  if (isIntraday) {
    return date.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }
  return date.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: '2-digit',
  });
}

function formatTickMarkIst(time: Time, tickMarkType: number): string {
  const unixSec = typeof time === 'number' ? time : Number(time);
  if (!Number.isFinite(unixSec)) return '';
  const date = new Date(unixSec * 1000);
  // TickMarkType: 0 Year, 1 Month, 2 DayOfMonth, 3 Time, 4 TimeWithSeconds
  if (tickMarkType >= 3) {
    return date.toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }
  if (tickMarkType === 0) {
    return date.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', year: 'numeric' });
  }
  if (tickMarkType === 1) {
    return date.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', month: 'short' });
  }
  return date.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
  });
}

export const ComprehensiveChart: React.FC<ComprehensiveChartProps> = ({
  symbol,
  liveQuote,
  liveSyncEnabled = true,
  onToggleLiveSync,
  height = 540,
  compact = false,
  onExpandFull,
  onClose,
  onQuoteSync,
}) => {
  const savedPrefs = useMemo(() => loadSavedChartPrefs(), []);
  const [interval, setIntervalState] = useState<ChartInterval>(savedPrefs.interval);
  const [chartStyle, setChartStyle] = useState<ChartStyle>(savedPrefs.style);
  const [indicators, setIndicators] = useState<IndicatorSetting[]>(savedPrefs.indicators);

  const [candles, setCandles] = useState<Candle[]>([]);
  const [chartQuote, setChartQuote] = useState<QuoteSnapshot | null>(liveQuote ?? null);
  const [feedMode, setFeedMode] = useState<'ANGEL_HYBRID' | 'YAHOO_FALLBACK'>('YAHOO_FALLBACK');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFetchedAt, setLastFetchedAt] = useState<string | null>(null);

  // Dark theme tracking synced with <html class="dark">
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : true,
  );

  // Crosshair HUD
  const [hoverHud, setHoverHud] = useState<{
    timeSec: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    changePct: number;
  } | null>(null);

  // Indicators picker modal
  const [indicatorModalOpen, setIndicatorModalOpen] = useState(false);
  const [indicatorSearch, setIndicatorSearch] = useState('');
  const [indicatorCategory, setIndicatorCategory] = useState<'all' | 'overlay' | 'oscillator'>('all');

  // Drawings state
  const [activeTool, setActiveTool] = useState<DrawingTool>('cursor');
  const [drawings, setDrawings] = useState<ChartDrawing[]>(() => loadSymbolDrawings(symbol));
  const [draftDrawing, setDraftDrawing] = useState<ChartDrawing | null>(null);
  const [projectedDrawings, setProjectedDrawings] = useState<ProjectedDrawing[]>([]);
  const [pane0Bounds, setPane0Bounds] = useState<{ width: number; height: number }>({
    width: 800,
    height: 360,
  });

  // Chart refs
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const chartApiRef = useRef<IChartApi | null>(null);
  const mainSeriesRef = useRef<ISeriesApi<SeriesType, Time> | null>(null);
  const prevFittedKeyRef = useRef<string>('');
  const candlesRef = useRef<Candle[]>([]);
  candlesRef.current = candles;
  const drawingsRef = useRef<ChartDrawing[]>(drawings);
  drawingsRef.current = drawings;
  const draftRef = useRef<ChartDrawing | null>(draftDrawing);
  draftRef.current = draftDrawing;

  // Sync theme watcher
  useEffect(() => {
    const observer = new MutationObserver(() => {
      setIsDark(document.documentElement.classList.contains('dark'));
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  // Persist user chart preferences
  useEffect(() => {
    saveChartPrefs({
      interval,
      style: chartStyle,
      indicators,
    });
  }, [interval, chartStyle, indicators]);

  // Reload drawings when symbol changes
  useEffect(() => {
    setDrawings(loadSymbolDrawings(symbol));
    setDraftDrawing(null);
    setActiveTool('cursor');
  }, [symbol]);

  // Persist drawings per symbol
  useEffect(() => {
    saveSymbolDrawings(symbol, drawings);
  }, [symbol, drawings]);

  // Escape key returns to cursor / closes modal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (draftRef.current) setDraftDrawing(null);
        else if (activeTool !== 'cursor') setActiveTool('cursor');
        else if (indicatorModalOpen) setIndicatorModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTool, indicatorModalOpen]);

  const fetchChartData = useCallback(
    async (quiet = false) => {
      if (!symbol) return;
      if (!quiet) {
        setLoading(true);
        setError(null);
      }
      try {
        const res = await fetch(
          `/api/stocks/${encodeURIComponent(symbol)}/chart?interval=${encodeURIComponent(interval)}`,
        );
        const json = (await res.json()) as ChartCandlesResponse & { error?: string };
        if (!res.ok) throw new Error(json.error || `Failed to load chart for ${symbol}`);

        const adjusted =
          interval === '1d' || interval === '1wk'
            ? applyAdjustedCloseRatio(json.candles ?? [])
            : json.candles ?? [];
        setCandles(adjusted);
        setChartQuote(json.quote);
        setFeedMode(json.feedMode ?? 'YAHOO_FALLBACK');
        setLastFetchedAt(json.fetchedAt);
        if (onQuoteSync && json.quote) {
          onQuoteSync(json.quote, json.marketDepth ?? null);
        }
      } catch (err) {
        if (!quiet) {
          setError(err instanceof Error ? err.message : 'Unable to fetch OHLCV candles.');
        }
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    [symbol, interval, onQuoteSync],
  );

  useEffect(() => {
    fetchChartData(false);
  }, [fetchChartData]);

  // Live 3s bar merge when external liveQuote matches our symbol
  useEffect(() => {
    if (!liveQuote || liveQuote.symbol !== symbol) return;
    setChartQuote(liveQuote);
    setCandles((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      if (
        last.close === liveQuote.price &&
        liveQuote.price <= last.high &&
        liveQuote.price >= last.low
      ) {
        return prev;
      }
      const next = [...prev];
      const updatedLast: Candle = {
        ...last,
        close: liveQuote.price,
        adjClose: liveQuote.price,
        high: Math.max(last.high, liveQuote.price),
        low: Math.min(last.low, liveQuote.price),
        volume:
          interval === '1d' && liveQuote.volume > 0
            ? Math.max(last.volume, liveQuote.volume)
            : last.volume,
      };
      next[next.length - 1] = updatedLast;
      return next;
    });
  }, [liveQuote, symbol, interval]);

  // Periodic background bar refresh for intraday live intervals when liveSync is enabled
  useEffect(() => {
    if (!liveSyncEnabled || !symbol) return;
    const pollMs = interval === '1m' || interval === '5m' ? 8_000 : 15_000;
    const id = window.setInterval(() => {
      if (!document.hidden) fetchChartData(true);
    }, pollMs);
    return () => window.clearInterval(id);
  }, [liveSyncEnabled, symbol, interval, fetchChartData]);

  // Project stored drawings from (time, price) coordinates to screen (x, y)
  const recomputeProjectedDrawings = useCallback(() => {
    const chart = chartApiRef.current;
    const series = mainSeriesRef.current;
    if (!chart || !series) return;

    try {
      const size = chart.paneSize(0);
      if (size.width > 0 && size.height > 0) {
        setPane0Bounds({ width: size.width, height: size.height });
      }
      const timeScale = chart.timeScale();
      const allDrawings = draftRef.current
        ? [...drawingsRef.current, draftRef.current]
        : drawingsRef.current;

      const candleList = candlesRef.current;
      const coordOfTime = (unixSec: number): number | null => {
        const direct = timeScale.timeToCoordinate(unixSec as UTCTimestamp);
        if (direct !== null) return direct;
        if (candleList.length === 0) return null;
        // Fallback snap to nearest bar within dataset
        let bestIdx = 0;
        let bestDiff = Infinity;
        for (let i = 0; i < candleList.length; i++) {
          const d = Math.abs(Math.floor(candleList[i].timestamp / 1000) - unixSec);
          if (d < bestDiff) {
            bestDiff = d;
            bestIdx = i;
          }
        }
        const snappedSec = Math.floor(candleList[bestIdx].timestamp / 1000);
        return timeScale.timeToCoordinate(snappedSec as UTCTimestamp);
      };

      const projected: ProjectedDrawing[] = [];
      for (const d of allDrawings) {
        const y1 = series.priceToCoordinate(d.p1.price);
        if (y1 === null) continue;
        if (d.tool === 'hline') {
          projected.push({
            id: d.id,
            tool: d.tool,
            color: d.color,
            x1: 0,
            y1,
            x2: size.width,
            y2: y1,
            p1: d.p1,
            p2: d.p2,
          });
          continue;
        }
        const x1 = coordOfTime(d.p1.time);
        const p2 = d.p2 ?? d.p1;
        const x2 = coordOfTime(p2.time);
        const y2 = series.priceToCoordinate(p2.price);
        if (x1 === null || x2 === null || y2 === null) continue;
        projected.push({
          id: d.id,
          tool: d.tool,
          color: d.color,
          x1,
          y1,
          x2,
          y2,
          p1: d.p1,
          p2,
        });
      }
      setProjectedDrawings(projected);
    } catch {
      // Ignore transient coordinate read errors while chart re-renders
    }
  }, []);

  // Re-project drawings whenever drawings or draft changes
  useEffect(() => {
    recomputeProjectedDrawings();
  }, [drawings, draftDrawing, recomputeProjectedDrawings]);

  const activeOverlays = useMemo(
    () =>
      indicators.filter((ind) => {
        const def = INDICATOR_CATALOG.find((d) => d.id === ind.id);
        return ind.enabled && def?.category === 'overlay';
      }),
    [indicators],
  );

  const activeOscillators = useMemo(
    () =>
      indicators.filter((ind) => {
        const def = INDICATOR_CATALOG.find((d) => d.id === ind.id);
        return ind.enabled && def?.category === 'oscillator';
      }),
    [indicators],
  );

  // Compute total height smoothly accounting for stacked oscillator panes
  const totalChartHeight = useMemo(() => {
    const baseMain = compact ? Math.max(300, height - 110) : Math.max(380, height - 90);
    const oscHeight = activeOscillators.length * (compact ? 85 : 105);
    return baseMain + oscHeight;
  }, [compact, height, activeOscillators.length]);

  // Build & configure Lightweight-Charts instance whenever candles / theme / indicators / style change
  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container || candles.length === 0) return;

    const isIntraday = interval !== '1d' && interval !== '1wk';
    const bgColor = isDark ? '#020617' : '#FFFFFF';
    const gridColor = isDark ? 'rgba(30, 41, 59, 0.55)' : 'rgba(226, 232, 240, 0.85)';
    const textColor = isDark ? '#94A3B8' : '#475569';
    const borderColor = isDark ? '#1E293B' : '#E2E8F0';

    const chart = createChart(container, {
      width: container.clientWidth || 720,
      height: totalChartHeight,
      layout: {
        background: { type: ColorType.Solid, color: bgColor },
        textColor,
        fontFamily: "'JetBrains Mono', ui-monospace, monospace",
        fontSize: 11,
        panes: {
          enableResize: true,
          separatorColor: borderColor,
          separatorHoverColor: '#2563EB',
        },
      },
      grid: {
        vertLines: { color: gridColor },
        horzLines: { color: gridColor },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { labelVisible: true, style: LineStyle.Dashed },
        horzLine: { labelVisible: true, style: LineStyle.Dashed },
      },
      localization: {
        timeFormatter: (time: Time) => {
          const sec = typeof time === 'number' ? time : Number(time);
          return Number.isFinite(sec) ? formatIstDateTime(sec, isIntraday) : '';
        },
      },
      rightPriceScale: {
        borderColor,
        scaleMargins: { top: 0.08, bottom: 0.08 },
      },
      timeScale: {
        borderColor,
        timeVisible: isIntraday,
        secondsVisible: false,
        rightOffset: 6,
        tickMarkFormatter: (time: Time, tickMarkType: number) =>
          formatTickMarkIst(time, tickMarkType),
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: activeTool === 'cursor',
        horzTouchDrag: activeTool === 'cursor',
        vertTouchDrag: false,
      },
      handleScale: {
        mouseWheel: true,
        pinch: true,
        axisPressedMouseMove: true,
      },
    });

    chartApiRef.current = chart;

    // 1) Main Series on Pane 0
    const displayCandles = chartStyle === 'heikin_ashi' ? computeHeikinAshi(candles) : candles;
    const ohlcData = displayCandles.map((c) => ({
      time: toUtcTimestamp(c.timestamp),
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));
    const closeData = displayCandles.map((c) => ({
      time: toUtcTimestamp(c.timestamp),
      value: c.close,
    }));

    let mainSeries: ISeriesApi<SeriesType, Time>;
    if (chartStyle === 'bars') {
      mainSeries = chart.addSeries(BarSeries, {
        upColor: '#16A34A',
        downColor: '#DC2626',
      });
      mainSeries.setData(ohlcData);
    } else if (chartStyle === 'line') {
      mainSeries = chart.addSeries(LineSeries, {
        color: '#2563EB',
        lineWidth: 2,
      });
      mainSeries.setData(closeData);
    } else if (chartStyle === 'area') {
      mainSeries = chart.addSeries(AreaSeries, {
        lineColor: '#2563EB',
        topColor: 'rgba(37, 99, 235, 0.25)',
        bottomColor: 'rgba(37, 99, 235, 0.02)',
        lineWidth: 2,
      });
      mainSeries.setData(closeData);
    } else {
      const isHollow = chartStyle === 'hollow';
      mainSeries = chart.addSeries(CandlestickSeries, {
        upColor: isHollow ? 'transparent' : '#16A34A',
        downColor: '#DC2626',
        borderUpColor: '#16A34A',
        borderDownColor: '#DC2626',
        wickUpColor: '#16A34A',
        wickDownColor: '#DC2626',
      });
      mainSeries.setData(ohlcData);
    }

    mainSeriesRef.current = mainSeries;
    chart.panes()[0]?.setStretchFactor(3.4);

    // Helper to map sparse nullable arrays cleanly into chart LineSeries points
    const toLinePoints = (arr: Array<number | null>) => {
      const pts: Array<{ time: UTCTimestamp; value: number }> = [];
      for (let i = 0; i < candles.length; i++) {
        const v = arr[i];
        if (v !== null && Number.isFinite(v)) {
          pts.push({ time: toUtcTimestamp(candles[i].timestamp), value: v });
        }
      }
      return pts;
    };

    const addOverlayLine = (
      arr: Array<number | null>,
      color: string,
      opts: { lineWidth?: 1 | 2 | 3 | 4; lineStyle?: LineStyle; title?: string } = {},
    ) => {
      const pts = toLinePoints(arr);
      if (pts.length === 0) return;
      const s = chart.addSeries(
        LineSeries,
        {
          color,
          lineWidth: opts.lineWidth ?? 1,
          lineStyle: opts.lineStyle ?? LineStyle.Solid,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
          title: opts.title,
        },
        0,
      );
      s.setData(pts);
    };

    // 2) Active Price Overlays (Pane 0)
    const closes = candles.map((c) => c.close);
    const priceLines: IPriceLine[] = [];

    for (const cfg of activeOverlays) {
      switch (cfg.id) {
        case 'ema_9':
        case 'ema_21':
        case 'ema_50':
          addOverlayLine(computeEMA(closes, cfg.period), cfg.color, {
            lineWidth: 2,
            title: `EMA(${cfg.period})`,
          });
          break;
        case 'sma_20':
        case 'sma_50':
        case 'sma_200':
          addOverlayLine(computeSMA(closes, cfg.period), cfg.color, {
            lineWidth: 2,
            title: `SMA(${cfg.period})`,
          });
          break;
        case 'wma_20':
          addOverlayLine(computeWMA(closes, cfg.period), cfg.color, {
            lineWidth: 2,
            title: `WMA(${cfg.period})`,
          });
          break;
        case 'vwap':
          addOverlayLine(computeRollingVWAP(candles), cfg.color, {
            lineWidth: 2,
            lineStyle: LineStyle.Dashed,
            title: 'VWAP',
          });
          break;
        case 'bollinger': {
          const bb = computeBollinger(closes, cfg.period, cfg.param2 ?? 2);
          addOverlayLine(bb.upper, cfg.color, { lineWidth: 1, lineStyle: LineStyle.Dashed, title: 'BB+' });
          addOverlayLine(bb.middle, cfg.color, { lineWidth: 1, lineStyle: LineStyle.Dotted });
          addOverlayLine(bb.lower, cfg.color, { lineWidth: 1, lineStyle: LineStyle.Dashed, title: 'BB-' });
          break;
        }
        case 'supertrend': {
          const st = computeSupertrend(candles, cfg.period, cfg.param2 ?? 3);
          const upPts: Array<{ time: UTCTimestamp; value: number; color: string }> = [];
          for (let i = 0; i < candles.length; i++) {
            const v = st.values[i];
            if (v !== null) {
              upPts.push({
                time: toUtcTimestamp(candles[i].timestamp),
                value: v,
                color: st.directions[i] === 'BULLISH' ? '#16A34A' : '#DC2626',
              });
            }
          }
          if (upPts.length > 0) {
            const stSeries = chart.addSeries(
              LineSeries,
              {
                color: cfg.color,
                lineWidth: 2,
                priceLineVisible: false,
                lastValueVisible: false,
                title: `ST(${cfg.period},${cfg.param2 ?? 3})`,
              },
              0,
            );
            stSeries.setData(upPts);
          }
          break;
        }
        case 'psar': {
          const step = Math.max(0.005, (cfg.period ?? 2) / 100);
          const maxStep = Math.max(0.05, (cfg.param2 ?? 20) / 100);
          const sar = computeParabolicSAR(candles, step, maxStep);
          const pts = toLinePoints(sar);
          if (pts.length > 0) {
            const s = chart.addSeries(
              LineSeries,
              {
                color: cfg.color,
                lineWidth: 1,
                lineVisible: false,
                pointMarkersVisible: true,
                pointMarkersRadius: 2,
                priceLineVisible: false,
                lastValueVisible: false,
                title: 'PSAR',
              },
              0,
            );
            s.setData(pts);
          }
          break;
        }
        case 'ichimoku': {
          const ichi = computeIchimoku(candles, cfg.period, cfg.param2 ?? 26, cfg.param3 ?? 52);
          addOverlayLine(ichi.tenkan, '#2563EB', { lineWidth: 1, title: 'Tenkan' });
          addOverlayLine(ichi.kijun, '#DC2626', { lineWidth: 1, title: 'Kijun' });
          addOverlayLine(ichi.senkouA, '#16A34A', { lineWidth: 1, lineStyle: LineStyle.Dotted, title: 'SpanA' });
          addOverlayLine(ichi.senkouB, '#F59E0B', { lineWidth: 1, lineStyle: LineStyle.Dotted, title: 'SpanB' });
          break;
        }
        case 'donchian': {
          const dc = computeDonchian(candles, cfg.period);
          addOverlayLine(dc.upper, cfg.color, { lineWidth: 1, title: 'DC+' });
          addOverlayLine(dc.middle, cfg.color, { lineWidth: 1, lineStyle: LineStyle.Dashed });
          addOverlayLine(dc.lower, cfg.color, { lineWidth: 1, title: 'DC-' });
          break;
        }
        case 'keltner': {
          const kc = computeKeltner(candles, cfg.period, cfg.param2 ?? 2);
          addOverlayLine(kc.upper, cfg.color, { lineWidth: 1, lineStyle: LineStyle.Dashed, title: 'KC+' });
          addOverlayLine(kc.middle, cfg.color, { lineWidth: 1 });
          addOverlayLine(kc.lower, cfg.color, { lineWidth: 1, lineStyle: LineStyle.Dashed, title: 'KC-' });
          break;
        }
        case 'cpr_pivots': {
          if (candles.length >= 2) {
            const prev = candles[candles.length - 2];
            const p = round2((prev.high + prev.low + prev.close) / 3);
            const bc = round2((prev.high + prev.low) / 2);
            const tc = round2(2 * p - bc);
            const r1 = round2(2 * p - prev.low);
            const s1 = round2(2 * p - prev.high);
            const lines: Array<[number, string, string]> = [
              [r1, '#DC2626', 'R1'],
              [Math.max(bc, tc), '#D97706', 'TC'],
              [p, '#EAB308', 'Pivot'],
              [Math.min(bc, tc), '#D97706', 'BC'],
              [s1, '#16A34A', 'S1'],
            ];
            for (const [price, color, title] of lines) {
              priceLines.push(
                mainSeries.createPriceLine({
                  price,
                  color,
                  lineWidth: 1,
                  lineStyle: LineStyle.Dotted,
                  axisLabelVisible: true,
                  title,
                }),
              );
            }
          }
          break;
        }
        case 'support_res': {
          const sr = detectSupportResistance(candles);
          sr.supportLevels.slice(0, 2).forEach((lvl, idx) => {
            priceLines.push(
              mainSeries.createPriceLine({
                price: lvl,
                color: '#16A34A',
                lineWidth: 1,
                lineStyle: LineStyle.Dashed,
                axisLabelVisible: true,
                title: `S${idx + 1}`,
              }),
            );
          });
          sr.resistanceLevels.slice(0, 2).forEach((lvl, idx) => {
            priceLines.push(
              mainSeries.createPriceLine({
                price: lvl,
                color: '#DC2626',
                lineWidth: 1,
                lineStyle: LineStyle.Dashed,
                axisLabelVisible: true,
                title: `R${idx + 1}`,
              }),
            );
          });
          break;
        }
      }
    }

    // 3) Lower Oscillator Panes (1..N)
    activeOscillators.forEach((cfg) => {
      const pane = chart.addPane();
      pane.setStretchFactor(1.0);

      switch (cfg.id) {
        case 'volume': {
          const volSeries = pane.addSeries(HistogramSeries, {
            priceFormat: { type: 'volume' },
            priceLineVisible: false,
            lastValueVisible: false,
          });
          volSeries.setData(
            candles.map((c) => ({
              time: toUtcTimestamp(c.timestamp),
              value: c.volume,
              color: c.close >= c.open ? 'rgba(22, 163, 74, 0.55)' : 'rgba(220, 38, 38, 0.55)',
            })),
          );
          const volMa = computeSMA(
            candles.map((c) => c.volume),
            cfg.period || 20,
          );
          const pts = toLinePoints(volMa);
          if (pts.length > 0) {
            const maSeries = pane.addSeries(LineSeries, {
              color: cfg.color,
              lineWidth: 1,
              priceLineVisible: false,
              lastValueVisible: false,
            });
            maSeries.setData(pts);
          }
          break;
        }
        case 'rsi': {
          const rsi = computeRSI(closes, cfg.period || 14);
          const pts = toLinePoints(rsi);
          const s = pane.addSeries(LineSeries, {
            color: cfg.color,
            lineWidth: 2,
            title: `RSI(${cfg.period})`,
          });
          s.setData(pts);
          s.createPriceLine({ price: 70, color: '#DC2626', lineWidth: 1, lineStyle: LineStyle.Dashed, title: '70' });
          s.createPriceLine({ price: 30, color: '#16A34A', lineWidth: 1, lineStyle: LineStyle.Dashed, title: '30' });
          break;
        }
        case 'macd': {
          const macd = computeMACD(closes, cfg.period || 12, cfg.param2 ?? 26, cfg.param3 ?? 9);
          const histSeries = pane.addSeries(HistogramSeries, {
            priceLineVisible: false,
            lastValueVisible: false,
          });
          const histPts: Array<{ time: UTCTimestamp; value: number; color: string }> = [];
          for (let i = 0; i < candles.length; i++) {
            const h = macd.histogram[i];
            if (h !== null) {
              histPts.push({
                time: toUtcTimestamp(candles[i].timestamp),
                value: h,
                color: h >= 0 ? 'rgba(22, 163, 74, 0.7)' : 'rgba(220, 38, 38, 0.7)',
              });
            }
          }
          histSeries.setData(histPts);
          const mLine = pane.addSeries(LineSeries, { color: '#2563EB', lineWidth: 2, title: 'MACD' });
          mLine.setData(toLinePoints(macd.macdLine));
          const sLine = pane.addSeries(LineSeries, { color: '#F59E0B', lineWidth: 1, title: 'Sig' });
          sLine.setData(toLinePoints(macd.signalLine));
          break;
        }
        case 'stochastic': {
          const st = computeStochastic(candles, cfg.period || 14, cfg.param2 ?? 3, cfg.param3 ?? 3);
          const kSeries = pane.addSeries(LineSeries, { color: cfg.color, lineWidth: 2, title: '%K' });
          kSeries.setData(toLinePoints(st.kLine));
          const dSeries = pane.addSeries(LineSeries, { color: '#F59E0B', lineWidth: 1, title: '%D' });
          dSeries.setData(toLinePoints(st.dLine));
          kSeries.createPriceLine({ price: 80, color: '#DC2626', lineWidth: 1, lineStyle: LineStyle.Dashed, title: '80' });
          kSeries.createPriceLine({ price: 20, color: '#16A34A', lineWidth: 1, lineStyle: LineStyle.Dashed, title: '20' });
          break;
        }
        case 'adx': {
          const adx = computeADX(candles, cfg.period || 14);
          const adxLine = pane.addSeries(LineSeries, { color: cfg.color, lineWidth: 2, title: 'ADX' });
          adxLine.setData(toLinePoints(adx.adx));
          const pdiLine = pane.addSeries(LineSeries, { color: '#16A34A', lineWidth: 1, title: '+DI' });
          pdiLine.setData(toLinePoints(adx.plusDI));
          const mdiLine = pane.addSeries(LineSeries, { color: '#DC2626', lineWidth: 1, title: '-DI' });
          mdiLine.setData(toLinePoints(adx.minusDI));
          break;
        }
        case 'atr': {
          const atr = computeATR(candles, cfg.period || 14);
          const s = pane.addSeries(LineSeries, { color: cfg.color, lineWidth: 2, title: `ATR(${cfg.period})` });
          s.setData(toLinePoints(atr));
          break;
        }
        case 'cci': {
          const cci = computeCCI(candles, cfg.period || 20);
          const s = pane.addSeries(LineSeries, { color: cfg.color, lineWidth: 2, title: `CCI(${cfg.period})` });
          s.setData(toLinePoints(cci));
          s.createPriceLine({ price: 100, color: '#DC2626', lineWidth: 1, lineStyle: LineStyle.Dashed, title: '+100' });
          s.createPriceLine({ price: -100, color: '#16A34A', lineWidth: 1, lineStyle: LineStyle.Dashed, title: '-100' });
          break;
        }
        case 'willr': {
          const wr = computeWilliamsR(candles, cfg.period || 14);
          const s = pane.addSeries(LineSeries, { color: cfg.color, lineWidth: 2, title: `%R(${cfg.period})` });
          s.setData(toLinePoints(wr));
          s.createPriceLine({ price: -20, color: '#DC2626', lineWidth: 1, lineStyle: LineStyle.Dashed, title: '-20' });
          s.createPriceLine({ price: -80, color: '#16A34A', lineWidth: 1, lineStyle: LineStyle.Dashed, title: '-80' });
          break;
        }
        case 'obv': {
          const obv = computeOBV(candles);
          const s = pane.addSeries(LineSeries, { color: cfg.color, lineWidth: 2, title: 'OBV' });
          s.setData(obv.map((v, idx) => ({ time: toUtcTimestamp(candles[idx].timestamp), value: v })));
          break;
        }
      }
    });

    // Fit initial view cleanly when symbol/interval changes
    const fitKey = `${symbol}::${interval}::${candles.length > 0 ? candles[0].timestamp : 0}`;
    if (prevFittedKeyRef.current !== fitKey) {
      chart.timeScale().fitContent();
      prevFittedKeyRef.current = fitKey;
    }

    // Crosshair HUD listener
    const candleBySec = new Map<number, { c: Candle; prevClose: number }>();
    candles.forEach((c, idx) => {
      candleBySec.set(Math.floor(c.timestamp / 1000), {
        c,
        prevClose: idx > 0 ? candles[idx - 1].close : c.open,
      });
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param.time) {
        setHoverHud(null);
        return;
      }
      const sec = typeof param.time === 'number' ? param.time : Number(param.time);
      const found = candleBySec.get(sec);
      if (!found) {
        setHoverHud(null);
        return;
      }
      const { c, prevClose } = found;
      const pct = prevClose > 0 ? ((c.close - prevClose) / prevClose) * 100 : 0;
      setHoverHud({
        timeSec: sec,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
        changePct: pct,
      });
    });

    // Visible range listener to keep SVG drawings aligned on zoom/pan
    chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
      requestAnimationFrame(() => recomputeProjectedDrawings());
    });

    // ResizeObserver
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          chart.applyOptions({ width: Math.floor(entry.contentRect.width) });
          requestAnimationFrame(() => recomputeProjectedDrawings());
        }
      }
    });
    ro.observe(container);

    requestAnimationFrame(() => recomputeProjectedDrawings());

    return () => {
      ro.disconnect();
      for (const pl of priceLines) {
        try {
          mainSeries.removePriceLine(pl);
        } catch {
          // ignore
        }
      }
      chart.remove();
      chartApiRef.current = null;
      mainSeriesRef.current = null;
    };
  }, [
    candles,
    symbol,
    interval,
    chartStyle,
    activeOverlays,
    activeOscillators,
    isDark,
    totalChartHeight,
    activeTool,
    recomputeProjectedDrawings,
  ]);

  // Drawing pointer conversion helpers
  const pixelToChartPoint = (clientX: number, clientY: number): ChartDrawingPoint | null => {
    const container = chartContainerRef.current;
    const chart = chartApiRef.current;
    const series = mainSeriesRef.current;
    if (!container || !chart || !series || candles.length === 0) return null;

    const rect = container.getBoundingClientRect();
    const x = Math.max(0, Math.min(pane0Bounds.width, clientX - rect.left));
    const y = Math.max(0, Math.min(pane0Bounds.height, clientY - rect.top));

    const price = series.coordinateToPrice(y);
    if (price === null || !Number.isFinite(price)) return null;

    const rawTime = chart.timeScale().coordinateToTime(x);
    let unixSec: number;
    if (typeof rawTime === 'number' && Number.isFinite(rawTime)) {
      unixSec = rawTime;
    } else {
      // Snap to first or last candle if clicked in margin padding
      const firstSec = Math.floor(candles[0].timestamp / 1000);
      const lastSec = Math.floor(candles[candles.length - 1].timestamp / 1000);
      unixSec = x < pane0Bounds.width / 2 ? firstSec : lastSec;
    }

    return {
      time: unixSec,
      price: round2(price),
    };
  };

  const toolColor = (tool: Exclude<DrawingTool, 'cursor'>): string => {
    switch (tool) {
      case 'trendline':
        return '#2563EB';
      case 'hline':
        return '#D97706';
      case 'rect':
        return '#8B5CF6';
      case 'fib':
        return '#0EA5E9';
      case 'ruler':
        return '#10B981';
    }
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activeTool === 'cursor') return;
    if (e.button === 2) {
      setDraftDrawing(null);
      setActiveTool('cursor');
      return;
    }
    const pt = pixelToChartPoint(e.clientX, e.clientY);
    if (!pt) return;

    if (activeTool === 'hline') {
      const committed: ChartDrawing = {
        id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        tool: 'hline',
        p1: pt,
        color: toolColor('hline'),
      };
      setDrawings((prev) => [...prev, committed]);
      setActiveTool('cursor');
      return;
    }

    if (!draftDrawing) {
      setDraftDrawing({
        id: `draft_${Date.now()}`,
        tool: activeTool,
        p1: pt,
        p2: pt,
        color: toolColor(activeTool),
      });
    } else {
      const committed: ChartDrawing = {
        ...draftDrawing,
        id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        p2: pt,
      };
      setDrawings((prev) => [...prev, committed]);
      setDraftDrawing(null);
      setActiveTool('cursor');
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draftDrawing) return;
    const pt = pixelToChartPoint(e.clientX, e.clientY);
    if (!pt) return;
    setDraftDrawing((prev) => (prev ? { ...prev, p2: pt } : null));
  };

  const toggleIndicator = (id: IndicatorId) => {
    setIndicators((prev) =>
      prev.map((item) => (item.id === id ? { ...item, enabled: !item.enabled } : item)),
    );
  };

  const updateIndicatorParam = (
    id: IndicatorId,
    field: 'period' | 'param2' | 'param3',
    value: number,
  ) => {
    if (!Number.isFinite(value) || value <= 0) return;
    setIndicators((prev) =>
      prev.map((item) => (item.id === id ? { ...item, [field]: value } : item)),
    );
  };

  const latestBar = candles[candles.length - 1];
  const prevBar = candles[Math.max(0, candles.length - 2)];
  const hudBar = hoverHud ?? (latestBar
    ? {
        timeSec: Math.floor(latestBar.timestamp / 1000),
        open: latestBar.open,
        high: latestBar.high,
        low: latestBar.low,
        close: latestBar.close,
        volume: latestBar.volume,
        changePct:
          prevBar && prevBar.close > 0 ? ((latestBar.close - prevBar.close) / prevBar.close) * 100 : 0,
      }
    : null);

  const activeIndicatorCount = indicators.filter((i) => i.enabled).length;
  const filteredIndicators = useMemo(() => {
    const q = indicatorSearch.trim().toLowerCase();
    return INDICATOR_CATALOG.filter((def) => {
      if (indicatorCategory !== 'all' && def.category !== indicatorCategory) return false;
      if (!q) return true;
      return (
        def.name.toLowerCase().includes(q) ||
        def.shortLabel.toLowerCase().includes(q) ||
        def.description.toLowerCase().includes(q)
      );
    });
  }, [indicatorSearch, indicatorCategory]);

  const drawingTools: Array<{
    id: DrawingTool;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'cursor', label: 'Crosshair / Pan & Zoom', icon: MousePointer },
    { id: 'trendline', label: 'Trendline', icon: TrendingUp },
    { id: 'hline', label: 'Horizontal Level', icon: Minus },
    { id: 'rect', label: 'Zone Rectangle', icon: Square },
    { id: 'fib', label: 'Fibonacci Retracement', icon: BarChart2 },
    { id: 'ruler', label: 'Price & % Ruler', icon: Ruler },
  ];

  const isIntradayInterval = interval !== '1d' && interval !== '1wk';

  return (
    <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-950 overflow-hidden flex flex-col">
      {/* Top Angel One / TradingView Style Control Bar */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 flex flex-wrap items-center justify-between gap-2">
        {/* Left: Symbol + Price + Timeframes */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold font-mono-tabular text-slate-900 dark:text-slate-100 whitespace-nowrap">
              {chartQuote?.ticker ?? symbol.replace(/\.(NS|BO)$/i, '')}
            </span>
            <span className="text-[11px] text-slate-400 whitespace-nowrap">
              · {chartQuote?.exchange ?? (symbol.endsWith('.BO') ? 'BSE' : 'NSE')}
            </span>
            {chartQuote && (
              <span
                className={`text-xs font-mono-tabular font-semibold whitespace-nowrap ${
                  chartQuote.change >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-700 dark:text-red-400'
                }`}
              >
                ₹{chartQuote.price.toFixed(2)} ({chartQuote.change >= 0 ? '+' : ''}
                {chartQuote.changePct.toFixed(2)}%)
              </span>
            )}
          </div>

          <div className="flex items-center p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded text-[11px]">
            {CHART_TIMEFRAMES.map((tf) => (
              <button
                key={tf.id}
                type="button"
                onClick={() => setIntervalState(tf.id)}
                className={`px-2 py-1 rounded font-mono-tabular font-medium transition-colors whitespace-nowrap shrink-0 ${
                  interval === tf.id
                    ? 'bg-white dark:bg-slate-950 text-blue-700 dark:text-blue-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>
        </div>

        {/* Right: Style + Indicators + Actions */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            aria-label="Select chart style"
            value={chartStyle}
            onChange={(e) => setChartStyle(e.target.value as ChartStyle)}
            className="px-2 py-1 text-[11px] border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            {CHART_STYLES.map((st) => (
              <option key={st.id} value={st.id}>
                {st.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setIndicatorModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="w-3 h-3 text-blue-700 dark:text-blue-400" />
            <span>fx Indicators ({activeIndicatorCount})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              chartApiRef.current?.timeScale().fitContent();
              chartApiRef.current?.priceScale('right').applyOptions({ autoScale: true });
            }}
            title="Fit content and reset price scale"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Fit</span>
          </button>

          {onToggleLiveSync && (
            <button
              type="button"
              onClick={onToggleLiveSync}
              className={`inline-flex items-center gap-1.5 px-2 py-1 text-[11px] border rounded whitespace-nowrap shrink-0 ${
                liveSyncEnabled
                  ? 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 bg-emerald-50/60 dark:bg-emerald-950/30'
                  : 'border-slate-200 dark:border-slate-700 text-slate-500'
              }`}
            >
              <Activity className="w-3 h-3" />
              <span>{liveSyncEnabled ? 'Live 3s' : 'Paused'}</span>
            </button>
          )}

          {onExpandFull && (
            <button
              type="button"
              onClick={onExpandFull}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-blue-700 hover:bg-blue-800 text-white rounded whitespace-nowrap shrink-0"
            >
              <Expand className="w-3 h-3" />
              <span>Full Terminal</span>
            </button>
          )}

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close chart drawer"
              className="p-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Live Crosshair OHLCV Telemetry Bar */}
      <div className="px-3 py-1.5 border-b border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tabular text-slate-600 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-3">
          {hudBar ? (
            <>
              <span className="text-slate-800 dark:text-slate-200 font-medium">
                {formatIstDateTime(hudBar.timeSec, isIntradayInterval)} IST
              </span>
              <span>O {hudBar.open.toFixed(2)}</span>
              <span>H {hudBar.high.toFixed(2)}</span>
              <span>L {hudBar.low.toFixed(2)}</span>
              <span
                className={
                  hudBar.close >= hudBar.open
                    ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                    : 'text-red-700 dark:text-red-400 font-semibold'
                }
              >
                C {hudBar.close.toFixed(2)} ({hudBar.changePct >= 0 ? '+' : ''}
                {hudBar.changePct.toFixed(2)}%)
              </span>
              <span>Vol {hudBar.volume.toLocaleString('en-IN')}</span>
            </>
          ) : (
            <span>Loading live OHLCV telemetry...</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[10px]">
          <span className="text-slate-400">
            {feedMode === 'ANGEL_HYBRID' ? 'Angel One SmartAPI + Adjusted OHLCV' : 'Exchange Live Feed'}
          </span>
          {lastFetchedAt && (
            <span className="text-slate-400">
              · {new Date(lastFetchedAt).toLocaleTimeString('en-IN')}
            </span>
          )}
        </div>
      </div>

      {/* Active Overlays Quick Toggle Strip */}
      <div className="px-3 py-1 border-b border-slate-100 dark:border-slate-800/60 flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="text-slate-400 mr-1">Active:</span>
        {indicators
          .filter((i) => i.enabled)
          .map((cfg) => {
            const def = INDICATOR_CATALOG.find((d) => d.id === cfg.id);
            if (!def) return null;
            return (
              <button
                key={cfg.id}
                type="button"
                onClick={() => toggleIndicator(cfg.id)}
                title="Click to toggle off"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono-tabular whitespace-nowrap"
              >
                <span
                  className="w-2 h-2 rounded-sm shrink-0"
                  style={{ backgroundColor: cfg.color }}
                />
                <span>
                  {def.shortLabel}
                  {def.paramLabel ? `(${cfg.period})` : ''}
                </span>
                <X className="w-2.5 h-2.5 text-slate-400" />
              </button>
            );
          })}
        {activeTool !== 'cursor' && (
          <span className="ml-auto text-[11px] text-blue-700 dark:text-blue-400 font-medium">
            {activeTool === 'hline'
              ? 'Click chart to place Horizontal Level (Esc cancels)'
              : draftDrawing
                ? 'Click second point to finish drawing (Esc cancels)'
                : `Click first point to draw ${activeTool} (Esc cancels)`}
          </span>
        )}
      </div>

      {/* Main Body: Left Drawing Rail + Canvas + Synced Drawing SVG Overlay */}
      <div className="flex flex-1 min-h-0 relative">
        {/* Left Vertical Drawing Rail */}
        <div className="w-10 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 py-2 flex flex-col items-center gap-1">
          {drawingTools.map((tool) => {
            const Icon = tool.icon;
            const active = activeTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                title={tool.label}
                aria-label={tool.label}
                onClick={() => {
                  setDraftDrawing(null);
                  setActiveTool(tool.id);
                }}
                className={`w-7 h-7 flex items-center justify-center rounded transition-colors ${
                  active
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            );
          })}

          <div className="w-6 border-t border-slate-200 dark:border-slate-800 my-1" />

          <button
            type="button"
            title="Undo Last Drawing"
            aria-label="Undo Last Drawing"
            disabled={drawings.length === 0}
            onClick={() => setDrawings((prev) => prev.slice(0, -1))}
            className="w-7 h-7 flex items-center justify-center rounded text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-35"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            title="Clear All Drawings on Symbol"
            aria-label="Clear All Drawings"
            disabled={drawings.length === 0}
            onClick={() => {
              setDrawings([]);
              setDraftDrawing(null);
            }}
            className="w-7 h-7 flex items-center justify-center rounded text-slate-500 dark:text-slate-400 hover:text-red-600 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-35"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Chart Viewport + Drawing SVG Overlay */}
        <div className="flex-1 min-w-0 relative">
          {loading && candles.length === 0 ? (
            <div
              style={{ height: totalChartHeight }}
              className="flex items-center justify-center text-xs text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-950"
            >
              Loading {interval} live candles for {symbol}...
            </div>
          ) : error && candles.length === 0 ? (
            <div
              style={{ height: totalChartHeight }}
              className="flex flex-col items-center justify-center gap-3 p-6 text-center bg-white dark:bg-slate-950"
            >
              <p className="text-xs text-red-700 dark:text-red-400 max-w-md">{error}</p>
              <button
                type="button"
                onClick={() => fetchChartData(false)}
                className="px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded hover:bg-blue-800"
              >
                Retry Live Feed
              </button>
            </div>
          ) : (
            <>
              <div
                ref={chartContainerRef}
                style={{ height: totalChartHeight }}
                className="w-full relative"
              />

              {/* Synchronized SVG Drawing Layer Locked to Main Price Pane */}
              <svg
                width={pane0Bounds.width}
                height={pane0Bounds.height}
                onPointerDown={handleSvgPointerDown}
                onPointerMove={handleSvgPointerMove}
                onContextMenu={(e) => {
                  if (activeTool !== 'cursor') {
                    e.preventDefault();
                    setDraftDrawing(null);
                    setActiveTool('cursor');
                  }
                }}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  zIndex: 10,
                  pointerEvents: activeTool === 'cursor' ? 'none' : 'auto',
                  cursor: activeTool === 'cursor' ? 'default' : 'crosshair',
                }}
              >
                {projectedDrawings.map((d) => {
                  if (d.tool === 'hline') {
                    return (
                      <g key={d.id}>
                        <line
                          x1={0}
                          y1={d.y1}
                          x2={pane0Bounds.width}
                          y2={d.y1}
                          stroke={d.color}
                          strokeWidth={1.5}
                          strokeDasharray="5 3"
                        />
                        <text
                          x={8}
                          y={Math.max(12, d.y1 - 4)}
                          fill={d.color}
                          fontSize={10}
                          fontFamily="JetBrains Mono, monospace"
                        >
                          ₹{d.p1.price.toFixed(2)}
                        </text>
                      </g>
                    );
                  }

                  if (d.tool === 'trendline') {
                    return (
                      <g key={d.id}>
                        <line
                          x1={d.x1}
                          y1={d.y1}
                          x2={d.x2}
                          y2={d.y2}
                          stroke={d.color}
                          strokeWidth={2}
                        />
                        <circle cx={d.x1} cy={d.y1} r={3.5} fill={d.color} />
                        <circle cx={d.x2} cy={d.y2} r={3.5} fill={d.color} />
                      </g>
                    );
                  }

                  if (d.tool === 'rect') {
                    const rx = Math.min(d.x1, d.x2);
                    const ry = Math.min(d.y1, d.y2);
                    const rw = Math.max(2, Math.abs(d.x2 - d.x1));
                    const rh = Math.max(2, Math.abs(d.y2 - d.y1));
                    return (
                      <g key={d.id}>
                        <rect
                          x={rx}
                          y={ry}
                          width={rw}
                          height={rh}
                          fill={d.color}
                          fillOpacity={0.14}
                          stroke={d.color}
                          strokeWidth={1.5}
                        />
                      </g>
                    );
                  }

                  if (d.tool === 'fib') {
                    const minX = Math.min(d.x1, d.x2);
                    const maxX = Math.max(minX + 60, Math.max(d.x1, d.x2));
                    const pStart = d.p1.price;
                    const pEnd = d.p2?.price ?? d.p1.price;
                    const fibLevels = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
                    return (
                      <g key={d.id}>
                        {fibLevels.map((ratio) => {
                          const y = d.y1 + (d.y2 - d.y1) * ratio;
                          const lvlPrice = pStart + (pEnd - pStart) * ratio;
                          return (
                            <g key={ratio}>
                              <line
                                x1={minX}
                                y1={y}
                                x2={maxX}
                                y2={y}
                                stroke={d.color}
                                strokeWidth={ratio === 0.5 || ratio === 0.618 ? 1.5 : 1}
                                strokeDasharray={ratio === 0 || ratio === 1 ? undefined : '3 3'}
                              />
                              <text
                                x={minX + 4}
                                y={y - 3}
                                fill={d.color}
                                fontSize={10}
                                fontFamily="JetBrains Mono, monospace"
                              >
                                {(ratio * 100).toFixed(1)}% (₹{lvlPrice.toFixed(1)})
                              </text>
                            </g>
                          );
                        })}
                      </g>
                    );
                  }

                  if (d.tool === 'ruler') {
                    const pStart = d.p1.price;
                    const pEnd = d.p2?.price ?? d.p1.price;
                    const diff = pEnd - pStart;
                    const pct = pStart > 0 ? (diff / pStart) * 100 : 0;
                    const rx = Math.min(d.x1, d.x2);
                    const ry = Math.min(d.y1, d.y2);
                    const rw = Math.max(2, Math.abs(d.x2 - d.x1));
                    const rh = Math.max(2, Math.abs(d.y2 - d.y1));
                    const positive = diff >= 0;
                    const color = positive ? '#16A34A' : '#DC2626';
                    return (
                      <g key={d.id}>
                        <rect
                          x={rx}
                          y={ry}
                          width={rw}
                          height={rh}
                          fill={color}
                          fillOpacity={0.14}
                          stroke={color}
                          strokeWidth={1.3}
                          strokeDasharray="3 2"
                        />
                        <text
                          x={rx + 6}
                          y={Math.max(14, ry + 14)}
                          fill={color}
                          fontSize={11}
                          fontWeight={600}
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {diff >= 0 ? '+' : ''}₹{diff.toFixed(2)} ({pct >= 0 ? '+' : ''}
                          {pct.toFixed(2)}%)
                        </text>
                      </g>
                    );
                  }

                  return null;
                })}
              </svg>
            </>
          )}

          {loading && candles.length > 0 && (
            <div className="absolute top-2 right-16 z-20 px-2 py-0.5 text-[10px] font-mono-tabular bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 rounded text-slate-600 dark:text-slate-300">
              Syncing {interval}...
            </div>
          )}
        </div>
      </div>

      {/* fx Indicators Searchable Modal */}
      {indicatorModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[82vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Technical Indicators &amp; Overlays ({INDICATOR_CATALOG.length})
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Toggle price overlays or lower oscillator panes and adjust custom periods
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIndicatorModalOpen(false)}
                className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-3 text-xs">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  autoFocus
                  value={indicatorSearch}
                  onChange={(e) => setIndicatorSearch(e.target.value)}
                  placeholder="Search RSI, EMA, VWAP, Supertrend, Ichimoku, MACD..."
                  className="w-full pl-8 pr-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded">
                {(
                  [
                    ['all', 'All'],
                    ['overlay', 'Overlays'],
                    ['oscillator', 'Oscillators'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setIndicatorCategory(key)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded ${
                      indicatorCategory === key
                        ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {filteredIndicators.map((def) => {
                const cfg = indicators.find((i) => i.id === def.id);
                if (!cfg) return null;
                return (
                  <div
                    key={def.id}
                    className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                  >
                    <label className="flex items-start gap-3 flex-1 min-w-[230px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cfg.enabled}
                        onChange={() => toggleIndicator(def.id)}
                        className="mt-0.5 rounded border-slate-300"
                      />
                      <div>
                        <div className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                          <span
                            className="w-2.5 h-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: cfg.color }}
                          />
                          <span>{def.name}</span>
                          <span className="text-[10px] text-slate-400 font-normal">
                            · {def.category === 'overlay' ? 'Price Overlay' : 'Lower Pane'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {def.description}
                        </div>
                      </div>
                    </label>

                    {def.paramLabel && (
                      <div className="flex items-center gap-2 font-mono-tabular">
                        <label className="text-[11px] text-slate-500">
                          {def.paramLabel}
                          <input
                            type="number"
                            min={1}
                            max={500}
                            value={cfg.period}
                            onChange={(e) =>
                              updateIndicatorParam(def.id, 'period', Number(e.target.value))
                            }
                            className="ml-1.5 w-14 px-1.5 py-0.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 text-right"
                          />
                        </label>
                        {def.param2Label && (
                          <label className="text-[11px] text-slate-500">
                            {def.param2Label}
                            <input
                              type="number"
                              min={1}
                              max={200}
                              value={cfg.param2 ?? def.defaultParam2 ?? 2}
                              onChange={(e) =>
                                updateIndicatorParam(def.id, 'param2', Number(e.target.value))
                              }
                              className="ml-1.5 w-14 px-1.5 py-0.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 text-right"
                            />
                          </label>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
              <span className="text-slate-500 dark:text-slate-400">
                {activeIndicatorCount} active indicators saved to browser preferences
              </span>
              <button
                type="button"
                onClick={() => setIndicatorModalOpen(false)}
                className="px-4 py-1.5 bg-blue-700 hover:bg-blue-800 text-white rounded font-medium"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
