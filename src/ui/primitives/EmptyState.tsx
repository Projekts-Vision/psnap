import type { ReactNode } from 'react';
import { cn } from './cn';

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-[var(--radius-lg)]',
        'border border-dashed border-[var(--border-default)] bg-[var(--surface-panel)]/60',
        'px-6 py-10 text-center',
        className,
      )}
    >
      {icon && (
        <div
          aria-hidden="true"
          className="mb-3 flex h-10 w-10 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]"
        >
          {icon}
        </div>
      )}
      <h3 className="text-sm font-semibold text-[var(--text-primary)] text-balance">{title}</h3>
      {description && (
        <p className="mt-1.5 max-w-[42ch] text-xs leading-relaxed text-[var(--text-muted)]">
          {description}
        </p>
      )}
      {action && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{action}</div>
      )}
    </div>
  );
}
