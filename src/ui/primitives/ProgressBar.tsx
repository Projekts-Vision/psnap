import { cn } from './cn';

export type ProgressTone = 'accent' | 'success' | 'warning' | 'error';

export interface ProgressBarProps {
  label: string;
  /** 0..max for determinate mode; omit for indeterminate mode. */
  value?: number;
  max?: number;
  tone?: ProgressTone;
  showPercent?: boolean;
  hideLabel?: boolean;
  className?: string;
}

const TONE_CLASSES: Record<ProgressTone, string> = {
  accent: 'bg-[var(--accent-primary)]',
  success: 'bg-[var(--status-success)]',
  warning: 'bg-[var(--status-warning)]',
  error: 'bg-[var(--status-error)]',
};

export function ProgressBar({
  label,
  value,
  max = 100,
  tone = 'accent',
  showPercent = false,
  hideLabel = false,
  className,
}: ProgressBarProps) {
  const isDeterminate = typeof value === 'number' && max > 0;
  const clamped = isDeterminate ? Math.max(0, Math.min(max, value)) : 0;
  const pct = isDeterminate ? Math.round((clamped / max) * 100) : 0;

  return (
    <div className={cn('flex w-full flex-col gap-1.5', className)}>
      {(!hideLabel || (showPercent && isDeterminate)) && (
        <div className="flex items-center justify-between gap-2 text-xs">
          {!hideLabel && (
            <span className="truncate font-medium text-[var(--text-secondary)]">{label}</span>
          )}
          {showPercent && isDeterminate && (
            <span className="tabular-nums font-medium text-[var(--text-primary)]">{pct}%</span>
          )}
        </div>
      )}
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={isDeterminate ? clamped : undefined}
        className="relative h-1.5 w-full overflow-hidden rounded-[var(--radius-full)] bg-[var(--surface-elevated)]"
      >
        {isDeterminate ? (
          <div
            className={cn(
              'h-full rounded-[var(--radius-full)] transition-[width] duration-[var(--motion-normal)] ease-[var(--ease-out)]',
              TONE_CLASSES[tone],
            )}
            style={{ width: `${pct}%` }}
          />
        ) : (
          <div
            className={cn(
              'psnap-progress-indeterminate h-full w-2/5 rounded-[var(--radius-full)]',
              TONE_CLASSES[tone],
            )}
          />
        )}
      </div>
    </div>
  );
}
