import { useId, useRef, type ReactNode } from 'react';
import { cn } from './cn';

export interface TabItem<T extends string = string> {
  value: T;
  label: string;
  icon?: ReactNode;
  badge?: ReactNode;
  disabled?: boolean;
}

export interface TabsProps<T extends string = string> {
  items: ReadonlyArray<TabItem<T>>;
  value: T;
  onValueChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
  size?: 'sm' | 'md';
}

export function Tabs<T extends string = string>({
  items,
  value,
  onValueChange,
  ariaLabel,
  className,
  size = 'md',
}: TabsProps<T>) {
  const baseId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const enabledIndices = items
      .map((item, idx) => (item.disabled ? -1 : idx))
      .filter((idx) => idx >= 0);
    if (enabledIndices.length === 0) return;

    const currentIdx = items.findIndex((item) => item.value === value);
    const pos = enabledIndices.indexOf(currentIdx);
    let nextIdx: number | undefined;

    if (event.key === 'ArrowRight') {
      nextIdx = enabledIndices[(pos + 1) % enabledIndices.length];
    } else if (event.key === 'ArrowLeft') {
      nextIdx = enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length];
    } else if (event.key === 'Home') {
      nextIdx = enabledIndices[0];
    } else if (event.key === 'End') {
      nextIdx = enabledIndices[enabledIndices.length - 1];
    }

    if (nextIdx !== undefined) {
      const nextItem = items[nextIdx];
      if (!nextItem) return;
      event.preventDefault();
      onValueChange(nextItem.value);
      tabRefs.current[nextIdx]?.focus();
    }
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
      className={cn(
        'inline-flex items-center gap-0.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-0.5',
        className,
      )}
    >
      {items.map((item, index) => {
        const selected = item.value === value;
        return (
          <button
            key={item.value}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            id={`${baseId}-tab-${item.value}`}
            role="tab"
            type="button"
            aria-selected={selected}
            aria-controls={`${baseId}-panel-${item.value}`}
            tabIndex={selected ? 0 : -1}
            disabled={item.disabled}
            onClick={() => onValueChange(item.value)}
            className={cn(
              'inline-flex items-center justify-center gap-1.5 rounded-[var(--radius-sm)] font-medium whitespace-nowrap cursor-pointer',
              'transition-[background-color,color,border-color] duration-[var(--motion-fast)] ease-[var(--ease-out)]',
              'disabled:opacity-45 disabled:cursor-not-allowed',
              size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-sm',
              selected
                ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]'
                : 'bg-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]',
            )}
          >
            {item.icon && (
              <span aria-hidden="true" className="inline-flex shrink-0 items-center">
                {item.icon}
              </span>
            )}
            <span>{item.label}</span>
            {item.badge}
          </button>
        );
      })}
    </div>
  );
}

export interface TabPanelProps {
  active: boolean;
  children: ReactNode;
  className?: string;
  id?: string;
  labelledBy?: string;
}

export function TabPanel({ active, children, className, id, labelledBy }: TabPanelProps) {
  if (!active) return null;
  return (
    <div id={id} role="tabpanel" aria-labelledby={labelledBy} tabIndex={0} className={className}>
      {children}
    </div>
  );
}
