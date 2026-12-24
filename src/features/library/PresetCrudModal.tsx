import { useEffect, useState, type FormEvent } from 'react';
import {
  computeAspectRatioLabel,
  createCustomPreset,
  viewportPresetSchema,
  type PresetCategory,
  type ViewportPreset,
} from '@/domain/presets';
import { Button, Dialog, Input, Select, Switch } from '@/ui/primitives';

export interface PresetCrudModalProps {
  open: boolean;
  initialPreset: ViewportPreset | null;
  nextOrder: number;
  onClose: () => void;
  onSave: (preset: ViewportPreset) => Promise<void> | void;
}

const CATEGORY_OPTIONS = [
  { value: 'custom', label: 'Custom' },
  { value: 'desktop', label: 'Desktop' },
  { value: 'mobile-tablet', label: 'Mobile & Tablet' },
  { value: 'social', label: 'Social' },
  { value: 'creative', label: 'Creative' },
];

export function PresetCrudModal({
  open,
  initialPreset,
  nextOrder,
  onClose,
  onSave,
}: PresetCrudModalProps) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<PresetCategory>('custom');
  const [width, setWidth] = useState('1440');
  const [height, setHeight] = useState('900');
  const [scaleFactor, setScaleFactor] = useState('2');
  const [mobile, setMobile] = useState(false);
  const [description, setDescription] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [favorite, setFavorite] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (initialPreset) {
      setName(initialPreset.name);
      setCategory(initialPreset.category);
      setWidth(String(initialPreset.width));
      setHeight(String(initialPreset.height));
      setScaleFactor(String(initialPreset.defaultScaleFactor));
      setMobile(Boolean(initialPreset.mobile));
      setDescription(initialPreset.description ?? '');
      setTagsText(initialPreset.tags.join(', '));
      setFavorite(initialPreset.favorite);
    } else {
      setName('');
      setCategory('custom');
      setWidth('1440');
      setHeight('900');
      setScaleFactor('2');
      setMobile(false);
      setDescription('');
      setTagsText('custom');
      setFavorite(false);
    }
    setError(null);
  }, [open, initialPreset]);

  const parsedW = Math.max(1, Math.round(Number(width) || 0));
  const parsedH = Math.max(1, Math.round(Number(height) || 0));
  const parsedDpr = Math.max(0.5, Math.min(4, Number(scaleFactor) || 1));
  const previewRatio = parsedW > 0 && parsedH > 0 ? parsedW / parsedH : 16 / 9;
  const maxBox = 72;
  const boxW = previewRatio >= 1 ? maxBox : Math.max(20, Math.round(maxBox * previewRatio));
  const boxH = previewRatio >= 1 ? Math.max(20, Math.round(maxBox / previewRatio)) : maxBox;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    const tags = tagsText
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0)
      .slice(0, 12);

    const candidate: ViewportPreset = initialPreset
      ? {
          ...initialPreset,
          name: name.trim(),
          category,
          width: parsedW,
          height: parsedH,
          defaultScaleFactor: parsedDpr,
          mobile,
          description: description.trim() || undefined,
          aspectRatioLabel: computeAspectRatioLabel(parsedW, parsedH),
          favorite,
          tags,
        }
      : createCustomPreset({
          name: name.trim(),
          category,
          width: parsedW,
          height: parsedH,
          defaultScaleFactor: parsedDpr,
          mobile,
          description: description.trim() || undefined,
          favorite,
          order: nextOrder,
          tags,
        });

    const validation = viewportPresetSchema.safeParse(candidate);
    if (!validation.success) {
      const firstIssue = validation.error.issues[0];
      setError(
        firstIssue
          ? `${firstIssue.path.join('.') || 'Preset'}: ${firstIssue.message}`
          : 'Invalid preset values.',
      );
      return;
    }

    setSaving(true);
    try {
      await onSave(validation.data);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save preset.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={initialPreset ? 'Edit preset' : 'New viewport preset'}
      description="Define CSS viewport dimensions and target device scale factor."
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={handleSubmit}>
            {initialPreset ? 'Save changes' : 'Create preset'}
          </Button>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex items-center gap-4 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-app)] p-3">
          <div className="flex h-20 w-24 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--surface-elevated)]">
            <div
              className="flex items-center justify-center rounded-[3px] border border-[var(--accent-primary)] bg-[var(--accent-subtle)] text-[10px] font-medium tabular-nums text-[var(--text-primary)]"
              style={{ width: boxW, height: boxH }}
            >
              {parsedW > 0 && parsedH > 0 ? computeAspectRatioLabel(parsedW, parsedH) : '—'}
            </div>
          </div>
          <div className="min-w-0 flex-1 text-xs text-[var(--text-secondary)]">
            <div className="font-medium text-[var(--text-primary)]">
              {name.trim() || 'Untitled preset'}
            </div>
            <div className="mt-1 tabular-nums">
              CSS viewport: {parsedW} × {parsedH} px
            </div>
            <div className="tabular-nums text-[var(--text-muted)]">
              Target raster at {parsedDpr}× DPR: {Math.round(parsedW * parsedDpr)} ×{' '}
              {Math.round(parsedH * parsedDpr)} px
            </div>
          </div>
        </div>

        <Input
          label="Preset name"
          placeholder="e.g. Ultrawide Review"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          maxLength={80}
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select
            label="Category"
            value={category}
            onChange={(e) => setCategory(e.target.value as PresetCategory)}
            options={CATEGORY_OPTIONS}
          />
          <Input
            label="Scale factor (DPR)"
            type="number"
            min={0.5}
            max={4}
            step={0.25}
            tabularNums
            value={scaleFactor}
            onChange={(e) => setScaleFactor(e.target.value)}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Input
            label="Width (CSS px)"
            type="number"
            min={1}
            max={7680}
            tabularNums
            value={width}
            onChange={(e) => setWidth(e.target.value)}
            required
          />
          <Input
            label="Height (CSS px)"
            type="number"
            min={1}
            max={4320}
            tabularNums
            value={height}
            onChange={(e) => setHeight(e.target.value)}
            required
          />
        </div>

        <Input
          label="Description (optional)"
          placeholder="Brief context for when to use this viewport"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={240}
        />

        <Input
          label="Tags (comma-separated)"
          placeholder="desktop, review, hero"
          value={tagsText}
          onChange={(e) => setTagsText(e.target.value)}
        />

        <div className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3">
          <Switch
            label="Mobile viewport hint"
            description="Marks this preset for touch/mobile layout emulation when available."
            checked={mobile}
            onCheckedChange={setMobile}
          />
          <Switch
            label="Favorite"
            description="Pins this preset for quick access in Popup and Library."
            checked={favorite}
            onCheckedChange={setFavorite}
          />
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-[var(--radius-sm)] border border-[var(--status-error)]/40 bg-[var(--status-error-subtle)] px-3 py-2 text-xs text-[var(--status-error)]"
          >
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
