import React, { useId, useState } from 'react';
import type { StudioDocument, StudioLayer } from '@/domain/documents';
import type { HistorySnapshot } from '@/editor/history';
import {
  AlertTriangle,
  Copy,
  Eye,
  EyeOff,
  Folder,
  GripVertical,
  Image as ImageIcon,
  Lock,
  Plus,
  Shield,
  Square,
  Trash2,
  Type,
  Unlock,
  Upload,
} from '@/ui/icons';
import { Badge, Button, EmptyState, IconButton, cn } from '@/ui/primitives';
import type { LeftPanelTab, StudioAssetItem } from './studioTypes';

export interface StudioLeftPanelProps {
  tab: LeftPanelTab;
  onTabChange: (tab: LeftPanelTab) => void;
  doc: StudioDocument;
  selectedIds: string[];
  onSelect: (ids: string[]) => void;
  onReorder: (layerId: string, targetIndex: number) => void;
  onRename: (layerId: string, name: string) => void;
  onToggleLock: (layerId: string) => void;
  onToggleVisible: (layerId: string) => void;
  onDuplicate: (layerId: string) => void;
  onDelete: (layerId: string) => void;
  onGroupSelected: () => void;
  onUngroup: (groupId: string) => void;
  assets: StudioAssetItem[];
  onUploadFiles: (files: FileList | File[]) => void;
  onAddAssetToCanvas: (asset: StudioAssetItem) => void;
  historySnapshot: HistorySnapshot;
  onJumpHistory: (index: number) => void;
}

function LayerKindIcon({ type }: { type: StudioLayer['type'] }): React.ReactElement {
  const cls = 'h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]';
  switch (type) {
    case 'image':
      return <ImageIcon className={cls} aria-hidden="true" />;
    case 'text':
      return <Type className={cls} aria-hidden="true" />;
    case 'frame':
      return <Folder className={cls} aria-hidden="true" />;
    case 'group':
      return <Folder className={cls} aria-hidden="true" />;
    case 'redaction':
      return <Shield className={cls} aria-hidden="true" />;
    default:
      return <Square className={cls} aria-hidden="true" />;
  }
}

export function StudioLeftPanel({
  tab,
  onTabChange,
  doc,
  selectedIds,
  onSelect,
  onReorder,
  onRename,
  onToggleLock,
  onToggleVisible,
  onDuplicate,
  onDelete,
  onGroupSelected,
  onUngroup,
  assets,
  onUploadFiles,
  onAddAssetToCanvas,
  historySnapshot,
  onJumpHistory,
}: StudioLeftPanelProps): React.ReactElement {
  const tabBaseId = useId();
  const [dragLayerId, setDragLayerId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

  // Render top-most layer first in the panel list.
  const orderedLayers = doc.layers.slice().reverse();

  const selectedSet = new Set(selectedIds);
  const singleGroupSelected =
    selectedIds.length === 1 &&
    doc.layers.some((l) => l.id === selectedIds[0] && l.type === 'group');

  const panelTabs: ReadonlyArray<{ value: LeftPanelTab; label: string; badge: number }> = [
    { value: 'layers', label: 'Layers', badge: doc.layers.length },
    { value: 'assets', label: 'Assets', badge: assets.length },
    { value: 'history', label: 'History', badge: historySnapshot.entries.length },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--surface-panel)]">
      <div className="border-b border-[var(--border-subtle)] px-2 pt-2">
        <div
          role="tablist"
          aria-label="Studio panels"
          className="inline-flex w-full items-center gap-0.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-0.5"
        >
          {panelTabs.map((item) => {
            const selected = item.value === tab;
            return (
              <button
                key={item.value}
                id={`${tabBaseId}-tab-${item.value}`}
                role="tab"
                type="button"
                aria-selected={selected}
                aria-controls={`${tabBaseId}-panel-${item.value}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => onTabChange(item.value)}
                className={cn(
                  'inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] px-2 text-xs font-medium whitespace-nowrap cursor-pointer',
                  'transition-[background-color,color] duration-[var(--motion-fast)] ease-[var(--ease-out)]',
                  selected
                    ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]'
                    : 'bg-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]',
                )}
              >
                <span>{item.label}</span>
                <span className="tabular-nums text-[10px] opacity-75">{item.badge}</span>
              </button>
            );
          })}
        </div>
      </div>

      {tab === 'layers' && (
        <div
          id={`${tabBaseId}-panel-layers`}
          role="tabpanel"
          aria-labelledby={`${tabBaseId}-tab-layers`}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-2.5 py-1.5">
            <span className="text-[11px] font-medium text-[var(--text-muted)]">
              {selectedIds.length > 0 ? `${selectedIds.length} selected` : 'Canvas layers'}
            </span>
            <div className="flex items-center gap-1">
              {selectedIds.length >= 2 && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={onGroupSelected}
                  className="h-6 px-2 text-[11px]"
                >
                  Group
                </Button>
              )}
              {singleGroupSelected && selectedIds[0] && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onUngroup(selectedIds[0]!)}
                  className="h-6 px-2 text-[11px]"
                >
                  Ungroup
                </Button>
              )}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {orderedLayers.length === 0 ? (
              <EmptyState
                title="No layers yet"
                description="Drop screenshots onto the canvas or pick a drawing tool on the left rail."
                icon={<Square className="h-5 w-5" />}
                className="py-10"
              />
            ) : (
              <ul role="list" aria-label="Document layers" className="flex flex-col gap-0.5">
                {orderedLayers.map((layer) => {
                  const active = selectedSet.has(layer.id);
                  const realIndex = doc.layers.findIndex((item) => item.id === layer.id);
                  return (
                    <li
                      key={layer.id}
                      draggable
                      onDragStart={() => setDragLayerId(layer.id)}
                      onDragEnd={() => setDragLayerId(null)}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={() => {
                        if (dragLayerId && dragLayerId !== layer.id) {
                          onReorder(dragLayerId, realIndex);
                        }
                        setDragLayerId(null);
                      }}
                      onClick={(event) => {
                        if (event.shiftKey || event.metaKey || event.ctrlKey) {
                          onSelect(
                            active
                              ? selectedIds.filter((id) => id !== layer.id)
                              : [...selectedIds, layer.id],
                          );
                        } else {
                          onSelect([layer.id]);
                        }
                      }}
                      className={cn(
                        'group flex items-center gap-1.5 rounded-[var(--radius-sm)] px-1.5 py-1.5 text-xs transition-colors',
                        active
                          ? 'bg-[var(--accent-subtle)] text-[var(--text-primary)] ring-1 ring-[var(--accent-border)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]',
                        !layer.visible && 'opacity-55',
                      )}
                    >
                      <GripVertical
                        className="h-3 w-3 shrink-0 cursor-grab text-[var(--text-muted)] opacity-45 group-hover:opacity-100"
                        aria-hidden="true"
                      />
                      <LayerKindIcon type={layer.type} />
                      {editingId === layer.id ? (
                        <input
                          type="text"
                          value={draftName}
                          autoFocus
                          aria-label="Rename layer"
                          onClick={(event) => event.stopPropagation()}
                          onChange={(event) => setDraftName(event.target.value)}
                          onBlur={() => {
                            onRename(layer.id, draftName);
                            setEditingId(null);
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              onRename(layer.id, draftName);
                              setEditingId(null);
                            }
                            if (event.key === 'Escape') setEditingId(null);
                          }}
                          className="h-5 min-w-0 flex-1 rounded-[var(--radius-xs)] border border-[var(--accent-border)] bg-[var(--surface-app)] px-1 text-[11px] text-[var(--text-primary)] focus:outline-none"
                        />
                      ) : (
                        <button
                          type="button"
                          onDoubleClick={(event) => {
                            event.stopPropagation();
                            setDraftName(layer.name);
                            setEditingId(layer.id);
                          }}
                          className="min-w-0 flex-1 truncate text-left text-[11.5px]"
                          title={`${layer.name} (double-click to rename)`}
                        >
                          {layer.name}
                        </button>
                      )}
                      <div
                        className="flex shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <IconButton
                          icon={
                            layer.visible ? (
                              <Eye className="h-3 w-3" />
                            ) : (
                              <EyeOff className="h-3 w-3" />
                            )
                          }
                          label={layer.visible ? 'Hide layer' : 'Show layer'}
                          size="sm"
                          onClick={() => onToggleVisible(layer.id)}
                          className="h-5 w-5"
                        />
                        <IconButton
                          icon={
                            layer.locked ? (
                              <Lock className="h-3 w-3" />
                            ) : (
                              <Unlock className="h-3 w-3" />
                            )
                          }
                          label={layer.locked ? 'Unlock layer' : 'Lock layer'}
                          size="sm"
                          onClick={() => onToggleLock(layer.id)}
                          className="h-5 w-5"
                        />
                        <IconButton
                          icon={<Copy className="h-3 w-3" />}
                          label="Duplicate layer"
                          size="sm"
                          onClick={() => onDuplicate(layer.id)}
                          className="h-5 w-5"
                        />
                        <IconButton
                          icon={<Trash2 className="h-3 w-3" />}
                          label="Delete layer"
                          size="sm"
                          onClick={() => onDelete(layer.id)}
                          className="h-5 w-5 hover:text-[var(--status-error)]"
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}

      {tab === 'assets' && (
        <div
          id={`${tabBaseId}-panel-assets`}
          role="tabpanel"
          aria-labelledby={`${tabBaseId}-tab-assets`}
          className="flex min-h-0 flex-1 flex-col gap-2 p-2.5"
        >
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-[var(--radius-md)] border border-dashed border-[var(--border-default)] bg-[var(--surface-app)] px-3 py-2.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--text-primary)]">
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            Import screenshots
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              className="sr-only"
              onChange={(event) => {
                if (event.target.files?.length) onUploadFiles(event.target.files);
                event.target.value = '';
              }}
            />
          </label>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {assets.length === 0 ? (
              <p className="py-8 text-center text-[11px] text-[var(--text-muted)]">
                Drag and drop PNG, JPEG, or WebP screenshots anywhere onto the canvas.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {assets.map((asset) => (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => onAddAssetToCanvas(asset)}
                    title={`Insert ${asset.name} (${asset.width}×${asset.height})`}
                    className="group flex flex-col overflow-hidden rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-app)] text-left hover:border-[var(--accent-border)]"
                  >
                    <div className="relative flex h-20 items-center justify-center overflow-hidden bg-[var(--surface-canvas)]">
                      <img
                        src={asset.url}
                        alt={asset.name}
                        className="h-full w-full object-cover"
                      />
                      <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--surface-panel)]/90 text-[var(--text-primary)] opacity-0 group-hover:opacity-100">
                        <Plus className="h-3 w-3" aria-hidden="true" />
                      </span>
                    </div>
                    <div className="px-2 py-1">
                      <p className="truncate text-[10.5px] font-medium text-[var(--text-primary)]">
                        {asset.name}
                      </p>
                      <p className="tabular-nums text-[9.5px] text-[var(--text-muted)]">
                        {asset.width}×{asset.height}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'history' && (
        <div
          id={`${tabBaseId}-panel-history`}
          role="tabpanel"
          aria-labelledby={`${tabBaseId}-tab-history`}
          className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2.5"
        >
          {historySnapshot.irreversibleNotices.map((notice) => (
            <div
              key={notice.id}
              className="rounded-[var(--radius-sm)] border border-[var(--status-warning)]/40 bg-[var(--status-warning-subtle)] p-2 text-[11px]"
            >
              <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                <AlertTriangle
                  className="h-3.5 w-3.5 text-[var(--status-warning)]"
                  aria-hidden="true"
                />
                {notice.label}
              </div>
              <p className="mt-1 leading-4 text-[var(--text-secondary)]">{notice.detail}</p>
            </div>
          ))}

          <button
            type="button"
            onClick={() => onJumpHistory(-1)}
            className={cn(
              'flex items-center justify-between rounded-[var(--radius-sm)] px-2.5 py-1.5 text-left text-[11.5px]',
              historySnapshot.cursor === -1
                ? 'bg-[var(--accent-subtle)] font-medium text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]',
            )}
          >
            <span>Initial state</span>
            <Badge variant="neutral" className="text-[9px]">
              Start
            </Badge>
          </button>

          {historySnapshot.entries.map((entry, idx) => {
            const isCurrent = idx === historySnapshot.cursor;
            const isFuture = idx > historySnapshot.cursor;
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => onJumpHistory(idx)}
                className={cn(
                  'flex items-center justify-between rounded-[var(--radius-sm)] px-2.5 py-1.5 text-left text-[11.5px] transition-colors',
                  isCurrent
                    ? 'bg-[var(--accent-subtle)] font-medium text-[var(--text-primary)] ring-1 ring-[var(--accent-border)]'
                    : isFuture
                      ? 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]',
                )}
              >
                <span className="truncate">{entry.label}</span>
                <span className="tabular-nums text-[9.5px] text-[var(--text-muted)]">
                  #{idx + 1}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
