import React, { useRef } from 'react';
import type { CaptureMode } from '@/domain/capture';
import { formatShortcutHint } from '@/ui/hooks';
import { cn, Kbd } from '@/ui/primitives';
import { POPUP_CAPTURE_MODES } from './popupData';

export interface CaptureModeTilesProps {
  selectedMode: CaptureMode;
  onSelect: (mode: CaptureMode) => void;
  disabled?: boolean;
  allowsVisibleOnly?: boolean;
}

/** Minimal geometric preview diagram rendered cleanly inside each 2x3 capture tile. */
function ModeDiagram({ mode, active }: { mode: CaptureMode; active: boolean }): React.ReactElement {
  const accent = active ? 'var(--accent-primary)' : 'var(--text-muted)';
  const soft = active ? 'var(--accent-subtle)' : 'var(--surface-hover)';
  const line = 'var(--border-default)';

  return (
    <svg viewBox="0 0 64 34" className="h-7 w-13" aria-hidden="true">
      <rect
        x="2"
        y="2"
        width="60"
        height="30"
        rx="5"
        fill="var(--surface-app)"
        stroke={line}
        strokeWidth="1"
      />
      {mode === 'viewport' && (
        <>
          <rect
            x="7"
            y="7"
            width="50"
            height="20"
            rx="2.5"
            fill={soft}
            stroke={accent}
            strokeWidth="1.2"
          />
          <line
            x1="12"
            y1="13"
            x2="36"
            y2="13"
            stroke={accent}
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <line
            x1="12"
            y1="18"
            x2="28"
            y2="18"
            stroke={line}
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </>
      )}
      {mode === 'full-page' && (
        <>
          <rect
            x="14"
            y="5"
            width="32"
            height="24"
            rx="2"
            fill={soft}
            stroke={accent}
            strokeWidth="1.2"
          />
          <line
            x1="19"
            y1="10"
            x2="41"
            y2="10"
            stroke={accent}
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <line
            x1="19"
            y1="15"
            x2="37"
            y2="15"
            stroke={line}
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <line
            x1="19"
            y1="20"
            x2="39"
            y2="20"
            stroke={line}
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <path
            d="M52 10v14m0 0-3-3m3 3 3-3"
            stroke={accent}
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {mode === 'region' && (
        <>
          <rect
            x="12"
            y="7"
            width="40"
            height="20"
            rx="1.5"
            fill={soft}
            stroke={accent}
            strokeWidth="1.2"
            strokeDasharray="3 2"
          />
          <circle cx="12" cy="7" r="2" fill={accent} />
          <circle cx="52" cy="7" r="2" fill={accent} />
          <circle cx="12" cy="27" r="2" fill={accent} />
          <circle cx="52" cy="27" r="2" fill={accent} />
        </>
      )}
      {mode === 'element' && (
        <>
          <rect x="8" y="7" width="48" height="6" rx="1.5" fill="var(--surface-hover)" />
          <rect
            x="8"
            y="16"
            width="22"
            height="11"
            rx="2"
            fill={soft}
            stroke={accent}
            strokeWidth="1.3"
          />
          <rect x="34" y="16" width="22" height="11" rx="2" fill="var(--surface-hover)" />
        </>
      )}
      {mode === 'container' && (
        <>
          <rect
            x="8"
            y="6"
            width="48"
            height="22"
            rx="2"
            fill={soft}
            stroke={accent}
            strokeWidth="1.2"
          />
          <line x1="13" y1="11" x2="43" y2="11" stroke={line} strokeWidth="1.5" />
          <line x1="13" y1="17" x2="43" y2="17" stroke={line} strokeWidth="1.5" />
          <line x1="13" y1="23" x2="43" y2="23" stroke={line} strokeWidth="1.5" />
          <rect x="50" y="9" width="2.5" height="9" rx="1.25" fill={accent} />
        </>
      )}
      {mode === 'responsive' && (
        <>
          <rect
            x="7"
            y="7"
            width="32"
            height="20"
            rx="2"
            fill={soft}
            stroke={accent}
            strokeWidth="1.2"
          />
          <rect
            x="35"
            y="12"
            width="12"
            height="15"
            rx="2"
            fill="var(--surface-panel)"
            stroke={accent}
            strokeWidth="1.2"
          />
          <rect
            x="49"
            y="14"
            width="8"
            height="13"
            rx="1.8"
            fill="var(--surface-panel)"
            stroke={accent}
            strokeWidth="1.2"
          />
        </>
      )}
    </svg>
  );
}

export function CaptureModeTiles({
  selectedMode,
  onSelect,
  disabled = false,
  allowsVisibleOnly = false,
}: CaptureModeTilesProps): React.ReactElement {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const isTileDisabled = (id: CaptureMode): boolean =>
    disabled && !(allowsVisibleOnly && id === 'viewport');

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number): void => {
    const enabled = POPUP_CAPTURE_MODES.map((m, idx) => (isTileDisabled(m.id) ? -1 : idx)).filter(
      (idx) => idx >= 0,
    );
    if (enabled.length === 0) return;

    let delta = 0;
    if (event.key === 'ArrowRight') delta = 1;
    else if (event.key === 'ArrowLeft') delta = -1;
    else if (event.key === 'ArrowDown') delta = 3;
    else if (event.key === 'ArrowUp') delta = -3;
    else return;

    event.preventDefault();
    let candidate = (index + delta + POPUP_CAPTURE_MODES.length) % POPUP_CAPTURE_MODES.length;
    for (let step = 0; step < POPUP_CAPTURE_MODES.length; step += 1) {
      const mode = POPUP_CAPTURE_MODES[candidate];
      if (mode && !isTileDisabled(mode.id)) {
        onSelect(mode.id);
        buttonRefs.current[candidate]?.focus();
        return;
      }
      candidate =
        (candidate + (delta >= 0 ? 1 : -1) + POPUP_CAPTURE_MODES.length) %
        POPUP_CAPTURE_MODES.length;
    }
  };

  return (
    <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Capture mode">
      {POPUP_CAPTURE_MODES.map((mode, index) => {
        const active = selectedMode === mode.id;
        const tileDisabled = isTileDisabled(mode.id);
        const shortcutDisplay = mode.shortcut ? formatShortcutHint(mode.shortcut) : undefined;
        return (
          <button
            key={mode.id}
            ref={(el) => {
              buttonRefs.current[index] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active || (selectedMode === 'custom-viewport' && index === 0) ? 0 : -1}
            disabled={tileDisabled}
            onClick={() => onSelect(mode.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            title={shortcutDisplay ? `${mode.actionLabel} (${shortcutDisplay})` : mode.actionLabel}
            className={cn(
              'group flex flex-col items-center gap-1.5 rounded-[var(--radius-md)] border px-2 py-2.5 text-center transition-colors',
              'focus-visible:outline-2 focus-visible:outline-[var(--halo)] focus-visible:outline-offset-2',
              active
                ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--text-primary)]'
                : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:border-[var(--border-default)] hover:bg-[var(--surface-elevated)]',
              tileDisabled && 'cursor-not-allowed opacity-45 hover:bg-[var(--surface-panel)]',
            )}
          >
            <ModeDiagram mode={mode.id} active={active} />
            <div className="flex flex-col items-center gap-0.5">
              <span className="text-[11.5px] font-medium leading-tight">{mode.label}</span>
              <span className="text-[9.5px] leading-tight text-[var(--text-muted)]">
                {mode.description}
              </span>
            </div>
            {shortcutDisplay && (
              <Kbd className="px-1 py-0 text-[9px] leading-3 opacity-75">{shortcutDisplay}</Kbd>
            )}
          </button>
        );
      })}
    </div>
  );
}
