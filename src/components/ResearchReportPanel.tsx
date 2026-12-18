import { AlertTriangle, CheckCircle2, ExternalLink, ShieldAlert } from 'lucide-react';
import React from 'react';
import type { HorizonResearchReport } from '../shared/types.ts';

interface Props {
  report: HorizonResearchReport;
  onPublishToTracker?: () => void;
  onSendToRiskSizer?: () => void;
  onOpenPaperTrade?: () => void;
  publishing?: boolean;
  publishedMessage?: string | null;
}

export const ResearchReportPanel: React.FC<Props> = ({
  report,
  onPublishToTracker,
  onSendToRiskSizer,
  onOpenPaperTrade,
  publishing,
  publishedMessage,
}) => {
  const isApproved = report.gateStatus === 'APPROVED';

  return (
    <div className="space-y-6">
      <div
        className={`p-5 rounded-[24px] border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          isApproved
            ? 'bg-emerald-50/50 dark:bg-emerald-950/15 border-emerald-200 dark:border-emerald-500/20'
            : 'bg-red-50/50 dark:bg-red-950/20 border-red-200 dark:border-red-500/25'
        }`}
      >
        <div className="flex items-start gap-3">
          {isApproved ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <ShieldAlert className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
          )}
          <div>
            <div className="text-sm font-medium text-[#17191C] dark:text-[#E7E7E7]">
              {isApproved ? 'Compliance & Data Gate Passed' : `Signal Blocked (${report.gateStatus})`}
            </div>
            <p className="text-xs text-[#777B86] dark:text-[#A0A0A0] mt-0.5">
              {report.gateReasons.join(' ')}
            </p>
          </div>
        </div>
        <div className="text-xs text-[#777B86] dark:text-[#898989] font-mono-tabular whitespace-nowrap shrink-0">
          Model {report.modelVersion} · {new Date(report.dataTimestamp).toLocaleString('en-IN')}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        <div className="steep-surface p-5">
          <div className="text-xs text-[#777B86] dark:text-[#898989]">
            Composite Research Score · {report.scoreBand}
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-display text-4xl font-normal text-[#17191C] dark:text-[#E7E7E7]">
              {report.researchScore}
            </span>
            <span className="text-sm text-[#777B86] dark:text-[#898989] font-mono-tabular">/ 100</span>
          </div>
          <div className="mt-2 text-[11px] text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>Uncalibrated factor score (not win probability)</span>
          </div>
        </div>

        <div className="steep-surface p-5">
          <div className="text-xs text-[#777B86] dark:text-[#898989]">Entry &amp; Holding Horizon</div>
          <div className="mt-2 font-display text-2xl font-normal text-[#17191C] dark:text-[#E7E7E7]">
            ₹{report.entryPrice.toFixed(2)}
          </div>
          <div className="mt-1.5 text-xs text-[#777B86] dark:text-[#A0A0A0]">
            {report.holdingPeriod}
          </div>
        </div>

        <div className="steep-surface p-5">
          <div className="text-xs text-[#777B86] dark:text-[#898989]">
            Target Scenarios (Cons / Base / Stretch)
          </div>
          <div className="mt-2 text-base font-medium font-mono-tabular text-emerald-700 dark:text-emerald-400">
            ₹{report.targetScenarios.conservative.toFixed(1)} · ₹{report.targetScenarios.base.toFixed(1)} · ₹{report.targetScenarios.stretch.toFixed(1)}
          </div>
          <div className="mt-1.5 text-xs text-[#777B86] dark:text-[#A0A0A0] font-mono-tabular">
            Reward-to-Risk: {report.rewardToRisk.toFixed(2)}R
          </div>
        </div>

        <div className="steep-surface p-5">
          <div className="text-xs text-[#777B86] dark:text-[#898989]">Stop-Loss &amp; Invalidation</div>
          <div className="mt-2 font-display text-2xl font-normal text-red-700 dark:text-red-400">
            ₹{report.stopLoss.toFixed(2)}
          </div>
          <div className="mt-1.5 text-xs text-[#777B86] dark:text-[#A0A0A0] font-mono-tabular">
            Thesis invalidation: ₹{report.invalidationLevel.toFixed(2)}
          </div>
        </div>
      </div>

      <div className="steep-panel p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-medium text-[#17191C] dark:text-[#E7E7E7]">
              Entry Condition &amp; Key Structural Levels
            </h3>
            <p className="mt-1 text-sm text-[#777B86] dark:text-[#A0A0A0]">{report.entryCondition}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {onSendToRiskSizer && (
              <button
                type="button"
                onClick={onSendToRiskSizer}
                className="steep-pill-ghost h-9 px-4 text-xs font-medium"
              >
                Calculate Position Size
              </button>
            )}
            {onOpenPaperTrade && isApproved && (
              <button
                type="button"
                onClick={onOpenPaperTrade}
                className="steep-pill-ghost h-9 px-4 text-xs font-medium"
              >
                Log Paper Trade
              </button>
            )}
            {onPublishToTracker && (
              <button
                type="button"
                disabled={publishing}
                onClick={onPublishToTracker}
                className="steep-pill-primary h-9 px-5 text-xs font-medium disabled:opacity-50"
              >
                {publishing ? 'Saving...' : 'Publish to Track Record'}
              </button>
            )}
          </div>
        </div>

        {publishedMessage && (
          <div className="text-xs text-emerald-700 dark:text-emerald-400">{publishedMessage}</div>
        )}

        <div className="pt-3 border-t border-[#E7E8EA] dark:border-white/[0.05] flex flex-wrap gap-6 text-xs font-mono-tabular">
          <div>
            <span className="text-[#777B86] dark:text-[#898989]">Support Zones: </span>
            <span className="text-emerald-700 dark:text-emerald-400 font-medium">
              {report.supportLevels.map((s) => `₹${s.toFixed(2)}`).join(' · ')}
            </span>
          </div>
          <div>
            <span className="text-[#777B86] dark:text-[#898989]">Resistance Zones: </span>
            <span className="text-red-700 dark:text-red-400 font-medium">
              {report.resistanceLevels.map((r) => `₹${r.toFixed(2)}`).join(' · ')}
            </span>
          </div>
        </div>
      </div>

      <div className="steep-panel overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E7E8EA] dark:border-white/[0.05] flex items-center justify-between">
          <h3 className="text-base font-medium text-[#17191C] dark:text-[#E7E7E7]">
            Deterministic Factor Attribution ({report.modelVersion})
          </h3>
          <span className="text-xs text-[#777B86] dark:text-[#898989]">100% Mathematical Computation</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#E7E8EA] dark:border-white/[0.05] text-xs text-[#777B86] dark:text-[#898989]">
                <th className="text-left py-3 px-6 font-medium">Factor</th>
                <th className="text-left py-3 px-4 font-medium">Observed Reading</th>
                <th className="text-right py-3 px-4 font-medium">Weight</th>
                <th className="text-right py-3 px-4 font-medium">Subscore</th>
                <th className="text-right py-3 px-6 font-medium">Stance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7E8EA] dark:divide-white/[0.05]">
              {report.factorBreakdown.map((f) => (
                <tr key={f.factor} className="hover:bg-[#FAFAFB] dark:hover:bg-white/[0.03]">
                  <td className="py-3 px-6 font-medium text-[#17191C] dark:text-[#E7E7E7]">{f.factor}</td>
                  <td className="py-3 px-4 font-mono-tabular text-xs text-[#777B86] dark:text-[#A0A0A0]">
                    {f.rawValue}
                  </td>
                  <td className="py-3 px-4 text-right font-mono-tabular text-[#777B86] dark:text-[#A0A0A0]">
                    {f.weightPct}%
                  </td>
                  <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-[#17191C] dark:text-[#E7E7E7]">
                    {f.subscore}
                  </td>
                  <td
                    className={`py-3 px-6 text-right text-xs font-medium ${
                      f.stance === 'Positive'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : f.stance === 'Negative'
                          ? 'text-red-700 dark:text-red-400'
                          : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {f.stance}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="steep-panel p-6">
          <h3 className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
            Supporting Evidence
          </h3>
          <ul className="mt-3 space-y-2 text-sm text-[#777B86] dark:text-[#A0A0A0] list-disc pl-4">
            {report.supportingEvidence.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
        <div className="steep-panel p-6">
          <h3 className="text-sm font-medium text-red-700 dark:text-red-400">
            Contradictory Evidence &amp; Risk Factors
          </h3>
          <ul className="mt-3 space-y-2 text-sm text-[#777B86] dark:text-[#A0A0A0] list-disc pl-4">
            {report.contradictoryEvidence.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
      </div>

      <div className="steep-surface p-5 text-xs text-[#777B86] dark:text-[#898989] space-y-2">
        <div className="flex flex-wrap items-center gap-4">
          <span className="font-medium text-[#17191C] dark:text-[#E7E7E7]">Data Sources:</span>
          {report.citations.map((c, i) => (
            <a
              key={i}
              href={c.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#17191C] dark:text-[#E7E7E7] hover:underline"
            >
              <span>{c.title}</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          ))}
        </div>
        <p>{report.disclaimer}</p>
      </div>
    </div>
  );
};
