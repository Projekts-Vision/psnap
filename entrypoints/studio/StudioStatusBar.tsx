import React from 'react';
import { Maximize2, Minimize2, Minus, Plus } from '@/ui/icons';
import { Badge, IconButton } from '@/ui/primitives';
import type { ExportFormatOption } from './studioTypes';

export interface StudioStatusBarProps {
  zoom: number;
  canvasWidth: number;
  canvasHeight: number;
  outputFormat: ExportFormatOption;
  distractionFree: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomFit: () => void;
  onZoomReset: () => void;
  onToggleDistractionFree: () => void;
  onOpenExport: () => void;
}

export function StudioStatusBar({
  zoom,
  canvasWidth,
  canvasHeight,
  outputFormat,
  distractionFree,
  onZoomIn,
  onZoomOut,
  onZoomFit,
  onZoomReset,
  onToggleDistractionFree,
  onOpenExport,
}: StudioStatusBarProps): React.ReactElement {
  return (
    <footer className="flex h-8 shrink-0 items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 text-[11px] text-[var(--text-muted)]">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onZoomFit}
          className="rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          title="Fit canvas to view (Shift+1)"
        >
          Fit
        </button>
        <IconButton
          icon={<Minus className="h-3 w-3" />}
          label="Zoom out"
          size="sm"
          onClick={onZoomOut}
          className="h-6 w-6"
        />
        <button
          type="button"
          onClick={onZoomReset}
          className="w-12 rounded-[var(--radius-xs)] py-0.5 text-center tabular-nums text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          title="Reset zoom to 100% (Ctrl+0)"
        >
          {Math.round(zoom * 100)}%
        </button>
        <IconButton
          icon={<Plus className="h-3 w-3" />}
          label="Zoom in"
          size="sm"
          onClick={onZoomIn}
          className="h-6 w-6"
        />
      </div>

      <div className="flex items-center gap-3 tabular-nums">
        <span>
          {Math.round(canvasWidth)} × {Math.round(canvasHeight)} px
        </span>
        <button type="button" onClick={onOpenExport} title="Change export format">
          <Badge variant="accent" className="py-0 text-[10px] uppercase">
            {outputFormat}
          </Badge>
        </button>
        <IconButton
          icon={
            distractionFree ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )
          }
          label={distractionFree ? 'Exit distraction-free mode' : 'Enter distraction-free mode'}
          size="sm"
          onClick={onToggleDistractionFree}
          className="h-6 w-6"
        />
      </div>
    </footer>
  );
}
