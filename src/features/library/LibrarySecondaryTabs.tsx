import { useState } from 'react';
import type { CollectionRecord } from '@/domain/assets';
import type { BrandKit } from '@/domain/brand-kits';
import type { CaptureRecipe } from '@/domain/recipes';
import { Check, Edit3, Folder, Palette, Play, Plus, Trash2, Workflow, X } from '@/ui/icons';
import { Badge, Button, EmptyState, IconButton, Input } from '@/ui/primitives';

export interface CollectionsTabProps {
  collections: readonly CollectionRecord[];
  counts: Readonly<Record<string, number>>;
  selectedCollectionId: string | null;
  onSelectCollection: (id: string | null) => void;
  onCreateCollection: (name: string) => Promise<void>;
  onRenameCollection?: (id: string, name: string) => Promise<void>;
  onDeleteCollection: (id: string) => Promise<void>;
}

export function CollectionsTab({
  collections,
  counts,
  selectedCollectionId,
  onSelectCollection,
  onCreateCollection,
  onRenameCollection,
  onDeleteCollection,
}: CollectionsTabProps) {
  const [name, setName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');

  const handleCreate = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    await onCreateCollection(trimmed);
    setName('');
  };

  const commitRename = async (id: string) => {
    const trimmed = editDraft.trim();
    if (trimmed && onRenameCollection) {
      await onRenameCollection(id, trimmed);
    }
    setEditingId(null);
    setEditDraft('');
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-64">
          <Input
            aria-label="New collection name"
            placeholder="New collection name..."
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleCreate();
              }
            }}
          />
        </div>
        <Button
          size="md"
          variant="primary"
          leftIcon={<Plus className="h-3.5 w-3.5" strokeWidth={1.75} />}
          onClick={() => void handleCreate()}
        >
          Create collection
        </Button>
        {selectedCollectionId && (
          <Button size="sm" variant="ghost" onClick={() => onSelectCollection(null)}>
            Clear filter
          </Button>
        )}
      </div>

      {collections.length === 0 ? (
        <EmptyState
          icon={<Folder className="h-5 w-5" strokeWidth={1.75} />}
          title="No collections yet"
          description="Group related captures and Studio projects for client reviews or documentation."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {collections.map((col) => {
            const active = selectedCollectionId === col.id;
            const isEditing = editingId === col.id;
            return (
              <article
                key={col.id}
                className="flex items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5"
                style={active ? { borderColor: 'var(--accent-primary)' } : undefined}
              >
                {isEditing ? (
                  <div className="flex flex-1 items-center gap-1.5">
                    <Input
                      aria-label={`Rename collection ${col.name}`}
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void commitRename(col.id);
                        } else if (e.key === 'Escape') {
                          setEditingId(null);
                        }
                      }}
                      className="h-8 text-xs"
                    />
                    <IconButton
                      size="sm"
                      label="Save collection name"
                      icon={<Check className="h-3.5 w-3.5" strokeWidth={1.75} />}
                      onClick={() => void commitRename(col.id)}
                    />
                    <IconButton
                      size="sm"
                      label="Cancel rename"
                      icon={<X className="h-3.5 w-3.5" strokeWidth={1.75} />}
                      onClick={() => setEditingId(null)}
                    />
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onSelectCollection(active ? null : col.id)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--accent-subtle)] text-[var(--accent-primary)]">
                        <Folder className="h-4 w-4" strokeWidth={1.75} />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-[var(--text-primary)]">
                          {col.name}
                        </span>
                        <span className="block text-xs tabular-nums text-[var(--text-muted)]">
                          {counts[col.id] ?? 0} items
                        </span>
                      </span>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5">
                      {onRenameCollection && (
                        <IconButton
                          size="sm"
                          label={`Rename collection ${col.name}`}
                          icon={<Edit3 className="h-3.5 w-3.5" strokeWidth={1.75} />}
                          onClick={() => {
                            setEditingId(col.id);
                            setEditDraft(col.name);
                          }}
                        />
                      )}
                      <IconButton
                        size="sm"
                        variant="danger"
                        label={`Delete collection ${col.name}`}
                        icon={<Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
                        onClick={() => void onDeleteCollection(col.id)}
                      />
                    </div>
                  </>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

export interface BrandKitsTabProps {
  brandKits: readonly BrandKit[];
  onDeleteKit: (id: string) => Promise<void>;
  onOpenStudio: () => void;
}

export function BrandKitsTab({ brandKits, onDeleteKit, onOpenStudio }: BrandKitsTabProps) {
  if (brandKits.length === 0) {
    return (
      <EmptyState
        icon={<Palette className="h-5 w-5" strokeWidth={1.75} />}
        title="No brand kits stored"
        description="Starter and custom brand kits configure colors, frames, typography, and optional watermarks."
        action={
          <Button size="sm" variant="primary" onClick={onOpenStudio}>
            Open Studio
          </Button>
        }
      />
    );
  }

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {brandKits.map((kit) => (
        <article
          key={kit.id}
          className="flex flex-col justify-between rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4"
        >
          <div>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                  {kit.name}
                </h3>
                {kit.description && (
                  <p className="mt-0.5 line-clamp-2 text-xs text-[var(--text-muted)]">
                    {kit.description}
                  </p>
                )}
              </div>
              <Badge variant={kit.builtIn ? 'neutral' : 'accent'}>
                {kit.builtIn ? 'starter' : 'custom'}
              </Badge>
            </div>
            <div className="mt-3 flex items-center gap-1.5" aria-label={`Palette for ${kit.name}`}>
              {[
                kit.colors.primary,
                kit.colors.accent,
                kit.colors.background,
                kit.colors.surface,
                kit.colors.text,
              ].map((color, idx) => (
                <span
                  key={`${kit.id}-swatch-${idx}`}
                  title={color}
                  className="h-5 w-5 rounded-[4px] border border-[var(--border-default)]"
                  style={{ backgroundColor: color }}
                />
              ))}
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-[var(--border-subtle)] pt-2.5 text-xs text-[var(--text-muted)]">
            <span>Frame: {kit.frameStyle.kind}</span>
            <div className="flex items-center gap-1">
              <Button size="sm" variant="ghost" onClick={onOpenStudio}>
                Use in Studio
              </Button>
              {!kit.builtIn && (
                <IconButton
                  size="sm"
                  variant="danger"
                  label={`Delete brand kit ${kit.name}`}
                  icon={<Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
                  onClick={() => void onDeleteKit(kit.id)}
                />
              )}
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}

export interface RecipesTabProps {
  recipes: readonly CaptureRecipe[];
  onDeleteRecipe: (id: string) => Promise<void>;
  onRunRecipe: (recipe: CaptureRecipe) => void;
}

export function RecipesTab({ recipes, onDeleteRecipe, onRunRecipe }: RecipesTabProps) {
  if (recipes.length === 0) {
    return (
      <EmptyState
        icon={<Workflow className="h-5 w-5" strokeWidth={1.75} />}
        title="No capture recipes saved"
        description="Save repeatable declarative workflows combining capture mode, cleanup selectors, templates, and export settings."
      />
    );
  }

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {recipes.map((recipe) => (
        <article
          key={recipe.id}
          className="flex flex-col justify-between rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4"
        >
          <div>
            <div className="flex items-start justify-between gap-2">
              <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                {recipe.name}
              </h3>
              <Badge variant="neutral">{recipe.capture.mode}</Badge>
            </div>
            {recipe.description && (
              <p className="mt-1 line-clamp-2 text-xs text-[var(--text-muted)]">
                {recipe.description}
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-[var(--text-secondary)]">
              <Badge variant="neutral">{recipe.capture.scaleFactor}× DPR</Badge>
              <Badge variant="neutral">{recipe.export.format.toUpperCase()}</Badge>
              {recipe.pageAdjustments.freezeAnimations && (
                <Badge variant="neutral">Freeze motion</Badge>
              )}
            </div>
          </div>
          <div className="mt-3 flex items-center justify-end gap-1.5 border-t border-[var(--border-subtle)] pt-2.5">
            <Button
              size="sm"
              variant="primary"
              leftIcon={<Play className="h-3.5 w-3.5" strokeWidth={1.75} />}
              onClick={() => onRunRecipe(recipe)}
            >
              Run
            </Button>
            <IconButton
              size="sm"
              variant="danger"
              label={`Delete recipe ${recipe.name}`}
              icon={<Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
              onClick={() => void onDeleteRecipe(recipe.id)}
            />
          </div>
        </article>
      ))}
    </div>
  );
}
