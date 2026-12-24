import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

export type BadgeVariant = 'neutral' | 'accent' | 'success' | 'warning' | 'error';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  icon?: ReactNode;
  dot?: boolean;
}

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  neutral:
    'bg-[var(--surface-elevated)] text-[var(--text-secondary)] border-[var(--border-default)]',
  accent: 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] border-[var(--accent-border)]',
  success:
    'bg-[var(--status-success-subtle)] text-[var(--status-success)] border-[var(--status-success)]/30',
  warning:
    'bg-[var(--status-warning-subtle)] text-[var(--status-warning)] border-[var(--status-warning)]/30',
  error:
    'bg-[var(--status-error-subtle)] text-[var(--status-error)] border-[var(--status-error)]/30',
};

const DOT_CLASSES: Record<BadgeVariant, string> = {
  neutral: 'bg-[var(--text-muted)]',
  accent: 'bg-[var(--accent-primary)]',
  success: 'bg-[var(--status-success)]',
  warning: 'bg-[var(--status-warning)]',
  error: 'bg-[var(--status-error)]',
};

export function Badge({
  variant = 'neutral',
  icon,
  dot = false,
  className,
  children,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-[var(--radius-full)] border px-2 py-0.5 text-xs font-medium leading-4 whitespace-nowrap',
        VARIANT_CLASSES[variant],
        className,
      )}
      {...props}
    >
      {dot && (
        <span
          aria-hidden="true"
          className={cn('h-1.5 w-1.5 shrink-0 rounded-full', DOT_CLASSES[variant])}
        />
      )}
      {icon && (
        <span aria-hidden="true" className="inline-flex shrink-0 items-center">
          {icon}
        </span>
      )}
      {children}
    </span>
  );
}
