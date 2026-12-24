import { useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { z } from 'zod';
import {
  createCustomPreset,
  searchPresets,
  sortPresets,
  viewportPresetSchema,
  type PresetCategory,
  type ViewportPreset,
} from '@/domain/presets';
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Edit3,
  Plus,
  Search,
  Star,
  Trash2,
  Upload,
} from '@/ui/icons';
import { Badge, Button, EmptyState, IconButton, Input, cn } from '@/ui/primitives';
import { LibraryTabStrip } from './LibraryTabStrip';
import { PresetCrudModal } from './PresetCrudModal';

export interface PresetBrowserProps {
  presets: readonly ViewportPreset[];
  onSavePreset: (preset: ViewportPreset) => Promise<void>;
  onDeletePreset: (presetId: string) => Promise<void>;
  onReorderPresets: (ordered: readonly ViewportPreset[]) => Promise<void>;
  onToggleFavorite: (preset: ViewportPreset) => Promise<void>;
  onImportPresets: (imported: readonly ViewportPreset[]) => Promise<void>;
  onUsePreset?: (preset: ViewportPreset) => void;
}

const CATEGORY_TABS: ReadonlyArray<{ value: PresetCategory | 'all' | 'favorites'; label: string }> =
  [
    { value: 'all', label: 'All' },
    { value: 'favorites', label: 'Favorites' },
    { value: 'desktop', label: 'Desktop' },
    { value: 'mobile-tablet', label: 'Mobile' },
    { value: 'social', label: 'Social' },
    { value: 'creative', label: 'Creative' },
    { value: 'custom', label: 'Custom' },
  ];

const presetImportArraySchema = z.array(viewportPresetSchema).min(1).max(200);

function getProportionalBox(width: number, height: number): { w: number; h: number } {
  const ratio = height > 0 ? width / height : 16 / 9;
  const maxW = 84;
  const maxH = 52;
  if (ratio >= maxW / maxH) {
    return { w: maxW, h: Math.max(18, Math.round(maxW / ratio)) };
  }
  return { w: Math.max(20, Math.round(maxH * ratio)), h: maxH };
}

export function PresetBrowser({
  presets,
  onSavePreset,
  onDeletePreset,
  onReorderPresets,
  onToggleFavorite,
  onImportPresets,
  onUsePreset,
}: PresetBrowserProps) {
  const [category, setCategory] = useState<PresetCategory | 'all' | 'favorites'>('all');
  const categoryTabPrefix = useId();
  const [query, setQuery] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ViewportPreset | null>(null);
  const [notice, setNotice] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const visiblePresets = useMemo(() => {
    const base =
      category === 'favorites'
        ? searchPresets(
            presets.filter((p) => p.favorite),
            query,
            'all',
          )
        : searchPresets(presets, query, category);
    return sortPresets(base);
  }, [presets, query, category]);

  const maxOrder = useMemo(
    () => presets.reduce((acc, item) => Math.max(acc, item.order), 0),
    [presets],
  );

  const handleDuplicate = async (preset: ViewportPreset) => {
    const copy = createCustomPreset({
      name: `${preset.name} Copy`,
      width: preset.width,
      height: preset.height,
      defaultScaleFactor: preset.defaultScaleFactor,
      category: preset.category,
      mobile: preset.mobile,
      description: preset.description,
      favorite: false,
      order: maxOrder + 10,
      tags: [...preset.tags],
    });
    await onSavePreset(copy);
    setNotice({ tone: 'success', text: `Duplicated "${preset.name}".` });
  };

  const handleMove = async (presetId: string, direction: -1 | 1) => {
    const idx = visiblePresets.findIndex((p) => p.id === presetId);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= visiblePresets.length) return;
    const current = visiblePresets[idx];
    const target = visiblePresets[targetIdx];
    if (!current || !target) return;
    const currentOrder = current.order === target.order ? target.order - direction : current.order;
    const targetOrder = current.order === target.order ? current.order : target.order;
    const updated = presets.map((item) => {
      if (item.id === current.id) return { ...item, order: targetOrder };
      if (item.id === target.id) return { ...item, order: currentOrder };
      return item;
    });
    await onReorderPresets(sortPresets(updated));
  };

  const handleExportJson = () => {
    const payload = JSON.stringify(sortPresets(presets), null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'psnap-presets.json';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice({ tone: 'success', text: `Exported ${presets.length} presets.` });
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setNotice(null);
    try {
      if (file.size > 1_000_000) {
        setNotice({ tone: 'error', text: 'Preset file exceeds 1 MB limit.' });
        return;
      }
      const raw: unknown = JSON.parse(await file.text());
      const parsed = presetImportArraySchema.safeParse(raw);
      if (!parsed.success) {
        setNotice({
          tone: 'error',
          text: 'Invalid preset JSON format. Expected an array of valid P-Snap presets.',
        });
        return;
      }
      const builtInIds = new Set(presets.filter((p) => p.builtIn).map((p) => p.id));
      const normalized = parsed.data.map((preset, i) => ({
        ...preset,
        builtIn: builtInIds.has(preset.id),
        order: builtInIds.has(preset.id) ? preset.order : maxOrder + (i + 1) * 10,
      }));
      await onImportPresets(normalized);
      setNotice({ tone: 'success', text: `Imported ${normalized.length} presets.` });
    } catch {
      setNotice({ tone: 'error', text: 'Could not parse JSON preset file.' });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-[220px] flex-1 items-center gap-2 max-w-md">
          <Input
            aria-label="Search presets"
            placeholder="Search presets by name, ratio, or size..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            leftSlot={<Search className="h-4 w-4" strokeWidth={1.75} />}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
            aria-hidden="true"
          />
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<Upload className="h-3.5 w-3.5" strokeWidth={1.75} />}
            onClick={() => fileInputRef.current?.click()}
          >
            Import JSON
          </Button>
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<Download className="h-3.5 w-3.5" strokeWidth={1.75} />}
            onClick={handleExportJson}
          >
            Export JSON
          </Button>
          <Button
            variant="primary"
            size="sm"
            leftIcon={<Plus className="h-3.5 w-3.5" strokeWidth={1.75} />}
            onClick={() => {
              setEditing(null);
              setModalOpen(true);
            }}
          >
            New Preset
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto pb-1">
        <LibraryTabStrip
          idPrefix={categoryTabPrefix}
          items={CATEGORY_TABS}
          value={category}
          onValueChange={setCategory}
          ariaLabel="Preset categories"
        />
      </div>

      {notice && (
        <div
          role={notice.tone === 'error' ? 'alert' : 'status'}
          className={cn(
            'rounded-[var(--radius-sm)] border px-3 py-2 text-xs',
            notice.tone === 'error'
              ? 'border-[var(--status-error)]/40 bg-[var(--status-error-subtle)] text-[var(--status-error)]'
              : 'border-[var(--status-success)]/40 bg-[var(--status-success-subtle)] text-[var(--status-success)]',
          )}
        >
          {notice.text}
        </div>
      )}

      <div
        id={`${categoryTabPrefix}-panel-${category}`}
        role="tabpanel"
        aria-labelledby={`${categoryTabPrefix}-tab-${category}`}
      >
        {visiblePresets.length === 0 ? (
          <EmptyState
            title="No matching presets"
            description="Try clearing your search filter or create a custom viewport preset."
            action={
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus className="h-3.5 w-3.5" strokeWidth={1.75} />}
                onClick={() => {
                  setEditing(null);
                  setModalOpen(true);
                }}
              >
                Create custom preset
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visiblePresets.map((preset) => {
              const box = getProportionalBox(preset.width, preset.height);
              return (
                <article
                  key={preset.id}
                  className="group flex flex-col justify-between rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3 transition-[border-color,background-color] duration-[var(--motion-fast)] hover:border-[var(--border-default)] hover:bg-[var(--surface-elevated)]"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex h-16 flex-1 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--surface-app)]">
                        <div
                          className="flex items-center justify-center rounded-[3px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[10px] font-medium tabular-nums text-[var(--text-primary)]"
                          style={{ width: box.w, height: box.h }}
                        >
                          {preset.aspectRatioLabel}
                        </div>
                      </div>
                      <IconButton
                        size="sm"
                        label={
                          preset.favorite ? `Unfavorite ${preset.name}` : `Favorite ${preset.name}`
                        }
                        pressed={preset.favorite}
                        icon={
                          <Star
                            className="h-3.5 w-3.5"
                            strokeWidth={1.75}
                            fill={preset.favorite ? 'currentColor' : 'none'}
                          />
                        }
                        onClick={() => void onToggleFavorite(preset)}
                      />
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-2">
                      <h3 className="truncate text-sm font-medium text-[var(--text-primary)]">
                        {preset.name}
                      </h3>
                      <Badge variant={preset.builtIn ? 'neutral' : 'accent'}>
                        {preset.builtIn ? preset.category : 'custom'}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs tabular-nums text-[var(--text-secondary)]">
                      {preset.width} × {preset.height} px · {preset.defaultScaleFactor}× DPR
                    </p>
                    {preset.description && (
                      <p className="mt-1 line-clamp-2 text-xs text-[var(--text-muted)]">
                        {preset.description}
                      </p>
                    )}
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-1 border-t border-[var(--border-subtle)] pt-2">
                    <div className="flex items-center gap-0.5">
                      <IconButton
                        size="sm"
                        label={`Move ${preset.name} earlier`}
                        icon={<ChevronUp className="h-3.5 w-3.5" strokeWidth={1.75} />}
                        onClick={() => void handleMove(preset.id, -1)}
                      />
                      <IconButton
                        size="sm"
                        label={`Move ${preset.name} later`}
                        icon={<ChevronDown className="h-3.5 w-3.5" strokeWidth={1.75} />}
                        onClick={() => void handleMove(preset.id, 1)}
                      />
                      <IconButton
                        size="sm"
                        label={`Edit ${preset.name}`}
                        icon={<Edit3 className="h-3.5 w-3.5" strokeWidth={1.75} />}
                        onClick={() => {
                          setEditing(preset);
                          setModalOpen(true);
                        }}
                      />
                      <IconButton
                        size="sm"
                        label={`Duplicate ${preset.name}`}
                        icon={<Copy className="h-3.5 w-3.5" strokeWidth={1.75} />}
                        onClick={() => void handleDuplicate(preset)}
                      />
                      {!preset.builtIn && (
                        <IconButton
                          size="sm"
                          variant="danger"
                          label={`Delete ${preset.name}`}
                          icon={<Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
                          onClick={() => void onDeletePreset(preset.id)}
                        />
                      )}
                    </div>
                    {onUsePreset && (
                      <Button size="sm" variant="ghost" onClick={() => onUsePreset(preset)}>
                        Use
                      </Button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      <PresetCrudModal
        open={modalOpen}
        initialPreset={editing}
        nextOrder={maxOrder + 10}
        onClose={() => setModalOpen(false)}
        onSave={onSavePreset}
      />
    </div>
  );
}
