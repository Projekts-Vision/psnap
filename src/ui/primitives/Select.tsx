import { forwardRef, type SelectHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';
import { FormField, fieldControlClass, useFormField } from './FormField';
import { cn } from './cn';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'children'> {
  label?: string;
  options: ReadonlyArray<SelectOption>;
  helperText?: string;
  error?: string;
  placeholder?: string;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, options, helperText, error, placeholder, id, className, disabled, ...props },
  ref,
) {
  const { field, ariaProps } = useFormField({ id, label, helperText, error, disabled });

  return (
    <FormField field={field}>
      <div className="relative flex items-center">
        <select
          ref={ref}
          id={field.id}
          disabled={disabled}
          {...ariaProps}
          className={fieldControlClass(
            error,
            cn('h-9 appearance-none pl-3 pr-8 cursor-pointer', className),
          )}
          {...props}
        >
          {placeholder && (
            <option value="" disabled>
              {placeholder}
            </option>
          )}
          {options.map((opt) => (
            <option
              key={opt.value}
              value={opt.value}
              disabled={opt.disabled}
              className="bg-[var(--surface-panel)] text-[var(--text-primary)]"
            >
              {opt.label}
            </option>
          ))}
        </select>
        <ChevronDown
          aria-hidden="true"
          strokeWidth={1.75}
          className="pointer-events-none absolute right-2.5 h-4 w-4 text-[var(--text-muted)]"
        />
      </div>
    </FormField>
  );
});
