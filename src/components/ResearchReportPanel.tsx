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
      {/* Compliance & Freshness Gate Banner */}
      <div
        className={`p-4 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          isApproved
            ? 'bg-emerald-50/60 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900'
            : 'bg-red-50/70 dark:bg-red-950/25 border-red-200 dark:border-red-900'
        }`}
      >
        <div className="flex items-start gap-3">
          {isApproved ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <ShieldAlert className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
          )}
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {isApproved ? 'Compliance & Data Gate Passed' : `Signal Blocked (${report.gateStatus})`}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              {report.gateReasons.join(' ')}
            </p>
          </div>
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular whitespace-nowrap shrink-0">
          Model {report.modelVersion} · {new Date(report.dataTimestamp).toLocaleString('en-IN')}
        </div>
      </div>

      {/* Primary Score & Trade Parameter Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Composite Research Score · {report.scoreBand}
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold font-mono-tabular text-slate-900 dark:text-slate-100">
              {report.researchScore}
            </span>
            <span className="text-sm text-slate-500 font-mono-tabular">/ 100</span>
          </div>
          <div className="mt-2 text-[11px] text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>Uncalibrated factor score (not win probability)</span>
          </div>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Entry & Holding Horizon</div>
          <div className="mt-2 text-xl font-semibold font-mono-tabular text-slate-900 dark:text-slate-100">
            ₹{report.entryPrice.toFixed(2)}
          </div>
          <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">
            {report.holdingPeriod}
          </div>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Target Scenarios (Cons / Base / Stretch)</div>
          <div className="mt-2 text-base font-semibold font-mono-tabular text-emerald-700 dark:text-emerald-400">
            ₹{report.targetScenarios.conservative.toFixed(1)} · ₹{report.targetScenarios.base.toFixed(1)} · ₹{report.targetScenarios.stretch.toFixed(1)}
          </div>
          <div className="mt-1 text-xs text-slate-600 dark:text-slate-300 font-mono-tabular">
            Reward-to-Risk: {report.rewardToRisk.toFixed(2)}R
          </div>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Stop-Loss & Invalidation</div>
          <div className="mt-2 text-xl font-semibold font-mono-tabular text-red-700 dark:text-red-400">
            ₹{report.stopLoss.toFixed(2)}
          </div>
          <div className="mt-1 text-xs text-slate-600 dark:text-slate-300 font-mono-tabular">
            Thesis invalidation: ₹{report.invalidationLevel.toFixed(2)}
          </div>
        </div>
      </div>

      {/* Entry Condition & Support/Resistance */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Entry Condition & Key Structural Levels
            </h3>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{report.entryCondition}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onSendToRiskSizer && (
              <button
                type="button"
                onClick={onSendToRiskSizer}
                className="px-3 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Calculate Position Size
              </button>
            )}
            {onOpenPaperTrade && isApproved && (
              <button
                type="button"
                onClick={onOpenPaperTrade}
                className="px-3 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Log Paper Trade
              </button>
            )}
            {onPublishToTracker && (
              <button
                type="button"
                disabled={publishing}
                onClick={onPublishToTracker}
                className="px-3.5 py-2 text-xs font-medium bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white rounded-md disabled:opacity-50 whitespace-nowrap"
              >
                {publishing ? 'Saving...' : 'Publish to Track Record'}
              </button>
            )}
          </div>
        </div>

        {publishedMessage && (
          <div className="text-xs text-emerald-700 dark:text-emerald-400">{publishedMessage}</div>
        )}

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-6 text-xs font-mono-tabular">
          <div>
            <span className="text-slate-500 dark:text-slate-400">Support Zones: </span>
            <span className="text-emerald-700 dark:text-emerald-400 font-medium">
              {report.supportLevels.map((s) => `₹${s.toFixed(2)}`).join(' · ')}
            </span>
          </div>
          <div>
            <span className="text-slate-500 dark:text-slate-400">Resistance Zones: </span>
            <span className="text-red-700 dark:text-red-400 font-medium">
              {report.resistanceLevels.map((r) => `₹${r.toFixed(2)}`).join(' · ')}
            </span>
          </div>
        </div>
      </div>

      {/* Factor Breakdown Table */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Deterministic Factor Attribution ({report.modelVersion})
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400">100% Mathematical Computation</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="text-left py-2.5 px-5 font-medium">Factor</th>
                <th className="text-left py-2.5 px-4 font-medium">Observed Reading</th>
                <th className="text-right py-2.5 px-4 font-medium">Weight</th>
                <th className="text-right py-2.5 px-4 font-medium">Subscore</th>
                <th className="text-right py-2.5 px-5 font-medium">Stance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {report.factorBreakdown.map((f) => (
                <tr key={f.factor} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-2.5 px-5 font-medium text-slate-900 dark:text-slate-100">{f.factor}</td>
                  <td className="py-2.5 px-4 font-mono-tabular text-xs text-slate-600 dark:text-slate-300">
                    {f.rawValue}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono-tabular text-slate-600 dark:text-slate-300">
                    {f.weightPct}%
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                    {f.subscore}
                  </td>
                  <td
                    className={`py-2.5 px-5 text-right text-xs font-medium ${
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

      {/* Supporting vs Contradictory Evidence */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900">
          <h3 className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">
            Supporting Evidence
          </h3>
          <ul className="mt-3 space-y-2 text-sm text-slate-600 dark:text-slate-300 list-disc pl-4">
            {report.supportingEvidence.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 bg-white dark:bg-slate-900">
          <h3 className="text-sm font-semibold text-red-700 dark:text-red-400">
            Contradictory Evidence & Risk Factors
          </h3>
          <ul className="mt-3 space-y-2 text-sm text-slate-600 dark:text-slate-300 list-disc pl-4">
            {report.contradictoryEvidence.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
      </div>

      {/* Citations & Regulatory Disclaimer */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-slate-50 dark:bg-slate-900/60 text-xs text-slate-600 dark:text-slate-400 space-y-2">
        <div className="flex flex-wrap items-center gap-4">
          <span className="font-medium text-slate-700 dark:text-slate-300">Data Sources:</span>
          {report.citations.map((c, i) => (
            <a
              key={i}
              href={c.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline"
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
