import { useState, type DragEvent } from 'react';
import type { ExportImageFormat, StepItem, StepSession } from '@/domain/recipes';
import {
  AlertCircle,
  Archive,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  FileImage,
  FileText,
  GripVertical,
  Image,
  Layers,
  ListOrdered,
  Trash2,
} from '@/ui/icons';
import {
  Badge,
  Button,
  EmptyState,
  IconButton,
  Input,
  ProgressBar,
  Select,
  Textarea,
  type SelectOption,
} from '@/ui/primitives';
import type { StepCombinedLayout, StepExportProgress, StepGuideExportKind } from './StepExporter';
import { getStepDisplayNumber } from './StepSessionController';

export interface StepBuilderExportRequest {
  kind: StepGuideExportKind;
  imageFormat: ExportImageFormat;
  layout: StepCombinedLayout;
}

export interface StepBuilderPanelProps {
  session: StepSession;
  thumbnailUrls?: Readonly<Record<string, string>>;
  onUpdateSessionMeta: (patch: { title?: string; description?: string }) => void;
  onCaptureNextStep: () => Promise<void> | void;
  onAddCurrentCanvas?: () => Promise<void> | void;
  onUpdateStep: (stepId: string, patch: { title?: string; caption?: string }) => void;
  onReorderStep: (fromIndex: number, toIndex: number) => void;
  onRemoveStep: (stepId: string) => void;
  onAnnotateStep?: (step: StepItem) => void;
  onExportGuide: (request: StepBuilderExportRequest) => Promise<void> | void;
  onCancelExport?: () => void;
  isCapturing?: boolean;
  isExporting?: boolean;
  exportProgress?: StepExportProgress | null;
  exportError?: string | null;
  exportSuccessMessage?: string | null;
  compact?: boolean;
  className?: string;
}

const EXPORT_KIND_OPTIONS: readonly SelectOption<StepGuideExportKind>[] = [
  { value: 'markdown', label: 'Markdown + assets ZIP' },
  { value: 'pdf', label: 'Multi-page PDF' },
  { value: 'combined', label: 'Combined guide image' },
  { value: 'individual', label: 'Individual numbered images' },
];

const IMAGE_FORMAT_OPTIONS: readonly SelectOption<ExportImageFormat>[] = [
  { value: 'png', label: 'PNG' },
  { value: 'jpeg', label: 'JPEG' },
  { value: 'webp', label: 'WebP' },
];

const LAYOUT_OPTIONS: readonly SelectOption<StepCombinedLayout>[] = [
  { value: 'vertical', label: 'Vertical stack' },
  { value: 'grid-2', label: '2-column grid' },
];

function getExportIcon(kind: StepGuideExportKind) {
  switch (kind) {
    case 'markdown':
      return <Archive className="h-3.5 w-3.5" />;
    case 'pdf':
      return <FileText className="h-3.5 w-3.5" />;
    case 'combined':
      return <FileImage className="h-3.5 w-3.5" />;
    case 'individual':
      return <Download className="h-3.5 w-3.5" />;
  }
}

export function StepBuilderPanel({
  session,
  thumbnailUrls,
  onUpdateSessionMeta,
  onCaptureNextStep,
  onAddCurrentCanvas,
  onUpdateStep,
  onReorderStep,
  onRemoveStep,
  onAnnotateStep,
  onExportGuide,
  onCancelExport,
  isCapturing = false,
  isExporting = false,
  exportProgress = null,
  exportError = null,
  exportSuccessMessage = null,
  compact = false,
  className,
}: StepBuilderPanelProps) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [exportKind, setExportKind] = useState<StepGuideExportKind>('markdown');
  const [imageFormat, setImageFormat] = useState<ExportImageFormat>('png');
  const [layout, setLayout] = useState<StepCombinedLayout>('vertical');

  const handleDragStart = (index: number, event: DragEvent<HTMLLIElement>): void => {
    setDragIndex(index);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(index));
  };

  const handleDragOver = (index: number, event: DragEvent<HTMLLIElement>): void => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dropIndex !== index) {
      setDropIndex(index);
    }
  };

  const handleDrop = (index: number, event: DragEvent<HTMLLIElement>): void => {
    event.preventDefault();
    const raw = event.dataTransfer.getData('text/plain');
    const sourceIndex = dragIndex !== null ? dragIndex : Number(raw);
    if (Number.isInteger(sourceIndex) && sourceIndex >= 0 && sourceIndex !== index) {
      onReorderStep(sourceIndex, index);
    }
    setDragIndex(null);
    setDropIndex(null);
  };

  const handleDragEnd = (): void => {
    setDragIndex(null);
    setDropIndex(null);
  };

  const handleExport = (): void => {
    void onExportGuide({ kind: exportKind, imageFormat, layout });
  };

  return (
    <section
      aria-label="Step Builder"
      className={`flex h-full flex-col ${compact ? 'gap-2.5' : 'gap-3'} text-[var(--text-primary)] ${className ?? ''}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {!compact && (
            <>
              <ListOrdered className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
              <h2 className="text-sm font-semibold">Step Builder</h2>
            </>
          )}
          <Badge variant="neutral">{session.steps.length} steps</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {onAddCurrentCanvas && (
            <Button
              size="sm"
              variant="secondary"
              leftIcon={<Layers className="h-3.5 w-3.5" />}
              onClick={() => void onAddCurrentCanvas()}
            >
              {compact ? 'Add Canvas' : 'Add Current Studio Canvas'}
            </Button>
          )}
          <Button
            size="sm"
            variant="primary"
            loading={isCapturing}
            leftIcon={<Camera className="h-3.5 w-3.5" />}
            onClick={() => void onCaptureNextStep()}
          >
            Capture Next Step
          </Button>
        </div>
      </div>

      <div
        className={
          compact
            ? 'grid grid-cols-1 gap-2 border-b border-[var(--border-subtle)] pb-2.5'
            : 'grid grid-cols-1 gap-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3'
        }
      >
        <Input
          label="Guide title"
          value={session.title}
          maxLength={160}
          onChange={(event) => onUpdateSessionMeta({ title: event.target.value })}
        />
        <Input
          label="Summary (optional)"
          value={session.description ?? ''}
          maxLength={600}
          placeholder="Short introduction included in Markdown and combined exports"
          onChange={(event) => onUpdateSessionMeta({ description: event.target.value })}
        />
      </div>

      {session.steps.length === 0 ? (
        <EmptyState
          icon={<ListOrdered className="h-5 w-5" />}
          title="Build a step-by-step guide"
          description="Capture screenshots in sequence. Steps auto-number, reorder cleanly, and export to PNG/JPEG/WebP, combined sheet, offline PDF, or Markdown ZIP."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button
                size="sm"
                variant="primary"
                loading={isCapturing}
                leftIcon={<Camera className="h-3.5 w-3.5" />}
                onClick={() => void onCaptureNextStep()}
              >
                Capture Step 1
              </Button>
              {onAddCurrentCanvas && (
                <Button
                  size="sm"
                  variant="secondary"
                  leftIcon={<Layers className="h-3.5 w-3.5" />}
                  onClick={() => void onAddCurrentCanvas()}
                >
                  Add Current Studio Canvas
                </Button>
              )}
            </div>
          }
        />
      ) : (
        <ol
          aria-label="Guide steps"
          className="flex flex-1 flex-col gap-2.5 overflow-y-auto pr-0.5"
        >
          {session.steps.map((step, index) => {
            const displayNumber = getStepDisplayNumber(step);
            const thumbUrl =
              (step.thumbnailId && thumbnailUrls?.[step.thumbnailId]) ||
              thumbnailUrls?.[step.assetId] ||
              thumbnailUrls?.[step.id];
            const isDropTarget = dropIndex === index && dragIndex !== index;
            const isDragging = dragIndex === index;

            return (
              <li
                key={step.id}
                draggable
                onDragStart={(event) => handleDragStart(index, event)}
                onDragOver={(event) => handleDragOver(index, event)}
                onDrop={(event) => handleDrop(index, event)}
                onDragEnd={handleDragEnd}
                className={`rounded-[var(--radius-md)] border bg-[var(--surface-panel)] p-3 transition-colors ${
                  isDropTarget
                    ? 'border-[var(--halo)] bg-[var(--accent-subtle)]'
                    : 'border-[var(--border-default)]'
                } ${isDragging ? 'opacity-60' : ''}`}
              >
                <div className="flex items-start gap-2.5">
                  <div className="flex flex-col items-center gap-1 pt-0.5">
                    <span
                      aria-hidden="true"
                      className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-primary)] text-xs font-bold tabular-nums text-[var(--accent-contrast)]"
                    >
                      {displayNumber}
                    </span>
                    <span
                      title="Drag to reorder"
                      aria-hidden="true"
                      className="cursor-grab text-[var(--text-muted)] active:cursor-grabbing"
                    >
                      <GripVertical className="h-3.5 w-3.5" />
                    </span>
                  </div>

                  <div className="h-16 w-24 shrink-0 overflow-hidden rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)]">
                    {thumbUrl ? (
                      <img
                        src={thumbUrl}
                        alt={`Step ${displayNumber}: ${step.title}`}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[var(--text-muted)]">
                        <Image className="h-4 w-4" aria-hidden="true" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex items-center gap-2">
                      <Input
                        aria-label={`Step ${displayNumber} title`}
                        value={step.title}
                        maxLength={160}
                        onChange={(event) => onUpdateStep(step.id, { title: event.target.value })}
                      />
                      {step.annotationsCount > 0 && (
                        <Badge variant="accent">{step.annotationsCount}</Badge>
                      )}
                    </div>
                    <Textarea
                      aria-label={`Step ${displayNumber} caption`}
                      placeholder="Add instructions or context for this step…"
                      rows={2}
                      maxLength={1000}
                      value={step.caption}
                      onChange={(event) => onUpdateStep(step.id, { caption: event.target.value })}
                    />
                  </div>
                </div>

                <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2">
                  <div className="flex items-center gap-0.5">
                    <IconButton
                      size="sm"
                      label={`Move step ${displayNumber} up`}
                      disabled={index === 0}
                      icon={<ChevronUp className="h-3.5 w-3.5" />}
                      onClick={() => onReorderStep(index, index - 1)}
                    />
                    <IconButton
                      size="sm"
                      label={`Move step ${displayNumber} down`}
                      disabled={index === session.steps.length - 1}
                      icon={<ChevronDown className="h-3.5 w-3.5" />}
                      onClick={() => onReorderStep(index, index + 1)}
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    {onAnnotateStep && (
                      <Button
                        size="sm"
                        variant="ghost"
                        leftIcon={<Edit3 className="h-3.5 w-3.5" />}
                        onClick={() => onAnnotateStep(step)}
                      >
                        Annotate
                      </Button>
                    )}
                    <IconButton
                      size="sm"
                      variant="danger"
                      label={`Remove step ${displayNumber}`}
                      icon={<Trash2 className="h-3.5 w-3.5" />}
                      onClick={() => onRemoveStep(step.id)}
                    />
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <div
        className={
          compact
            ? 'space-y-2.5 border-t border-[var(--border-subtle)] pt-2.5'
            : 'space-y-2.5 rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-panel)] p-3'
        }
      >
        <div className={`grid grid-cols-1 gap-2 ${compact ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
          <Select
            label="Export format"
            options={EXPORT_KIND_OPTIONS}
            value={exportKind}
            onChange={(event) => setExportKind(event.target.value as StepGuideExportKind)}
          />
          {exportKind !== 'pdf' && (
            <Select
              label="Image format"
              options={IMAGE_FORMAT_OPTIONS}
              value={imageFormat}
              onChange={(event) => setImageFormat(event.target.value as ExportImageFormat)}
            />
          )}
          {exportKind === 'combined' && (
            <Select
              label="Guide layout"
              options={LAYOUT_OPTIONS}
              value={layout}
              onChange={(event) => setLayout(event.target.value as StepCombinedLayout)}
            />
          )}
        </div>

        {isExporting && exportProgress && (
          <div role="status" aria-live="polite" className="space-y-2">
            <ProgressBar
              label={exportProgress.phase}
              value={Math.round(exportProgress.fraction * 100)}
              max={100}
              showPercent
            />
            {onCancelExport && (
              <Button size="sm" variant="danger" onClick={onCancelExport}>
                Cancel export
              </Button>
            )}
          </div>
        )}

        {exportError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[var(--radius-sm)] border border-[var(--status-error)]/40 bg-[var(--status-error-subtle)] px-2.5 py-1.5 text-xs text-[var(--status-error)]"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{exportError}</span>
          </div>
        )}

        {exportSuccessMessage && !isExporting && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--status-success)]/30 bg-[var(--status-success-subtle)] px-2.5 py-1.5 text-xs text-[var(--status-success)]"
          >
            <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{exportSuccessMessage}</span>
          </div>
        )}

        <Button
          fullWidth
          variant="primary"
          loading={isExporting}
          disabled={session.steps.length === 0 || isExporting}
          leftIcon={getExportIcon(exportKind)}
          onClick={handleExport}
        >
          Export Guide
        </Button>
      </div>
    </section>
  );
}
