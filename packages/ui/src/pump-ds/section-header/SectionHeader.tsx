import React from 'react';
import { cn } from '../lib/cn.js';
import { ControlBar, type ControlBarSlots } from '../control-bar/ControlBar.js';

export interface SectionHeaderProps {
  /** Section title, rendered 12px semibold uppercase muted (FORECOURT, FUELS, MONEY). */
  title: string;
  /** Inline element immediately beside the title (e.g. an `InfoTip`). */
  titleAddon?: React.ReactNode;
  /** 12px muted context line next to the title ("Shift 2 · 6 DUs"). */
  subtitle?: React.ReactNode;
  /** Right-aligned inline slot (e.g. section total + `+ Add` action). */
  trailing?: React.ReactNode;
  /** Right-aligned link ("Workspace ›"). Omit when the role has no destination. */
  action?: { label: string; onClick: () => void };
  /**
   * The controls of the table this header heads (layout B, #567): rendered as
   * a `ControlBar` at the right, in its fixed order.
   */
  controls?: ControlBarSlots;
}

/**
 * The one in-page section heading (#523), promoted from the Dashboard's column
 * header: a 12px uppercase muted title, an optional context line and an
 * optional link on the right. On the Dashboard it heads each board column and
 * the cards below carry no header of their own (DashboardCard `card`/`plain`).
 *
 * With `controls` it is the header of a filtered table: the bar sits directly
 * above what it controls, and wraps under the title on narrow screens.
 */
export const SectionHeader: React.FC<SectionHeaderProps> = ({
  title,
  titleAddon,
  subtitle,
  trailing,
  action,
  controls,
}) => {
  const hasAddon = titleAddon != null && titleAddon !== false;
  const hasTrailing = trailing != null && trailing !== false;
  return (
    <header
      className={
        controls
          ? 'flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1.5 px-0.5'
          : hasAddon || hasTrailing
            ? 'flex min-h-7 items-center gap-2 px-0.5'
            : 'flex items-baseline gap-2 px-0.5'
      }
      data-testid={`section-header-${title.toLowerCase().replace(/\s+/g, '-')}`}
    >
      <h2 className="text-[12px] font-semibold uppercase tracking-wide text-ink-muted">{title}</h2>
      {hasAddon && titleAddon}
      {subtitle != null && subtitle !== '' && (
        <span className="min-w-0 truncate text-[12px] text-ink-muted">{subtitle}</span>
      )}
      {controls && <ControlBar {...controls} className="ml-auto justify-end" />}
      {hasTrailing && (
        <div className={cn(!controls && 'ml-auto', 'flex shrink-0 items-center gap-2')}>
          {trailing}
        </div>
      )}
      {action && (
        <button
          type="button"
          className={cn(
            !controls && !hasTrailing && 'ml-auto',
            'shrink-0 text-[12px] font-medium text-brand hover:underline',
          )}
          onClick={action.onClick}
        >
          {action.label} ›
        </button>
      )}
    </header>
  );
};
