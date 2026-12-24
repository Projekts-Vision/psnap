import React, { useState } from 'react';
import {
  Check,
  Code2,
  Columns2,
  Command,
  Copy,
  Download,
  ListOrdered,
  MonitorSmartphone,
  Palette,
  PSnapMark,
  Redo2,
  ShieldCheck,
  Undo2,
} from '@/ui/icons';
import { Button, IconButton, Tooltip, cn } from '@/ui/primitives';
import type { AutosaveState, StudioDrawerId } from './studioTypes';

export interface StudioTopBarProps {
  projectName: string;
  onProjectNameChange: (name: string) => void;
  autosaveState: AutosaveState;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onOpenCommandCenter: () => void;
  activeDrawer: StudioDrawerId;
  onToggleDrawer: (drawer: Exclude<StudioDrawerId, null>) => void;
  onCopyPng: () => void;
  copyingPng?: boolean;
  onOpenExport: () => void;
}

const AUTOSAVE_LABEL: Record<AutosaveState, string> = {
  saved: 'Saved locally',
  saving: 'Saving…',
  unsaved: 'Unsaved',
  error: 'Save error',
};

const DRAWER_BUTTONS: ReadonlyArray<{
  id: Exclude<StudioDrawerId, null>;
  label: string;
  fullLabel: string;
  icon: React.ReactElement;
}> = [
  {
    id: 'privacy',
    label: 'Privacy',
    fullLabel: 'Privacy Shield',
    icon: <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
  },
  {
    id: 'devlens',
    label: 'Dev Lens',
    fullLabel: 'Developer Lens',
    icon: <Code2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
  },
  {
    id: 'compare',
    label: 'Compare',
    fullLabel: 'Before & After',
    icon: <Columns2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
  },
  {
    id: 'showcase',
    label: 'Showcase',
    fullLabel: 'Responsive Showcase',
    icon: <MonitorSmartphone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
  },
  {
    id: 'steps',
    label: 'Steps',
    fullLabel: 'Step Builder',
    icon: <ListOrdered className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
  },
  {
    id: 'brand-kits',
    label: 'Brand Kits',
    fullLabel: 'Brand Kits',
    icon: <Palette className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
  },
];

export function StudioTopBar({
  projectName,
  onProjectNameChange,
  autosaveState,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onOpenCommandCenter,
  activeDrawer,
  onToggleDrawer,
  onCopyPng,
  copyingPng = false,
  onOpenExport,
}: StudioTopBarProps): React.ReactElement {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(projectName);

  const commitName = (): void => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed && trimmed !== projectName) {
      onProjectNameChange(trimmed);
    } else {
      setDraft(projectName);
    }
  };

  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3">
      {/* Left: Brand + inline editable project name + autosave */}
      <div className="flex min-w-0 items-center gap-2">
        <a
          href="library.html"
          title="Back to Library"
          className="shrink-0 rounded-[var(--radius-sm)] p-0.5 hover:bg-[var(--surface-hover)]"
        >
          <PSnapMark size={22} variant="badge" />
        </a>
        <div className="min-w-0">
          {editing ? (
            <input
              type="text"
              value={draft}
              autoFocus
              aria-label="Project name"
              onChange={(event) => setDraft(event.target.value)}
              onBlur={commitName}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commitName();
                if (event.key === 'Escape') {
                  setDraft(projectName);
                  setEditing(false);
                }
              }}
              className="h-6 w-44 rounded-[var(--radius-xs)] border border-[var(--accent-border)] bg-[var(--surface-app)] px-1.5 text-xs font-medium text-[var(--text-primary)] focus:outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setDraft(projectName);
                setEditing(true);
              }}
              title="Rename project"
              className="block max-w-[164px] truncate rounded-[var(--radius-xs)] px-1 text-left text-[12.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              {projectName}
            </button>
          )}
          <div className="flex items-center gap-1 px-1 text-[10px] text-[var(--text-muted)]">
            {autosaveState === 'saved' && (
              <Check className="h-2.5 w-2.5 text-[var(--status-success)]" aria-hidden="true" />
            )}
            <span
              className={cn(
                autosaveState === 'error' && 'text-[var(--status-error)]',
                autosaveState === 'unsaved' && 'text-[var(--status-warning)]',
              )}
            >
              {AUTOSAVE_LABEL[autosaveState]}
            </span>
          </div>
        </div>
      </div>

      {/* Center: Undo/Redo + Command + clear icon+label Feature Drawer buttons */}
      <div className="flex items-center gap-1 overflow-x-auto">
        <IconButton
          icon={<Undo2 className="h-3.5 w-3.5" />}
          label="Undo (Ctrl+Z)"
          size="sm"
          disabled={!canUndo}
          onClick={onUndo}
        />
        <IconButton
          icon={<Redo2 className="h-3.5 w-3.5" />}
          label="Redo (Ctrl+Shift+Z)"
          size="sm"
          disabled={!canRedo}
          onClick={onRedo}
        />
        <IconButton
          icon={<Command className="h-3.5 w-3.5" />}
          label="Command Center (Ctrl+K)"
          size="sm"
          onClick={onOpenCommandCenter}
        />
        <span className="mx-1 h-4 w-px shrink-0 bg-[var(--border-subtle)]" aria-hidden="true" />
        {DRAWER_BUTTONS.map((btn) => {
          const active = activeDrawer === btn.id;
          return (
            <Tooltip key={btn.id} content={btn.fullLabel} placement="bottom">
              <button
                type="button"
                aria-label={btn.fullLabel}
                aria-pressed={active}
                onClick={() => onToggleDrawer(btn.id)}
                className={cn(
                  'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[var(--radius-sm)] px-2 text-[11px] font-medium whitespace-nowrap transition-colors',
                  active
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] ring-1 ring-[var(--accent-border)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]',
                )}
              >
                {btn.icon}
                <span className="hidden xl:inline">{btn.label}</span>
              </button>
            </Tooltip>
          );
        })}
      </div>

      {/* Right: Prominent Copy PNG + Export actions */}
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          disabled={copyingPng}
          onClick={onCopyPng}
          className="gap-1.5"
        >
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          {copyingPng ? 'Copying…' : 'Copy PNG'}
        </Button>
        <Button variant="primary" size="sm" onClick={onOpenExport} className="gap-1.5">
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Export
        </Button>
      </div>
    </header>
  );
}
