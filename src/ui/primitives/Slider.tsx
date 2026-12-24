import { forwardRef, useId, type InputHTMLAttributes } from 'react';
import { cn } from './cn';

export interface SliderProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'onChange'
> {
  label: string;
  value: number;
  onValueChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  formatValue?: (value: number) => string;
  hideValue?: boolean;
}

export const Slider = forwardRef<HTMLInputElement, SliderProps>(function Slider(
  {
    label,
    value,
    onValueChange,
    min = 0,
    max = 100,
    step = 1,
    unit = '',
    formatValue,
    hideValue = false,
    id: providedId,
    className,
    disabled,
    ...props
  },
  ref,
) {
  const generatedId = useId();
  const id = providedId ?? generatedId;
  const display = formatValue ? formatValue(value) : `${value}${unit}`;
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;

  return (
    <div className={cn('flex w-full flex-col gap-1.5', className)}>
      <div className="flex items-center justify-between gap-2 text-xs">
        <label
          htmlFor={id}
          className={cn('font-medium text-[var(--text-secondary)]', disabled && 'opacity-50')}
        >
          {label}
        </label>
        {!hideValue && (
          <span className="tabular-nums font-medium text-[var(--text-primary)]">{display}</span>
        )}
      </div>
      <input
        ref={ref}
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => onValueChange(Number(event.target.value))}
        className="psnap-slider"
        style={{
          background: `linear-gradient(to right, var(--accent-primary) 0%, var(--accent-primary) ${pct}%, var(--border-default) ${pct}%, var(--border-default) 100%)`,
        }}
        {...props}
      />
    </div>
  );
});
