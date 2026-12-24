import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CORE_COMMANDS,
  CommandRegistry,
  type CommandAction,
  type CommandContextState,
  type RankedCommand,
} from '@/application/commands/registry';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Columns2,
  Crop,
  FolderOpen,
  Keyboard,
  Layers,
  Monitor,
  Palette,
  Ruler,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  Smartphone,
  Workflow,
  X,
} from '@/ui/icons';
import { Badge, Kbd, cn } from '@/ui/primitives';
import { findShortcutConflicts } from '@/ui/hooks';

export interface CommandCenterProps {
  open: boolean;
  onClose: () => void;
  context: CommandContextState;
  commands?: readonly CommandAction[];
  recentIds?: string[];
  onExecute: (command: CommandAction) => void;
  placeholder?: string;
}

const CATEGORY_LABELS: Record<CommandAction['category'], string> = {
  capture: 'Capture',
  tools: 'Tools',
  navigation: 'Navigation',
  recipes: 'Recipes',
  settings: 'Settings',
};

function CommandIcon({ name }: { name: string }): React.ReactElement {
  const cls = 'h-4 w-4 shrink-0';
  switch (name) {
    case 'Monitor':
      return <Monitor className={cls} aria-hidden="true" />;
    case 'ScrollText':
      return <ScrollText className={cls} aria-hidden="true" />;
    case 'Crop':
      return <Crop className={cls} aria-hidden="true" />;
    case 'BoxSelect':
      return <Layers className={cls} aria-hidden="true" />;
    case 'PanelTop':
      return <Columns2 className={cls} aria-hidden="true" />;
    case 'Smartphone':
      return <Smartphone className={cls} aria-hidden="true" />;
    case 'ShieldCheck':
      return <ShieldCheck className={cls} aria-hidden="true" />;
    case 'Ruler':
      return <Ruler className={cls} aria-hidden="true" />;
    case 'Sparkles':
      return <Palette className={cls} aria-hidden="true" />;
    case 'Layers':
      return <Layers className={cls} aria-hidden="true" />;
    case 'FolderOpen':
      return <FolderOpen className={cls} aria-hidden="true" />;
    case 'Workflow':
      return <Workflow className={cls} aria-hidden="true" />;
    case 'Settings':
      return <Settings className={cls} aria-hidden="true" />;
    case 'Keyboard':
      return <Keyboard className={cls} aria-hidden="true" />;
    default:
      return <ArrowRight className={cls} aria-hidden="true" />;
  }
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'input:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
}

/**
 * Shared Cmd/Ctrl+K fuzzy-search command palette powered by CommandRegistry.
 * Supports keyboard navigation, Enter/Escape handling, focus trapping,
 * recent indicators, contextual disabled states, and shortcut conflict badges.
 */
export function CommandCenter({
  open,
  onClose,
  context,
  commands = CORE_COMMANDS,
  recentIds = [],
  onExecute,
  placeholder = 'Search captures, tools, presets, or settings…',
}: CommandCenterProps): React.ReactElement | null {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const registry = useMemo(() => {
    const reg = new CommandRegistry(commands);
    reg.setRecentIds(recentIds);
    return reg;
  }, [commands, recentIds]);

  const ranked = useMemo<RankedCommand[]>(
    () => registry.search(query, context),
    [registry, query, context],
  );

  const conflictIds = useMemo(
    () =>
      findShortcutConflicts(commands.map((cmd) => ({ id: cmd.id, shortcut: cmd.shortcutHint }))),
    [commands],
  );

  useEffect(() => {
    if (!open) return undefined;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuery('');
    setActiveIndex(0);
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      window.cancelAnimationFrame(frame);
      previousFocusRef.current?.focus();
    };
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(
      `[data-command-index="${activeIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  if (!open) return null;

  const runItem = (item: RankedCommand | undefined): void => {
    if (!item || item.disabled) return;
    onExecute(item.command);
    onClose();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => (ranked.length === 0 ? 0 : (prev + 1) % ranked.length));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) =>
        ranked.length === 0 ? 0 : (prev - 1 + ranked.length) % ranked.length,
      );
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      runItem(ranked[activeIndex]);
      return;
    }
    if (event.key === 'Tab' && dialogRef.current) {
      const focusables = getFocusableElements(dialogRef.current);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!event.shiftKey && document.activeElement === last && first) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first && last) {
        event.preventDefault();
        last.focus();
      }
    }
  };

  const activeOptionId = ranked[activeIndex]
    ? `psnap-cmd-${ranked[activeIndex].command.id}`
    : undefined;

  return (
    <div
      className="fixed inset-0 z-[var(--z-dialog)] flex items-start justify-center bg-[var(--surface-overlay)] px-4 pt-[min(14vh,96px)] backdrop-blur-[2px]"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Command Center"
        onKeyDown={handleKeyDown}
        className="w-full max-w-[560px] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-panel)] shadow-[var(--shadow-lg)]"
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={placeholder}
            aria-label="Search commands"
            role="combobox"
            aria-expanded="true"
            aria-controls="psnap-command-list"
            aria-activedescendant={activeOptionId}
            autoComplete="off"
            spellCheck={false}
            className="w-full bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Command Center"
            className="rounded-[var(--radius-xs)] p-1 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <ul
          ref={listRef}
          id="psnap-command-list"
          role="listbox"
          aria-label="Available commands"
          className="max-h-[340px] overflow-y-auto p-1.5"
        >
          {ranked.length === 0 ? (
            <li className="px-3 py-8 text-center text-xs text-[var(--text-muted)]">
              No matching commands for &ldquo;{query}&rdquo;.
            </li>
          ) : (
            ranked.map((item, index) => {
              const selected = index === activeIndex;
              const hasConflict = conflictIds.has(item.command.id);
              return (
                <li
                  key={item.command.id}
                  id={`psnap-cmd-${item.command.id}`}
                  data-command-index={index}
                  role="option"
                  aria-selected={selected}
                  aria-disabled={item.disabled || undefined}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => runItem(item)}
                  className={cn(
                    'flex cursor-pointer items-center gap-3 rounded-[var(--radius-sm)] px-3 py-2.5 text-left transition-colors',
                    selected
                      ? 'bg-[var(--accent-subtle)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]',
                    item.disabled && 'cursor-not-allowed opacity-50',
                  )}
                >
                  <span
                    className={cn(
                      'flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border',
                      selected
                        ? 'border-[var(--accent-border)] bg-[var(--surface-elevated)] text-[var(--accent-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-muted)]',
                    )}
                  >
                    <CommandIcon name={item.command.iconName} />
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                        {item.command.label}
                      </span>
                      {item.isRecent && !query && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)]">
                          <Clock className="h-2.5 w-2.5" aria-hidden="true" />
                          Recent
                        </span>
                      )}
                      {hasConflict && (
                        <Badge variant="warning" className="gap-1 py-0 text-[10px]">
                          <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                          Conflict
                        </Badge>
                      )}
                    </div>
                    <p className="truncate text-[11px] text-[var(--text-muted)]">
                      {item.disabled && item.disabledReason
                        ? item.disabledReason
                        : item.command.description}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="hidden text-[10px] text-[var(--text-muted)] sm:inline">
                      {CATEGORY_LABELS[item.command.category]}
                    </span>
                    {item.command.shortcutHint && <Kbd>{item.command.shortcutHint}</Kbd>}
                  </div>
                </li>
              );
            })
          )}
        </ul>

        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--surface-app)] px-4 py-2 text-[11px] text-[var(--text-muted)]">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <Kbd>↑↓</Kbd> Navigate
            </span>
            <span className="inline-flex items-center gap-1">
              <Kbd>↵</Kbd> Run
            </span>
            <span className="inline-flex items-center gap-1">
              <Kbd>Esc</Kbd> Close
            </span>
          </div>
          <span className="tabular-nums">
            {ranked.length} action{ranked.length === 1 ? '' : 's'}
          </span>
        </div>
      </div>
    </div>
  );
}
