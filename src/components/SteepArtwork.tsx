import { ArrowRight, BarChart3 } from 'lucide-react';
import React from 'react';
import type { QuoteSnapshot } from '../shared/types.ts';

export const SteepBrandSymbol: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 28 28" fill="none" aria-hidden="true" className={className}>
    <path
      d="M14 2.5L24.5 8.5V19.5L14 25.5L3.5 19.5V8.5L14 2.5Z"
      stroke="currentColor"
      strokeWidth="1.3"
    />
    <path d="M14 2.5V14M14 14L24.5 8.5M14 14L3.5 8.5M14 14V25.5" stroke="currentColor" strokeWidth="1.1" strokeOpacity="0.65" />
    <path d="M14 6.5L15.1 9.4L18 10.5L15.1 11.6L14 14.5L12.9 11.6L10 10.5L12.9 9.4L14 6.5Z" fill="currentColor" />
  </svg>
);

export const SteepEditorialOpening: React.FC<{
  activeQuote: QuoteSnapshot | null;
  indexedTotal: number;
  onExploreWorkspace: () => void;
  onOpenActiveChart: () => void;
}> = ({ activeQuote, indexedTotal, onExploreWorkspace, onOpenActiveChart }) => {
  return (
    <section className="relative overflow-hidden border-b border-[#E7E8EA] dark:border-white/[0.05] bg-[#FAFAFB] dark:bg-[#121212]">
      {/* Opening Aubergine & Dim Teal-Violet Atmospheric Light (Dark Mode) / Pastel Wash (Light Mode) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 dark:steep-atmosphere-dark"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-16 left-[8%] w-[420px] h-[180px] rounded-full blur-[75px] opacity-25 dark:opacity-[0.15] bg-[#14b8a6]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-14 left-1/2 -translate-x-1/2 w-[480px] h-[190px] rounded-full blur-[75px] opacity-20 dark:opacity-[0.22] bg-[#6d28d9]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-14 right-[12%] w-[360px] h-[160px] rounded-full blur-[80px] opacity-25 dark:opacity-0 bg-[#fbe1d1]"
      />
      {/* Fine Monochrome SVG Turbulence Texture */}
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.03] dark:opacity-[0.045]"
      >
        <filter id="steep-opening-grain">
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" stitchTiles="stitch" />
        </filter>
        <rect width="100%" height="100%" filter="url(#steep-opening-grain)" />
      </svg>

      <div className="relative max-w-[1200px] mx-auto px-6 sm:px-10 py-5 sm:py-6 text-center">
        <div className="max-w-[760px] mx-auto space-y-2.5">
          <h1 className="steep-hero-title text-[26px] sm:text-[32px] lg:text-[38px] text-[#17191C] dark:text-[#E7E7E7]">
            Trade clarity, not dashboard noise.
          </h1>
          <p className="text-[13px] sm:text-[14px] leading-[1.45] text-[#777B86] dark:text-[#898989] max-w-[600px] mx-auto">
            Deterministic NSE &amp; BSE equity intelligence across{' '}
            {indexedTotal > 0 ? indexedTotal.toLocaleString('en-IN') : '7,800+'} listed stocks,
            anchored in live tick streams and verifiable risk levels.
          </p>

          <div className="pt-1 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onExploreWorkspace}
              className="steep-pill-primary h-8 px-4 text-xs font-medium"
            >
              <span>Enter Live Workspace</span>
            </button>
            <button
              type="button"
              onClick={onOpenActiveChart}
              className="steep-pill-ghost h-8 px-4 text-xs font-medium"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Open {activeQuote?.ticker ?? 'RELIANCE'} Chart</span>
              <ArrowRight className="w-3.5 h-3.5 opacity-70" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};

export const SteepSpectralConstructionSvg: React.FC<{ className?: string }> = ({
  className = 'w-full max-w-[440px] h-auto',
}) => (
  <svg
    viewBox="0 0 480 300"
    fill="none"
    aria-label="Isometric quantitative prism wireframe illustration"
    className={className}
  >
    <defs>
      <linearGradient id="steep-spectral-face" x1="170" y1="65" x2="290" y2="235" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#6D28D9" stopOpacity="0.88" />
        <stop offset="55%" stopColor="#4D2F87" stopOpacity="0.65" />
        <stop offset="100%" stopColor="#E6A960" stopOpacity="0.72" />
      </linearGradient>
      <linearGradient id="steep-beam" x1="250" y1="145" x2="460" y2="95" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#14B8A6" stopOpacity="0.34" />
        <stop offset="60%" stopColor="#7C3AED" stopOpacity="0.18" />
        <stop offset="100%" stopColor="#7C3AED" stopOpacity="0" />
      </linearGradient>
      <filter id="steep-prism-glow" x="-30%" y="-30%" width="160%" height="160%">
        <feGaussianBlur stdDeviation="14" />
      </filter>
    </defs>

    {/* Subtle tapering spectral beam */}
    <polygon points="248,118 456,56 456,162 248,195" fill="url(#steep-beam)" />

    {/* Glowing blurred under-plane */}
    <polygon
      points="178,94 252,58 252,202 178,238"
      fill="url(#steep-spectral-face)"
      filter="url(#steep-prism-glow)"
      opacity="0.5"
    />

    {/* Rear wireframe prism module */}
    <path
      d="M72 132L152 94L224 130L144 168L72 132Z"
      stroke="currentColor"
      strokeOpacity="0.45"
      strokeWidth="1"
    />
    <path
      d="M72 132V208L144 244V168M144 244L224 206V130"
      stroke="currentColor"
      strokeOpacity="0.45"
      strokeWidth="1"
    />

    {/* Foreground isometric hero prism */}
    <polygon
      points="178,94 252,58 252,202 178,238"
      fill="url(#steep-spectral-face)"
      stroke="currentColor"
      strokeOpacity="0.9"
      strokeWidth="1.1"
    />
    <path
      d="M178 94L268 48L342 84L252 130M342 84V228L252 274L178 238M252 130V274"
      stroke="currentColor"
      strokeOpacity="0.78"
      strokeWidth="1"
    />

    {/* Arch baseline */}
    <path d="M40 248H435" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1" />

    {/* Four-ray starlight sparks */}
    <path d="M358 76L360.2 82.8L367 85L360.2 87.2L358 94L355.8 87.2L349 85L355.8 82.8L358 76Z" fill="currentColor" fillOpacity="0.9" />
    <path d="M116 74L117.4 78.6L122 80L117.4 81.4L116 86L114.6 81.4L110 80L114.6 78.6L116 74Z" fill="currentColor" fillOpacity="0.7" />
    <circle cx="404" cy="126" r="2" fill="currentColor" fillOpacity="0.55" />
    <circle cx="322" cy="48" r="1.5" fill="currentColor" fillOpacity="0.5" />
  </svg>
);

export const SteepThresholdDoorwaySvg: React.FC<{ className?: string }> = ({
  className = 'w-full max-w-[380px] h-auto',
}) => (
  <svg
    viewBox="0 0 380 280"
    fill="none"
    aria-label="Open threshold doorway revealing distant starlight"
    className={className}
  >
    {/* Imperfect horizontal ground line */}
    <path d="M24 246C118 244.8 258 247 356 245.5" stroke="currentColor" strokeOpacity="0.32" strokeWidth="1" />

    {/* Narrow contrasting doorway interior wedge */}
    <polygon points="154,48 232,48 232,246 154,246" fill="currentColor" fillOpacity="0.06" />

    {/* Distant starlight dots and four-ray star inside threshold */}
    <circle cx="198" cy="108" r="1.8" fill="currentColor" fillOpacity="0.7" />
    <circle cx="212" cy="146" r="1.4" fill="currentColor" fillOpacity="0.45" />
    <circle cx="186" cy="176" r="1.2" fill="currentColor" fillOpacity="0.4" />
    <path d="M206 86L207.8 91.2L213 93L207.8 94.8L206 100L204.2 94.8L199 93L204.2 91.2L206 86Z" fill="currentColor" fillOpacity="0.88" />

    {/* Door frame outer outline */}
    <path d="M148 246V42H238V246" stroke="currentColor" strokeWidth="1.2" strokeOpacity="0.85" />

    {/* Open perspective door leaf */}
    <polygon
      points="148,42 192,62 192,232 148,246"
      fill="currentColor"
      fillOpacity="0.04"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeOpacity="0.9"
    />
    {/* Rounded door handle */}
    <circle cx="183" cy="148" r="2.2" fill="currentColor" fillOpacity="0.85" />
  </svg>
);

export const SteepEditorialClosingAndDirectory: React.FC<{
  onNavigateModule: (moduleId: string) => void;
  onOpenChart: () => void;
}> = ({ onNavigateModule, onOpenChart }) => {
  return (
    <div className="mt-8 border-t border-[#E7E8EA] dark:border-white/[0.05]">
      {/* Spectral Architecture Chapter */}
      <section className="max-w-[1200px] mx-auto px-6 sm:px-10 py-6 sm:py-8">
        <div className="steep-panel p-5 sm:p-7 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          <div className="lg:col-span-7 space-y-2.5">
            <h2 className="steep-chapter-title text-[22px] sm:text-[26px] text-[#17191C] dark:text-[#E7E7E7]">
              Deterministic models, open to inspection.
            </h2>
            <p className="text-[13px] leading-[1.45] text-[#777B86] dark:text-[#A0A0A0] max-w-[480px]">
              Every factor weight, entry level, and stop-loss boundary is computed directly from
              exchange candles and fundamentals with zero black-box score inflation.
            </p>
            <div className="pt-0.5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigateModule('governance')}
                className="steep-pill-ghost h-8 px-4 text-xs font-medium"
              >
                <span>Inspect Factor Registry</span>
                <ArrowRight className="w-3.5 h-3.5 opacity-70" />
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 flex justify-center lg:justify-end text-[#17191C] dark:text-[#E7E7E7]">
            <SteepSpectralConstructionSvg className="w-full max-w-[230px] h-auto" />
          </div>

          <div className="lg:col-span-12 pt-4 border-t border-[#E7E8EA] dark:border-white/[0.06] grid grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div className="space-y-0.5">
              <div className="font-medium text-[#17191C] dark:text-[#E7E7E7]">6 Horizon Scanners</div>
              <p className="text-[#777B86] dark:text-[#898989]">
                Intraday through Multibagger screening across 7,800+ equities.
              </p>
            </div>
            <div className="space-y-0.5">
              <div className="font-medium text-[#17191C] dark:text-[#E7E7E7]">25+ Chart Studies</div>
              <p className="text-[#777B86] dark:text-[#898989]">
                Flicker-free live 1m–1W bars, drawing tools, and Angel One depth.
              </p>
            </div>
            <div className="space-y-0.5">
              <div className="font-medium text-[#17191C] dark:text-[#E7E7E7]">Walk-Forward Proofs</div>
              <p className="text-[#777B86] dark:text-[#898989]">
                In-sample and out-of-sample testing with Indian STT &amp; slippage.
              </p>
            </div>
            <div className="space-y-0.5">
              <div className="font-medium text-[#17191C] dark:text-[#E7E7E7]">Verified Grounding</div>
              <p className="text-[#777B86] dark:text-[#898989]">
                Live SEBI, RBI, FII/DII, and exchange disclosures with direct links.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Closing Threshold Invitation */}
      <section className="max-w-[1200px] mx-auto px-6 sm:px-10 py-14 sm:py-20">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-10 items-center">
          <div className="md:col-span-7 space-y-5">
            <h2 className="steep-chapter-title text-[38px] sm:text-[52px] text-[#17191C] dark:text-[#E7E7E7]">
              Step inside calmer Indian market research.
            </h2>
            <p className="text-[18px] leading-[1.45] text-[#777B86] dark:text-[#A0A0A0] max-w-[460px]">
              Switch seamlessly between live Angel One SmartAPI sessions, multi-horizon setups,
              and synchronized charting in one quiet workspace.
            </p>
            <div className="pt-2 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={onOpenChart}
                className="steep-pill-primary h-11 px-6 text-[16px]"
              >
                <span>Open Live Chart</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateModule('angel_one')}
                className="steep-pill-ghost h-11 px-6 text-[16px]"
              >
                <span>Angel One Setup</span>
                <ArrowRight className="w-4 h-4 opacity-70" />
              </button>
            </div>
          </div>

          <div className="md:col-span-5 flex justify-center md:justify-end text-[#17191C] dark:text-[#E7E7E7]">
            <SteepThresholdDoorwaySvg />
          </div>
        </div>
      </section>

      {/* Five-Column Steep Directory Footer */}
      <footer className="bg-[#F7F7F8] dark:bg-[#1A1A1A] border-t border-[#E7E8EA] dark:border-white/[0.05] py-16">
        <div className="max-w-[1200px] mx-auto px-6 sm:px-10">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-6 text-[14px]">
            <div className="col-span-2 sm:col-span-1 space-y-3">
              <div className="inline-flex items-center gap-2 text-[#17191C] dark:text-[#E7E7E7]">
                <SteepBrandSymbol className="w-5 h-5" />
                <span className="font-display text-base">ERIK</span>
              </div>
              <p className="text-xs text-[#777B86] dark:text-[#898989] leading-relaxed">
                Quantitative NSE &amp; BSE equity intelligence.
              </p>
            </div>

            <div className="space-y-3">
              <div className="text-sm font-medium text-[#17191C] dark:text-[#E7E7E7]">Market Pulse</div>
              <ul className="space-y-2.5 text-[#777B86] dark:text-[#9E9E9E]">
                <li>
                  <button type="button" onClick={() => onNavigateModule('live_market')} className="hover:underline underline-offset-4">
                    Live Market
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => onNavigateModule('sector_rotation')} className="hover:underline underline-offset-4">
                    Sector Rotation
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => onNavigateModule('fii_dii')} className="hover:underline underline-offset-4">
                    FII / DII Flows
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => onNavigateModule('news')} className="hover:underline underline-offset-4">
                    Verified News
                  </button>
                </li>
              </ul>
            </div>

            <div className="space-y-3">
              <div className="text-sm font-medium text-[#17191C] dark:text-[#E7E7E7]">Horizons</div>
              <ul className="space-y-2.5 text-[#777B86] dark:text-[#9E9E9E]">
                <li>
                  <button type="button" onClick={() => onNavigateModule('intraday')} className="hover:underline underline-offset-4">
                    Intraday Engine
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => onNavigateModule('btst')} className="hover:underline underline-offset-4">
                    BTST Engine
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => onNavigateModule('swing')} className="hover:underline underline-offset-4">
                    Swing Trading
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => onNavigateModule('multibagger')} className="hover:underline underline-offset-4">
                    Multibagger Finder
                  </button>
                </li>
              </ul>
            </div>

            <div className="space-y-3">
              <div className="text-sm font-medium text-[#17191C] dark:text-[#E7E7E7]">Deep Research</div>
              <ul className="space-y-2.5 text-[#777B86] dark:text-[#9E9E9E]">
                <li>
                  <button type="button" onClick={() => onNavigateModule('technicals')} className="hover:underline underline-offset-4">
                    Chart Terminal
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => onNavigateModule('fundamentals')} className="hover:underline underline-offset-4">
                    Fundamentals
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => onNavigateModule('screener')} className="hover:underline underline-offset-4">
                    Stock Screener
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => onNavigateModule('ai_assistant')} className="hover:underline underline-offset-4">
                    Research Assistant
                  </button>
                </li>
              </ul>
            </div>

            <div className="space-y-3">
              <div className="text-sm font-medium text-[#17191C] dark:text-[#E7E7E7]">Quant &amp; API</div>
              <ul className="space-y-2.5 text-[#777B86] dark:text-[#9E9E9E]">
                <li>
                  <button type="button" onClick={() => onNavigateModule('backtesting')} className="hover:underline underline-offset-4">
                    Backtest Lab
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => onNavigateModule('risk_sizing')} className="hover:underline underline-offset-4">
                    Risk Sizing
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => onNavigateModule('track_record')} className="hover:underline underline-offset-4">
                    Track Record
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => onNavigateModule('angel_one')} className="hover:underline underline-offset-4">
                    Angel One Live API
                  </button>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-12 pt-6 border-t border-[#E7E8EA] dark:border-white/[0.05] flex flex-wrap items-center justify-between gap-4 text-xs text-[#777B86] dark:text-[#898989]">
            <span>ERIK Stock Intelligence · NSE &amp; BSE Quantitative Research</span>
            <span>Research scores are uncalibrated composite metrics, not investment advice.</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
