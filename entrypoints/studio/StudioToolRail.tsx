import React from 'react';
import { STUDIO_TOOLS, type StudioToolId } from '@/editor/tools';
import {
  ArrowRight,
  Circle,
  Crop,
  EyeOff,
  Grid3x3,
  Hash,
  Highlighter,
  MessageSquare,
  Minus,
  MousePointerClick,
  Move,
  PenTool,
  Ruler,
  Shield,
  Square,
  Type,
  ZoomIn,
} from '@/ui/icons';
import { Tooltip, cn } from '@/ui/primitives';

export interface StudioToolRailProps {
  activeTool: StudioToolId;
  onSelectTool: (tool: StudioToolId) => void;
}

function ToolIcon({ id }: { id: StudioToolId }): React.ReactElement {
  const cls = 'h-4 w-4';
  switch (id) {
    case 'select':
      return <MousePointerClick className={cls} aria-hidden="true" />;
    case 'hand':
      return <Move className={cls} aria-hidden="true" />;
    case 'crop':
      return <Crop className={cls} aria-hidden="true" />;
    case 'text':
      return <Type className={cls} aria-hidden="true" />;
    case 'shape-rect':
      return <Square className={cls} aria-hidden="true" />;
    case 'shape-ellipse':
      return <Circle className={cls} aria-hidden="true" />;
    case 'line':
      return <Minus className={cls} aria-hidden="true" />;
    case 'arrow':
    case 'curved-arrow':
      return <ArrowRight className={cls} aria-hidden="true" />;
    case 'freehand':
      return <PenTool className={cls} aria-hidden="true" />;
    case 'highlight':
      return <Highlighter className={cls} aria-hidden="true" />;
    case 'step':
      return <Hash className={cls} aria-hidden="true" />;
    case 'callout':
      return <MessageSquare className={cls} aria-hidden="true" />;
    case 'magnifier':
      return <ZoomIn className={cls} aria-hidden="true" />;
    case 'measurement':
      return <Ruler className={cls} aria-hidden="true" />;
    case 'redact-mask':
      return <Shield className={cls} aria-hidden="true" />;
    case 'redact-blur':
      return <EyeOff className={cls} aria-hidden="true" />;
    case 'redact-pixelate':
      return <Grid3x3 className={cls} aria-hidden="true" />;
  }
}

const GROUPS: ReadonlyArray<'navigate' | 'draw' | 'annotate' | 'redact'> = [
  'navigate',
  'draw',
  'annotate',
  'redact',
];

export function StudioToolRail({
  activeTool,
  onSelectTool,
}: StudioToolRailProps): React.ReactElement {
  return (
    <nav
      aria-label="Studio tools"
      className="flex w-11 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-[var(--border-subtle)] bg-[var(--surface-panel)] py-2"
    >
      {GROUPS.map((group, groupIdx) => {
        const items = STUDIO_TOOLS.filter((tool) => tool.group === group);
        return (
          <div
            key={group}
            className={cn(
              'flex flex-col items-center gap-1',
              groupIdx > 0 && 'mt-1 border-t border-[var(--border-subtle)] pt-1.5',
            )}
          >
            {items.map((tool) => {
              const active = activeTool === tool.id;
              return (
                <Tooltip
                  key={tool.id}
                  content={`${tool.label} (${tool.shortcut})`}
                  placement="right"
                >
                  <button
                    type="button"
                    aria-label={`${tool.label} (${tool.shortcut})`}
                    aria-pressed={active}
                    onClick={() => onSelectTool(tool.id)}
                    className={cn(
                      'flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] transition-colors',
                      'focus-visible:outline-2 focus-visible:outline-[var(--halo)] focus-visible:outline-offset-1',
                      active
                        ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] ring-1 ring-[var(--accent-border)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]',
                    )}
                  >
                    <ToolIcon id={tool.id} />
                  </button>
                </Tooltip>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}
