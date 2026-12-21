import React from 'react';
import { inr } from '@pump/ui';
import { varianceBadge } from '../../lib/variance.js';
import { TONE_TEXT } from '../../ui/index.js';

export interface HandoverSummary {
  expectedTotal: number;
  declaredTotal: number;
  varianceAmount: number;
}

const Cell: React.FC<{ label: string; value: string; tone?: string; first?: boolean }> = ({
  label,
  value,
  tone = 'text-text-high',
  first,
}) => (
  <div className={first ? 'min-w-0' : 'min-w-0 border-l border-line pl-2.5'}>
    <p className="text-xs font-bold uppercase tracking-[0.08em] text-text-faint">{label}</p>
    <p className={`num mt-0.5 truncate text-[15px] font-medium ${tone}`}>{value}</p>
  </div>
);

/**
 * Expected · Declared · Variance, pinned to the top while the steps scroll
 * beneath it. Shows the live preview as the attendant types, and the server's
 * accepted figures once a save lands.
 */
export const SummaryStrip: React.FC<{
  summary: HandoverSummary;
  accepted: boolean;
  /** Where this handover is, e.g. "Highway Fuels · Shift 2". */
  context?: string;
}> = ({ summary, accepted, context }) => {
  // The app's one variance rule and wording (`varianceBadge`), as on the recap and Shift rows.
  const variance = varianceBadge(summary.varianceAmount);
  return (
    <div
      role="group"
      aria-label="Handover summary"
      // Full-bleed sticky shell flush under the pinned header (`--pinned-header-h`,
      // 0 where there is none, as in the Attendant app): solid canvas above and
      // behind the card, fading to transparent beneath its bottom edge so scrolled
      // steps never peek through the top gap or around the rounded corners.
      className="sticky top-[var(--pinned-header-h,0px)] z-10 -mx-4 -mb-2 bg-gradient-to-b from-background via-background via-[calc(100%-12px)] to-transparent px-4 pb-3 pt-2"
    >
      <div className="rounded-2xl border border-line bg-card px-3 py-2.5 shadow-chip">
        <div className="grid grid-cols-3 gap-2.5">
          <Cell first label="Expected" value={inr(summary.expectedTotal)} />
          <Cell label="Declared" value={inr(summary.declaredTotal)} />
          <Cell label="Variance" value={variance.text} tone={TONE_TEXT[variance.tone]} />
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-2 text-xs font-semibold">
          <span className={`uppercase tracking-wide ${accepted ? 'text-good' : 'text-text-faint'}`}>
            {accepted ? 'Accepted by server' : 'Live preview'}
          </span>
          {context ? <span className="truncate text-text-muted">{context}</span> : null}
        </div>
      </div>
    </div>
  );
};
