import { forwardRef, useId, type ButtonHTMLAttributes } from 'react';
import { cn } from './cn';

export interface SwitchProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'onChange' | 'role'
> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label?: string;
  description?: string;
}

export const Switch = forwardRef<HTMLButtonElement, SwitchProps>(function Switch(
  { checked, onCheckedChange, label, description, id: providedId, disabled, className, ...props },
  ref,
) {
  const generatedId = useId();
  const id = providedId ?? generatedId;
  const descriptionId = `${id}-desc`;

  return (
    <div className={cn('flex items-start justify-between gap-3', className)}>
      {(label || description) && (
        <div className="min-w-0 flex-1">
          {label && (
            <label
              htmlFor={id}
              className={cn(
                'block text-sm font-medium text-[var(--text-primary)] cursor-pointer select-none',
                disabled && 'opacity-50 cursor-not-allowed',
              )}
            >
              {label}
            </label>
          )}
          {description && (
            <p id={descriptionId} className="mt-0.5 text-xs text-[var(--text-muted)]">
              {description}
            </p>
          )}
        </div>
      )}
      <button
        ref={ref}
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={description ? descriptionId : undefined}
        disabled={disabled}
        onClick={() => onCheckedChange(!checked)}
        className={cn(
          'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border p-0.5 cursor-pointer',
          'transition-[background-color,border-color] duration-[var(--motion-fast)] ease-[var(--ease-out)]',
          'disabled:opacity-45 disabled:cursor-not-allowed',
          checked
            ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]'
            : 'border-[var(--border-strong)] bg-[var(--surface-elevated)]',
        )}
        {...props}
      >
        <span
          aria-hidden="true"
          className={cn(
            'block h-3.5 w-3.5 rounded-full shadow-[var(--shadow-sm)]',
            'transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)]',
            checked
              ? 'translate-x-4 bg-[var(--accent-contrast)]'
              : 'translate-x-0 bg-[var(--text-secondary)]',
          )}
        />
      </button>
    </div>
  );
});
