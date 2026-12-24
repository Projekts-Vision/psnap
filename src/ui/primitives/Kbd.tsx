import type { HTMLAttributes } from 'react';
import { cn } from './cn';

export interface KbdProps extends HTMLAttributes<HTMLElement> {
  keys?: ReadonlyArray<string>;
}

const KEY_CLASS =
  'inline-flex min-w-[1.25rem] items-center justify-center rounded-[var(--radius-xs)] border border-[var(--border-default)] bg-[var(--surface-elevated)] px-1.5 py-0.5 font-[var(--font-mono)] text-[11px] font-medium leading-none text-[var(--text-secondary)] tabular-nums';

export function Kbd({ keys, children, className, ...props }: KbdProps) {
  if (keys && keys.length > 0) {
    return (
      <span className={cn('inline-flex items-center gap-1', className)} {...props}>
        {keys.map((key, index) => (
          <kbd key={`${key}-${index}`} className={KEY_CLASS}>
            {key}
          </kbd>
        ))}
      </span>
    );
  }

  return (
    <kbd className={cn(KEY_CLASS, className)} {...props}>
      {children}
    </kbd>
  );
}
