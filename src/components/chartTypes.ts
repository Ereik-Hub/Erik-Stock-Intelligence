import type { ChartInterval } from '../shared/types.ts';

export type ChartStyle = 'candles' | 'hollow' | 'heikin_ashi' | 'bars' | 'line' | 'area';

export type DrawingTool = 'cursor' | 'trendline' | 'hline' | 'rect' | 'fib' | 'ruler';

export type IndicatorCategory = 'overlay' | 'oscillator';

export type IndicatorId =
  | 'ema_9'
  | 'ema_21'
  | 'ema_50'
  | 'sma_20'
  | 'sma_50'
  | 'sma_200'
  | 'wma_20'
  | 'vwap'
  | 'bollinger'
  | 'supertrend'
  | 'psar'
  | 'ichimoku'
  | 'donchian'
  | 'keltner'
  | 'cpr_pivots'
  | 'support_res'
  | 'volume'
  | 'rsi'
  | 'macd'
  | 'stochastic'
  | 'adx'
  | 'atr'
  | 'cci'
  | 'willr'
  | 'obv';

export interface IndicatorDefinition {
  id: IndicatorId;
  name: string;
  shortLabel: string;
  category: IndicatorCategory;
  description: string;
  defaultEnabled: boolean;
  defaultPeriod: number;
  defaultParam2?: number;
  defaultParam3?: number;
  paramLabel?: string;
  param2Label?: string;
  param3Label?: string;
  defaultColor: string;
}

export interface IndicatorSetting {
  id: IndicatorId;
  enabled: boolean;
  period: number;
  param2?: number;
  param3?: number;
  color: string;
}

export interface ChartDrawingPoint {
  time: number; // Unix seconds
  price: number;
}

export interface ChartDrawing {
  id: string;
  tool: Exclude<DrawingTool, 'cursor'>;
  p1: ChartDrawingPoint;
  p2?: ChartDrawingPoint;
  color: string;
}

export interface SavedChartPreferences {
  interval: ChartInterval;
  style: ChartStyle;
  indicators: IndicatorSetting[];
}

export const CHART_TIMEFRAMES: Array<{ id: ChartInterval; label: string }> = [
  { id: '1m', label: '1m' },
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '30m', label: '30m' },
  { id: '1h', label: '1h' },
  { id: '1d', label: '1D' },
  { id: '1wk', label: '1W' },
];

export const CHART_STYLES: Array<{ id: ChartStyle; label: string }> = [
  { id: 'candles', label: 'Candles' },
  { id: 'hollow', label: 'Hollow' },
  { id: 'heikin_ashi', label: 'Heikin Ashi' },
  { id: 'bars', label: 'OHLC Bars' },
  { id: 'line', label: 'Line' },
  { id: 'area', label: 'Area' },
];

export const INDICATOR_CATALOG: IndicatorDefinition[] = [
  // Overlays (Main Price Chart)
  {
    id: 'ema_9',
    name: 'Exponential Moving Average (Fast)',
    shortLabel: 'EMA',
    category: 'overlay',
    description: 'Short-term momentum EMA reacting quickly to intraday and swing turns',
    defaultEnabled: true,
    defaultPeriod: 9,
    paramLabel: 'Length',
    defaultColor: '#8B5CF6',
  },
  {
    id: 'ema_21',
    name: 'Exponential Moving Average (Swing)',
    shortLabel: 'EMA',
    category: 'overlay',
    description: 'Primary Angel One pullback EMA widely tracked on 15m and Daily charts',
    defaultEnabled: true,
    defaultPeriod: 21,
    paramLabel: 'Length',
    defaultColor: '#0EA5E9',
  },
  {
    id: 'ema_50',
    name: 'Exponential Moving Average (Medium)',
    shortLabel: 'EMA',
    category: 'overlay',
    description: 'Intermediate institutional trend baseline',
    defaultEnabled: false,
    defaultPeriod: 50,
    paramLabel: 'Length',
    defaultColor: '#F59E0B',
  },
  {
    id: 'sma_20',
    name: 'Simple Moving Average (20)',
    shortLabel: 'SMA',
    category: 'overlay',
    description: '20-period mean trend curve',
    defaultEnabled: false,
    defaultPeriod: 20,
    paramLabel: 'Length',
    defaultColor: '#2563EB',
  },
  {
    id: 'sma_50',
    name: 'Simple Moving Average (50)',
    shortLabel: 'SMA',
    category: 'overlay',
    description: '50-DMA medium-term institutional trend gauge',
    defaultEnabled: false,
    defaultPeriod: 50,
    paramLabel: 'Length',
    defaultColor: '#D97706',
  },
  {
    id: 'sma_200',
    name: 'Simple Moving Average (200)',
    shortLabel: 'SMA',
    category: 'overlay',
    description: 'Long-term bull/bear structural market divider',
    defaultEnabled: false,
    defaultPeriod: 200,
    paramLabel: 'Length',
    defaultColor: '#EF4444',
  },
  {
    id: 'wma_20',
    name: 'Weighted Moving Average (WMA)',
    shortLabel: 'WMA',
    category: 'overlay',
    description: 'Linearly front-weighted trend average reducing lag',
    defaultEnabled: false,
    defaultPeriod: 20,
    paramLabel: 'Length',
    defaultColor: '#EC4899',
  },
  {
    id: 'vwap',
    name: 'Session VWAP',
    shortLabel: 'VWAP',
    category: 'overlay',
    description: 'IST trading-session volume-weighted fair execution benchmark',
    defaultEnabled: true,
    defaultPeriod: 1,
    defaultColor: '#06B6D4',
  },
  {
    id: 'bollinger',
    name: 'Bollinger Bands',
    shortLabel: 'BB',
    category: 'overlay',
    description: 'Volatility envelope centered on SMA +/- standard deviations',
    defaultEnabled: false,
    defaultPeriod: 20,
    defaultParam2: 2,
    paramLabel: 'Length',
    param2Label: 'StdDev',
    defaultColor: '#64748B',
  },
  {
    id: 'supertrend',
    name: 'Supertrend',
    shortLabel: 'ST',
    category: 'overlay',
    description: 'ATR-based trailing regime band widely used in Angel One Spark',
    defaultEnabled: true,
    defaultPeriod: 10,
    defaultParam2: 3,
    paramLabel: 'ATR Len',
    param2Label: 'Factor',
    defaultColor: '#10B981',
  },
  {
    id: 'psar',
    name: 'Parabolic SAR',
    shortLabel: 'PSAR',
    category: 'overlay',
    description: 'Stop-and-reverse parabolic acceleration trajectory',
    defaultEnabled: false,
    defaultPeriod: 2,
    defaultParam2: 20,
    paramLabel: 'Step %',
    param2Label: 'Max %',
    defaultColor: '#A855F7',
  },
  {
    id: 'ichimoku',
    name: 'Ichimoku Cloud',
    shortLabel: 'ICHI',
    category: 'overlay',
    description: 'Conversion (Tenkan), Base (Kijun), and Senkou Leading spans',
    defaultEnabled: false,
    defaultPeriod: 9,
    defaultParam2: 26,
    defaultParam3: 52,
    paramLabel: 'Tenkan',
    param2Label: 'Kijun',
    param3Label: 'Span B',
    defaultColor: '#14B8A6',
  },
  {
    id: 'donchian',
    name: 'Donchian Channels',
    shortLabel: 'DC',
    category: 'overlay',
    description: 'Highest-high / lowest-low breakout channel',
    defaultEnabled: false,
    defaultPeriod: 20,
    paramLabel: 'Length',
    defaultColor: '#6366F1',
  },
  {
    id: 'keltner',
    name: 'Keltner Channels',
    shortLabel: 'KC',
    category: 'overlay',
    description: 'EMA envelope buffered by Average True Range multiples',
    defaultEnabled: false,
    defaultPeriod: 20,
    defaultParam2: 2,
    paramLabel: 'Length',
    param2Label: 'ATR Mult',
    defaultColor: '#F97316',
  },
  {
    id: 'cpr_pivots',
    name: 'CPR & Floor Pivots (R1/S1)',
    shortLabel: 'CPR',
    category: 'overlay',
    description: 'Previous-session Central Pivot Range (TC/P/BC) plus R1 & S1 levels',
    defaultEnabled: false,
    defaultPeriod: 1,
    defaultColor: '#EAB308',
  },
  {
    id: 'support_res',
    name: 'Auto Support & Resistance',
    shortLabel: 'S/R',
    category: 'overlay',
    description: 'Clustered swing-high supply and swing-low demand price levels',
    defaultEnabled: true,
    defaultPeriod: 90,
    defaultColor: '#16A34A',
  },

  // Oscillators (Lower Stacked Panes)
  {
    id: 'volume',
    name: 'Volume & 20-Bar Average',
    shortLabel: 'VOL',
    category: 'oscillator',
    description: 'Color-coded traded share volume pane with 20-period average curve',
    defaultEnabled: true,
    defaultPeriod: 20,
    paramLabel: 'Vol MA',
    defaultColor: '#3B82F6',
  },
  {
    id: 'rsi',
    name: 'Relative Strength Index (RSI)',
    shortLabel: 'RSI',
    category: 'oscillator',
    description: 'Wilder momentum oscillator with 70/30 overbought/oversold guides',
    defaultEnabled: true,
    defaultPeriod: 14,
    paramLabel: 'Length',
    defaultColor: '#2563EB',
  },
  {
    id: 'macd',
    name: 'MACD (12, 26, 9)',
    shortLabel: 'MACD',
    category: 'oscillator',
    description: 'Moving Average Convergence Divergence line, signal, and histogram',
    defaultEnabled: false,
    defaultPeriod: 12,
    defaultParam2: 26,
    defaultParam3: 9,
    paramLabel: 'Fast',
    param2Label: 'Slow',
    param3Label: 'Signal',
    defaultColor: '#0284C7',
  },
  {
    id: 'stochastic',
    name: 'Stochastic (%K / %D)',
    shortLabel: 'STOCH',
    category: 'oscillator',
    description: 'Smoothed %K and %D stochastic range oscillator',
    defaultEnabled: false,
    defaultPeriod: 14,
    defaultParam2: 3,
    defaultParam3: 3,
    paramLabel: '%K Len',
    param2Label: 'Smooth',
    param3Label: '%D Len',
    defaultColor: '#7C3AED',
  },
  {
    id: 'adx',
    name: 'ADX / Directional Index (DMI)',
    shortLabel: 'ADX',
    category: 'oscillator',
    description: 'Trend strength (ADX) paired with +DI and -DI directional lines',
    defaultEnabled: false,
    defaultPeriod: 14,
    paramLabel: 'Length',
    defaultColor: '#D97706',
  },
  {
    id: 'atr',
    name: 'Average True Range (ATR)',
    shortLabel: 'ATR',
    category: 'oscillator',
    description: 'Bar-by-bar absolute INR volatility measure',
    defaultEnabled: false,
    defaultPeriod: 14,
    paramLabel: 'Length',
    defaultColor: '#DC2626',
  },
  {
    id: 'cci',
    name: 'Commodity Channel Index (CCI)',
    shortLabel: 'CCI',
    category: 'oscillator',
    description: 'Statistical deviation from typical price moving average',
    defaultEnabled: false,
    defaultPeriod: 20,
    paramLabel: 'Length',
    defaultColor: '#059669',
  },
  {
    id: 'willr',
    name: 'Williams %R',
    shortLabel: 'W%R',
    category: 'oscillator',
    description: 'Close position relative to N-bar high-low range (-100 to 0)',
    defaultEnabled: false,
    defaultPeriod: 14,
    paramLabel: 'Length',
    defaultColor: '#9333EA',
  },
  {
    id: 'obv',
    name: 'On-Balance Volume (OBV)',
    shortLabel: 'OBV',
    category: 'oscillator',
    description: 'Cumulative net volume flow confirming price breakouts',
    defaultEnabled: false,
    defaultPeriod: 1,
    defaultColor: '#0D9488',
  },
];

const PREFS_KEY = 'erik_chart_prefs_v1';
const DRAWINGS_KEY_PREFIX = 'erik_chart_drawings_v1::';

export function buildDefaultIndicatorSettings(): IndicatorSetting[] {
  return INDICATOR_CATALOG.map((def) => ({
    id: def.id,
    enabled: def.defaultEnabled,
    period: def.defaultPeriod,
    param2: def.defaultParam2,
    param3: def.defaultParam3,
    color: def.defaultColor,
  }));
}

export function loadSavedChartPrefs(): SavedChartPreferences {
  const defaults: SavedChartPreferences = {
    interval: '1d',
    style: 'candles',
    indicators: buildDefaultIndicatorSettings(),
  };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<SavedChartPreferences>;
    const byId = new Map<IndicatorId, IndicatorSetting>();
    for (const item of parsed.indicators ?? []) {
      if (item && item.id) byId.set(item.id, item);
    }
    const mergedIndicators = buildDefaultIndicatorSettings().map((d) => {
      const saved = byId.get(d.id);
      return saved
        ? {
            ...d,
            enabled: Boolean(saved.enabled),
            period: Number.isFinite(saved.period) && saved.period > 0 ? saved.period : d.period,
            param2:
              saved.param2 !== undefined && Number.isFinite(saved.param2) && saved.param2 > 0
                ? saved.param2
                : d.param2,
            param3:
              saved.param3 !== undefined && Number.isFinite(saved.param3) && saved.param3 > 0
                ? saved.param3
                : d.param3,
            color: typeof saved.color === 'string' && saved.color ? saved.color : d.color,
          }
        : d;
    });
    return {
      interval: parsed.interval ?? defaults.interval,
      style: parsed.style ?? defaults.style,
      indicators: mergedIndicators,
    };
  } catch {
    return defaults;
  }
}

export function saveChartPrefs(prefs: SavedChartPreferences): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota issues cleanly
  }
}

export function loadSymbolDrawings(symbol: string): ChartDrawing[] {
  try {
    const raw = localStorage.getItem(`${DRAWINGS_KEY_PREFIX}${symbol.toUpperCase()}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ChartDrawing[]) : [];
  } catch {
    return [];
  }
}

export function saveSymbolDrawings(symbol: string, drawings: ChartDrawing[]): void {
  try {
    localStorage.setItem(`${DRAWINGS_KEY_PREFIX}${symbol.toUpperCase()}`, JSON.stringify(drawings));
  } catch {
    // Ignore storage quota issues cleanly
  }
}
