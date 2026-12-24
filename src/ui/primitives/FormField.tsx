import { useId, type ReactNode } from 'react';
import { cn } from './cn';

export interface FormFieldMeta {
  id: string;
  descriptionId: string;
  hasDescription: boolean;
  label?: string;
  helperText?: string;
  error?: string;
  disabled?: boolean;
}

export function useFormField(meta: {
  id?: string;
  label?: string;
  helperText?: string;
  error?: string;
  disabled?: boolean;
}): {
  field: FormFieldMeta;
  ariaProps: { 'aria-invalid'?: true; 'aria-describedby'?: string };
} {
  const generatedId = useId();
  const id = meta.id ?? generatedId;
  const descriptionId = `${id}-desc`;
  const hasDescription = Boolean(meta.error || meta.helperText);
  return {
    field: { ...meta, id, descriptionId, hasDescription },
    ariaProps: {
      'aria-invalid': meta.error ? true : undefined,
      'aria-describedby': hasDescription ? descriptionId : undefined,
    },
  };
}

export function fieldControlClass(error?: string, extra?: string): string {
  return cn(
    'w-full rounded-[var(--radius-sm)] border bg-[var(--surface-elevated)]',
    'text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]',
    'transition-[border-color,background-color] duration-[var(--motion-fast)] ease-[var(--ease-out)]',
    'disabled:opacity-50 disabled:cursor-not-allowed',
    error
      ? 'border-[var(--status-error)]'
      : 'border-[var(--border-default)] hover:border-[var(--border-strong)]',
    extra,
  );
}

export interface FormFieldProps {
  field: FormFieldMeta;
  labelRight?: ReactNode;
  children: ReactNode;
}

export function FormField({ field, labelRight, children }: FormFieldProps) {
  const { id, descriptionId, label, helperText, error, disabled } = field;
  return (
    <div className="flex w-full flex-col gap-1.5">
      {(label || labelRight) && (
        <div className="flex items-center justify-between gap-2 text-xs">
          {label && (
            <label
              htmlFor={id}
              className={cn('font-medium text-[var(--text-secondary)]', disabled && 'opacity-50')}
            >
              {label}
            </label>
          )}
          {labelRight}
        </div>
      )}
      {children}
      {(error || helperText) && (
        <p
          id={descriptionId}
          className={cn(
            'text-xs',
            error ? 'text-[var(--status-error)]' : 'text-[var(--text-muted)]',
          )}
        >
          {error ?? helperText}
        </p>
      )}
    </div>
  );
}
