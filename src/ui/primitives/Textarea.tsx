import { forwardRef, type TextareaHTMLAttributes } from 'react';
import { FormField, fieldControlClass, useFormField } from './FormField';
import { cn } from './cn';

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  helperText?: string;
  error?: string;
  showCount?: boolean;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  {
    label,
    helperText,
    error,
    showCount = false,
    id,
    maxLength,
    value,
    className,
    disabled,
    rows = 3,
    ...props
  },
  ref,
) {
  const { field, ariaProps } = useFormField({ id, label, helperText, error, disabled });
  const currentLength = typeof value === 'string' ? value.length : 0;
  const counter =
    showCount && maxLength !== undefined ? (
      <span className="tabular-nums text-[var(--text-muted)]">
        {currentLength}/{maxLength}
      </span>
    ) : undefined;

  return (
    <FormField field={field} labelRight={counter}>
      <textarea
        ref={ref}
        id={field.id}
        rows={rows}
        maxLength={maxLength}
        value={value}
        disabled={disabled}
        {...ariaProps}
        className={fieldControlClass(error, cn('resize-y px-3 py-2 leading-relaxed', className))}
        {...props}
      />
    </FormField>
  );
});
