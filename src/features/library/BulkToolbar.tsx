import { useState } from 'react';
import { Download, Folder, Hash, Trash2, X } from '@/ui/icons';
import { Button, IconButton, Input, Select } from '@/ui/primitives';

export interface BulkCollectionOption {
  id: string;
  name: string;
}

export interface BulkToolbarProps {
  selectedCount: number;
  collections: readonly BulkCollectionOption[];
  onClearSelection: () => void;
  onAddTag: (tag: string) => Promise<void>;
  onAddToCollection: (collectionId: string) => Promise<void>;
  onExportSelected: () => Promise<void>;
  onDeleteSelected: () => Promise<void>;
}

export function BulkToolbar({
  selectedCount,
  collections,
  onClearSelection,
  onAddTag,
  onAddToCollection,
  onExportSelected,
  onDeleteSelected,
}: BulkToolbarProps) {
  const [tagDraft, setTagDraft] = useState('');
  const [collectionId, setCollectionId] = useState('');

  if (selectedCount === 0) return null;

  const submitTag = async () => {
    const cleaned = tagDraft.trim().toLowerCase();
    if (!cleaned) return;
    await onAddTag(cleaned);
    setTagDraft('');
  };

  return (
    <div
      role="region"
      aria-label="Bulk selection actions"
      className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3 py-2"
    >
      <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
        <span className="tabular-nums">{selectedCount} selected</span>
        <IconButton
          size="sm"
          label="Clear selection"
          icon={<X className="h-3.5 w-3.5" strokeWidth={1.75} />}
          onClick={onClearSelection}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5">
          <Input
            aria-label="Tag to apply to selected items"
            placeholder="Add tag..."
            value={tagDraft}
            onChange={(e) => setTagDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void submitTag();
              }
            }}
            className="h-7 w-32 text-xs"
            leftSlot={<Hash className="h-3 w-3" strokeWidth={1.75} />}
          />
          <Button size="sm" variant="secondary" onClick={() => void submitTag()}>
            Tag
          </Button>
        </div>

        {collections.length > 0 && (
          <div className="flex items-center gap-1.5">
            <Select
              aria-label="Choose collection for selected items"
              value={collectionId}
              placeholder="Collection..."
              onChange={(e) => setCollectionId(e.target.value)}
              options={collections.map((c) => ({ value: c.id, label: c.name }))}
              className="h-7 w-36 text-xs"
            />
            <Button
              size="sm"
              variant="secondary"
              disabled={!collectionId}
              leftIcon={<Folder className="h-3.5 w-3.5" strokeWidth={1.75} />}
              onClick={() => {
                if (collectionId) {
                  void onAddToCollection(collectionId);
                  setCollectionId('');
                }
              }}
            >
              Add
            </Button>
          </div>
        )}

        <Button
          size="sm"
          variant="secondary"
          leftIcon={<Download className="h-3.5 w-3.5" strokeWidth={1.75} />}
          onClick={() => void onExportSelected()}
        >
          Export
        </Button>

        <Button
          size="sm"
          variant="danger"
          leftIcon={<Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
          onClick={() => void onDeleteSelected()}
        >
          Delete
        </Button>
      </div>
    </div>
  );
}
