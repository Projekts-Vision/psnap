import { useRef, useState, type ChangeEvent } from 'react';
import { brandKitSchema, STARTER_BRAND_KITS, type BrandKit } from '@/domain/brand-kits';
import { sanitizeFilename } from '@/shared/utilities';
import { Check, Copy, Download, Edit3, Palette, Plus, Trash2, Upload } from '@/ui/icons';
import { Badge, Button, Dialog, IconButton, cn } from '@/ui/primitives';
import {
  cloneBrandKit,
  createEmptyBrandKit,
  parseBrandKitImportJson,
  resolveBrandAssetUrl,
  serializeBrandKitJson,
} from './BrandKitApplier';
import { BrandKitEditor, isValidCssColor, type UploadedBrandLogo } from './BrandKitEditor';

export interface BrandKitsPanelProps {
  readonly kits?: readonly BrandKit[];
  readonly activeKitId?: string | null;
  readonly onChangeKits?: (next: BrandKit[]) => void;
  readonly onSelectActiveKit?: (kit: BrandKit) => void;
  readonly onApplyToStudio?: (kit: BrandKit) => void;
  readonly onUploadLogo?: (file: File) => Promise<UploadedBrandLogo | null>;
  readonly compact?: boolean;
  readonly className?: string;
}

function getGradientCss(kit: BrandKit): string {
  const grad = kit.gradients[0];
  if (!grad || grad.stops.length < 2) {
    return kit.colors.background;
  }
  const stops = grad.stops
    .map((stop) => `${stop.color} ${Math.round(stop.offset * 100)}%`)
    .join(', ');
  return `linear-gradient(${grad.angleDeg}deg, ${stops})`;
}

export function BrandKitsPanel({
  kits: controlledKits,
  activeKitId: controlledActiveId,
  onChangeKits,
  onSelectActiveKit,
  onApplyToStudio,
  onUploadLogo,
  compact = false,
  className,
}: BrandKitsPanelProps) {
  const [internalKits, setInternalKits] = useState<BrandKit[]>(() => [...STARTER_BRAND_KITS]);
  const [internalActiveId, setInternalActiveId] = useState<string | null>(
    STARTER_BRAND_KITS[0]?.id ?? null,
  );
  const [editingDraft, setEditingDraft] = useState<BrandKit | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BrandKit | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'error' | 'success'; text: string } | null>(
    null,
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  const kits = controlledKits ?? internalKits;
  const activeKitId = controlledActiveId !== undefined ? controlledActiveId : internalActiveId;

  const commitKits = (next: BrandKit[]) => {
    if (!controlledKits) {
      setInternalKits(next);
    }
    onChangeKits?.(next);
  };

  const handleCreate = () => {
    const fresh = createEmptyBrandKit({ name: `Client Kit ${kits.length + 1}` });
    setEditingDraft(fresh);
    setFeedback(null);
  };

  const handleDuplicate = (kit: BrandKit) => {
    const copy = cloneBrandKit(kit);
    commitKits([...kits, copy]);
    setFeedback({ tone: 'success', text: `Duplicated "${kit.name}".` });
  };

  const handleSaveDraft = () => {
    if (!editingDraft) return;
    const trimmedName = editingDraft.name.trim();
    if (!trimmedName) {
      setFeedback({ tone: 'error', text: 'Brand Kit name cannot be empty.' });
      return;
    }
    const badColorEntry = Object.entries(editingDraft.colors).find(
      ([, val]) => !isValidCssColor(val),
    );
    if (badColorEntry) {
      setFeedback({
        tone: 'error',
        text: `Invalid color value for "${badColorEntry[0]}". Use hex or valid CSS color.`,
      });
      return;
    }
    if (!isValidCssColor(editingDraft.annotationStyle.strokeColor)) {
      setFeedback({
        tone: 'error',
        text: 'Invalid annotation stroke color. Use hex or valid CSS color.',
      });
      return;
    }
    const candidate: BrandKit = { ...editingDraft, name: trimmedName, updatedAt: Date.now() };
    const validated = brandKitSchema.safeParse(candidate);
    if (!validated.success) {
      const issue = validated.error.issues[0];
      const detail = issue
        ? `${issue.path.join('.') || 'kit'}: ${issue.message}`
        : 'Invalid Brand Kit values.';
      setFeedback({ tone: 'error', text: `Cannot save Brand Kit (${detail}).` });
      return;
    }
    const updated: BrandKit = validated.data;
    const exists = kits.some((k) => k.id === updated.id);
    commitKits(exists ? kits.map((k) => (k.id === updated.id ? updated : k)) : [...kits, updated]);
    setEditingDraft(null);
    setFeedback({ tone: 'success', text: `Saved "${updated.name}".` });
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget || deleteTarget.builtIn) {
      setDeleteTarget(null);
      return;
    }
    commitKits(kits.filter((k) => k.id !== deleteTarget.id));
    if (activeKitId === deleteTarget.id && !controlledActiveId) {
      setInternalActiveId(kits.find((k) => k.id !== deleteTarget.id)?.id ?? null);
    }
    setFeedback({ tone: 'success', text: `Deleted "${deleteTarget.name}".` });
    setDeleteTarget(null);
  };

  const handleActivate = (kit: BrandKit) => {
    if (controlledActiveId === undefined) {
      setInternalActiveId(kit.id);
    }
    onSelectActiveKit?.(kit);
    onApplyToStudio?.(kit);
    setFeedback({ tone: 'success', text: `Activated "${kit.name}" in Studio.` });
  };

  const handleExportJson = (kit: BrandKit) => {
    const blob = new Blob([serializeBrandKitJson(kit)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${sanitizeFilename(kit.name, { fallback: 'brand-kit' })}.brandkit.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 512 * 1024) {
      setFeedback({ tone: 'error', text: 'Brand Kit JSON exceeds the 512 KB limit.' });
      return;
    }
    const text = await file.text();
    const parsed = parseBrandKitImportJson(text);
    if (!parsed.ok) {
      setFeedback({ tone: 'error', text: parsed.error });
      return;
    }
    commitKits([...kits, parsed.kit]);
    setFeedback({ tone: 'success', text: `Imported "${parsed.kit.name}".` });
  };

  return (
    <section
      aria-label="Brand Kits"
      className={cn(
        'flex flex-col text-[var(--text-primary)]',
        compact
          ? 'gap-3.5'
          : 'gap-4 rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-panel)] p-5',
        className,
      )}
    >
      <header className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          {!compact && <h2 className="text-base font-semibold tracking-tight">Brand Kits</h2>}
          <p className={cn('text-xs text-[var(--text-muted)]', !compact && 'mt-1')}>
            Reusable palettes, gradients, frames, typography, and filename rules. Watermarks stay
            off by default.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="sr-only"
            aria-label="Import Brand Kit JSON"
          />
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<Upload className="h-3.5 w-3.5" />}
            onClick={() => fileInputRef.current?.click()}
          >
            Import JSON
          </Button>
          <Button
            variant="primary"
            size="sm"
            leftIcon={<Plus className="h-3.5 w-3.5" />}
            onClick={handleCreate}
          >
            New Kit
          </Button>
        </div>
      </header>

      {feedback && (
        <div
          role={feedback.tone === 'error' ? 'alert' : 'status'}
          className={cn(
            'rounded-[var(--radius-md)] border px-3 py-2 text-xs',
            feedback.tone === 'error'
              ? 'border-[var(--status-error)]/30 bg-[var(--status-error-subtle)] text-[var(--status-error)]'
              : 'border-[var(--status-success)]/30 bg-[var(--status-success-subtle)] text-[var(--status-success)]',
          )}
        >
          {feedback.text}
        </div>
      )}

      <div className={cn('grid grid-cols-1 gap-3', !compact && 'md:grid-cols-2 xl:grid-cols-3')}>
        {kits.map((kit) => {
          const isActive = kit.id === activeKitId;
          const logoUrl = resolveBrandAssetUrl(kit.logos[0]?.assetPath);
          const swatches = [
            kit.colors.background,
            kit.colors.surface,
            kit.colors.primary,
            kit.colors.accent,
            kit.colors.secondary,
          ];

          return (
            <article
              key={kit.id}
              className={cn(
                'flex flex-col overflow-hidden rounded-[var(--radius-md)] border bg-[var(--surface-elevated)]/60',
                'transition-[border-color] duration-[var(--motion-fast)] ease-[var(--ease-out)]',
                isActive ? 'border-[var(--accent-primary)]' : 'border-[var(--border-default)]',
              )}
            >
              {/* Gradient & Swatch Preview Header */}
              <div
                className="relative flex h-24 items-end justify-between border-b border-[var(--border-subtle)] p-3"
                style={{ background: getGradientCss(kit) }}
              >
                <div className="flex items-center gap-2">
                  {logoUrl ? (
                    <img
                      src={logoUrl}
                      alt={`${kit.name} mark`}
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                      className="h-8 w-8 rounded-[var(--radius-sm)] border border-white/15 bg-black/25 object-contain p-1"
                    />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] border border-white/15 bg-black/25 text-white/80"
                    >
                      <Palette className="h-4 w-4" />
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {kit.builtIn && <Badge>Starter</Badge>}
                  <Badge variant={kit.watermark?.enabled ? 'warning' : 'success'}>
                    {kit.watermark?.enabled ? 'Watermark ON' : 'Watermark OFF'}
                  </Badge>
                </div>
              </div>

              <div className="flex flex-1 flex-col gap-3 p-3.5">
                <div>
                  <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                    {kit.name}
                  </h3>
                  {kit.description && (
                    <p className="mt-0.5 line-clamp-2 text-xs text-[var(--text-muted)]">
                      {kit.description}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5" aria-label={`${kit.name} color palette`}>
                  {swatches.map((color, idx) => (
                    <span
                      key={`${kit.id}-swatch-${idx}`}
                      title={color}
                      className="h-5 flex-1 rounded-[var(--radius-xs)] border border-white/10"
                      style={{ backgroundColor: color }}
                    />
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                  <Badge variant="neutral">{kit.frameStyle.kind}</Badge>
                  <span className="truncate font-mono">{kit.filenamePattern}</span>
                </div>

                <div className="mt-auto flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5">
                  <Button
                    variant={isActive ? 'secondary' : 'primary'}
                    size="sm"
                    leftIcon={isActive ? <Check className="h-3.5 w-3.5" /> : undefined}
                    onClick={() => handleActivate(kit)}
                  >
                    {isActive ? 'Active' : 'Activate'}
                  </Button>
                  <div className="flex items-center gap-0.5">
                    <IconButton
                      label={kit.builtIn ? `Duplicate ${kit.name} to edit` : `Edit ${kit.name}`}
                      size="sm"
                      icon={<Edit3 className="h-3.5 w-3.5" />}
                      onClick={() =>
                        setEditingDraft(kit.builtIn ? cloneBrandKit(kit) : structuredClone(kit))
                      }
                    />
                    <IconButton
                      label={`Duplicate ${kit.name}`}
                      size="sm"
                      icon={<Copy className="h-3.5 w-3.5" />}
                      onClick={() => handleDuplicate(kit)}
                    />
                    <IconButton
                      label={`Export ${kit.name} JSON`}
                      size="sm"
                      icon={<Download className="h-3.5 w-3.5" />}
                      onClick={() => handleExportJson(kit)}
                    />
                    {!kit.builtIn && (
                      <IconButton
                        label={`Delete ${kit.name}`}
                        variant="danger"
                        size="sm"
                        icon={<Trash2 className="h-3.5 w-3.5" />}
                        onClick={() => setDeleteTarget(kit)}
                      />
                    )}
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {/* Edit / Create Dialog */}
      <Dialog
        open={editingDraft !== null}
        onClose={() => setEditingDraft(null)}
        title={
          editingDraft && kits.some((k) => k.id === editingDraft.id)
            ? `Edit ${editingDraft.name}`
            : 'Create Brand Kit'
        }
        description="Customize colors, typography, frame defaults, annotations, and optional watermark."
        size="lg"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setEditingDraft(null)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={handleSaveDraft}>
              Save Kit
            </Button>
          </>
        }
      >
        {editingDraft && (
          <div className="space-y-3">
            {feedback?.tone === 'error' && (
              <div
                role="alert"
                className="rounded-[var(--radius-md)] border border-[var(--status-error)]/30 bg-[var(--status-error-subtle)] px-3 py-2 text-xs text-[var(--status-error)]"
              >
                {feedback.text}
              </div>
            )}
            <BrandKitEditor
              draft={editingDraft}
              onChange={setEditingDraft}
              onUploadLogo={onUploadLogo}
            />
          </div>
        )}
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Delete Brand Kit"
        description={
          deleteTarget
            ? `Remove "${deleteTarget.name}"? Existing Studio documents will keep their applied styling.`
            : undefined
        }
        size="sm"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" size="sm" onClick={handleConfirmDelete}>
              Delete
            </Button>
          </>
        }
      >
        <p className="text-xs text-[var(--text-secondary)]">
          This removes the kit from your saved list without modifying captured assets or projects.
        </p>
      </Dialog>
    </section>
  );
}
