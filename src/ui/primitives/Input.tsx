import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { FormField, fieldControlClass, useFormField } from './FormField';
import { cn } from './cn';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  helperText?: string;
  error?: string;
  leftSlot?: ReactNode;
  rightSlot?: ReactNode;
  tabularNums?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    label,
    helperText,
    error,
    leftSlot,
    rightSlot,
    tabularNums = false,
    id,
    className,
    disabled,
    ...props
  },
  ref,
) {
  const { field, ariaProps } = useFormField({ id, label, helperText, error, disabled });

  return (
    <FormField field={field}>
      <div className="relative flex items-center">
        {leftSlot && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 inline-flex items-center text-[var(--text-muted)]"
          >
            {leftSlot}
          </span>
        )}
        <input
          ref={ref}
          id={field.id}
          disabled={disabled}
          {...ariaProps}
          className={fieldControlClass(
            error,
            cn(
              'h-9',
              leftSlot ? 'pl-8' : 'pl-3',
              rightSlot ? 'pr-8' : 'pr-3',
              tabularNums && 'tabular-nums',
              className,
            ),
          )}
          {...props}
        />
        {rightSlot && (
          <span className="absolute right-2.5 inline-flex items-center text-[var(--text-muted)]">
            {rightSlot}
          </span>
        )}
      </div>
    </FormField>
  );
});
