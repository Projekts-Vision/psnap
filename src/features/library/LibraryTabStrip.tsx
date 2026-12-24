import { useRef, type KeyboardEvent } from 'react';
import { cn } from '@/ui/primitives';

export interface LibraryTabOption<T extends string> {
  value: T;
  label: string;
  count?: number;
}

export interface LibraryTabStripProps<T extends string> {
  idPrefix: string;
  items: ReadonlyArray<LibraryTabOption<T>>;
  value: T;
  onValueChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
}

export function LibraryTabStrip<T extends string>({
  idPrefix,
  items,
  value,
  onValueChange,
  ariaLabel,
  className,
}: LibraryTabStripProps<T>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (items.length === 0) return;
    const current = items.findIndex((item) => item.value === value);
    let nextIdx: number | undefined;
    if (event.key === 'ArrowRight') nextIdx = (current + 1) % items.length;
    else if (event.key === 'ArrowLeft') nextIdx = (current - 1 + items.length) % items.length;
    else if (event.key === 'Home') nextIdx = 0;
    else if (event.key === 'End') nextIdx = items.length - 1;
    if (nextIdx === undefined) return;
    const nextItem = items[nextIdx];
    if (!nextItem) return;
    event.preventDefault();
    onValueChange(nextItem.value);
    refs.current[nextIdx]?.focus();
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
      {items.map((item, idx) => {
        const selected = item.value === value;
        return (
          <button
            key={item.value}
            ref={(el) => {
              refs.current[idx] = el;
            }}
            id={`${idPrefix}-tab-${item.value}`}
            role="tab"
            type="button"
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel-${item.value}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onValueChange(item.value)}
            className={cn(
              'inline-flex h-7 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium whitespace-nowrap cursor-pointer',
              'transition-[background-color,color] duration-[var(--motion-fast)] ease-[var(--ease-out)]',
              selected
                ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]'
                : 'bg-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]',
            )}
          >
            <span>{item.label}</span>
            {typeof item.count === 'number' && (
              <span
                className={cn(
                  'rounded-[var(--radius-full)] px-1.5 py-0 text-[10px] leading-4 tabular-nums',
                  selected
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)]'
                    : 'bg-[var(--surface-app)] text-[var(--text-muted)]',
                )}
              >
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
