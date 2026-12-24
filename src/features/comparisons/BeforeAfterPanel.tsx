import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { StudioDocument } from '@/domain/documents';
import type { PixelDiffResult } from '@/processing/workers/pixelDiff';
import { runPixelDiff } from '@/processing/workers/pixelDiff.worker';
import {
  AlertTriangle,
  Check,
  Columns2,
  Download,
  FlipHorizontal,
  Image,
  Rows2,
  SlidersHorizontal,
} from '@/ui/icons';
import {
  Badge,
  Button,
  EmptyState,
  ProgressBar,
  Select,
  Slider,
  Tabs,
  cn,
  type TabItem,
} from '@/ui/primitives';
import {
  composeComparisonDocument,
  detectDimensionMismatch,
  type AlignmentMode,
  type ComparisonMode,
} from './ComparisonEngine';

export interface ComparisonMediaInput {
  readonly label: string;
  readonly assetId: string;
  readonly width: number;
  readonly height: number;
  readonly url: string;
  readonly rgba?: Uint8ClampedArray;
}

export interface BeforeAfterExportPayload {
  readonly doc: StudioDocument;
  readonly mode: ComparisonMode;
  readonly diffResult: PixelDiffResult | null;
  readonly heatmapAssetId?: string;
}

export interface BeforeAfterPanelProps {
  readonly before?: ComparisonMediaInput | null;
  readonly after?: ComparisonMediaInput | null;
  readonly availableAssets?: ReadonlyArray<ComparisonMediaInput>;
  readonly onSelectBefore?: (asset: ComparisonMediaInput) => void;
  readonly onSelectAfter?: (asset: ComparisonMediaInput) => void;
  readonly onSwap?: () => void;
  readonly initialMode?: ComparisonMode;
  readonly initialAlignment?: AlignmentMode;
  readonly onRegisterHeatmapAsset?: (
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
  ) => Promise<string | null>;
  readonly onExportComparison?: (payload: BeforeAfterExportPayload) => void;
  readonly onExportDocument?: (
    doc: StudioDocument,
    mode: ComparisonMode,
    diffResult: PixelDiffResult | null,
  ) => void;
  readonly compact?: boolean;
  readonly className?: string;
}

const MODE_TABS: ReadonlyArray<TabItem<ComparisonMode>> = [
  { value: 'side-by-side', label: 'Side by Side', icon: <Columns2 className="h-3.5 w-3.5" /> },
  {
    value: 'split-vertical',
    label: 'Split Vertical',
    icon: <FlipHorizontal className="h-3.5 w-3.5" />,
  },
  { value: 'split-horizontal', label: 'Split Horizontal', icon: <Rows2 className="h-3.5 w-3.5" /> },
  {
    value: 'opacity-overlay',
    label: 'Opacity',
    icon: <SlidersHorizontal className="h-3.5 w-3.5" />,
  },
  { value: 'pixel-diff', label: 'Pixel Diff', icon: <Image className="h-3.5 w-3.5" /> },
];

const ALIGNMENT_OPTIONS: ReadonlyArray<{ value: AlignmentMode; label: string }> = [
  { value: 'top-left', label: 'Top-left (1:1 pixels)' },
  { value: 'center', label: 'Center aligned' },
  { value: 'scale-to-fit', label: 'Scale to fit' },
];

async function decodeImageRgba(media: ComparisonMediaInput): Promise<{
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}> {
  if (media.rgba) {
    return { rgba: media.rgba, width: media.width, height: media.height };
  }
  const img = new window.Image();
  img.crossOrigin = 'anonymous';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error(`Unable to decode image "${media.label}".`));
    img.src = media.url;
  });
  const width = img.naturalWidth || media.width;
  const height = img.naturalHeight || media.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('2D canvas context unavailable for pixel diff.');
    }
    ctx.drawImage(img, 0, 0, width, height);
    const data = ctx.getImageData(0, 0, width, height);
    return { rgba: data.data, width, height };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function getAlignmentStyle(alignment: AlignmentMode): {
  objectFit: 'contain' | 'none';
  objectPosition: 'left top' | 'center';
} {
  if (alignment === 'top-left') return { objectFit: 'none', objectPosition: 'left top' };
  if (alignment === 'center') return { objectFit: 'none', objectPosition: 'center' };
  return { objectFit: 'contain', objectPosition: 'center' };
}

export function BeforeAfterPanel({
  before,
  after,
  availableAssets,
  onSelectBefore,
  onSelectAfter,
  onSwap,
  initialMode = 'split-vertical',
  initialAlignment = 'scale-to-fit',
  onRegisterHeatmapAsset,
  onExportComparison,
  onExportDocument,
  compact = false,
  className,
}: BeforeAfterPanelProps) {
  const [mode, setMode] = useState<ComparisonMode>(initialMode);
  const [alignment, setAlignment] = useState<AlignmentMode>(initialAlignment);
  const [splitPercent, setSplitPercent] = useState(50);
  const [overlayOpacity, setOverlayOpacity] = useState(50);
  const [threshold, setThreshold] = useState(0);
  const [diffResult, setDiffResult] = useState<PixelDiffResult | null>(null);
  const [diffStatus, setDiffStatus] = useState<'idle' | 'running' | 'done' | 'error'>('idle');
  const [diffError, setDiffError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [dragging, setDragging] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const heatmapCanvasRef = useRef<HTMLCanvasElement>(null);

  const mismatch = useMemo(
    () => (before && after ? detectDimensionMismatch(before, after) : null),
    [before, after],
  );

  // Run worker-backed pixel diff when Pixel Diff mode is active or threshold changes.
  useEffect(() => {
    if (mode !== 'pixel-diff' || !before || !after) return;

    const controller = new AbortController();
    setDiffStatus('running');
    setDiffError(null);

    void (async () => {
      try {
        const [imgA, imgB] = await Promise.all([decodeImageRgba(before), decodeImageRgba(after)]);
        if (controller.signal.aborted) return;
        const result = await runPixelDiff(
          {
            a: imgA.rgba,
            widthA: imgA.width,
            heightA: imgA.height,
            b: imgB.rgba,
            widthB: imgB.width,
            heightB: imgB.height,
          },
          {
            exact: threshold === 0,
            threshold: threshold / 100,
            generateHeatmap: true,
            signal: controller.signal,
          },
        );
        if (controller.signal.aborted) return;
        setDiffResult(result);
        setDiffStatus('done');
      } catch (err) {
        if (controller.signal.aborted) return;
        setDiffStatus('error');
        setDiffError(err instanceof Error ? err.message : 'Pixel diff failed.');
      }
    })();

    return () => controller.abort();
  }, [mode, before, after, threshold]);

  // Paint heatmap RGBA buffer onto canvas whenever diffResult updates.
  useEffect(() => {
    if (mode !== 'pixel-diff' || !diffResult?.heatmapRgba || !heatmapCanvasRef.current) return;
    const canvas = heatmapCanvasRef.current;
    canvas.width = diffResult.width;
    canvas.height = diffResult.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const copy = new Uint8ClampedArray(diffResult.heatmapRgba.length);
    copy.set(diffResult.heatmapRgba);
    ctx.putImageData(new ImageData(copy, diffResult.width, diffResult.height), 0, 0);
  }, [mode, diffResult]);

  const updateSplitFromClientPoint = useCallback(
    (clientX: number, clientY: number) => {
      const el = stageRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const raw =
        mode === 'split-horizontal'
          ? ((clientY - rect.top) / rect.height) * 100
          : ((clientX - rect.left) / rect.width) * 100;
      setSplitPercent(Math.round(Math.max(0, Math.min(100, raw))));
    },
    [mode],
  );

  const handleSliderKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 1;
    let next: number | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = splitPercent - step;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = splitPercent + step;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = 100;
    if (next !== null) {
      event.preventDefault();
      setSplitPercent(Math.max(0, Math.min(100, next)));
    }
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (mode !== 'split-vertical' && mode !== 'split-horizontal') return;
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    updateSplitFromClientPoint(event.clientX, event.clientY);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    updateSplitFromClientPoint(event.clientX, event.clientY);
  };

  const handlePointerUp = () => setDragging(false);

  const canExport = Boolean(onExportComparison || onExportDocument);

  const handleExport = async () => {
    if (!before || !after || !canExport || exporting) return;
    setExporting(true);
    try {
      let heatmapAssetId: string | undefined;
      if (mode === 'pixel-diff' && diffResult?.heatmapRgba && onRegisterHeatmapAsset) {
        const registered = await onRegisterHeatmapAsset(
          diffResult.heatmapRgba,
          diffResult.width,
          diffResult.height,
        );
        if (registered) heatmapAssetId = registered;
      }

      const doc = composeComparisonDocument({
        mode,
        alignment,
        before,
        after,
        splitPercent,
        overlayOpacity: overlayOpacity / 100,
        heatmapAssetId,
        diffSummary: diffResult ?? undefined,
      });

      if (onExportComparison) {
        onExportComparison({ doc, mode, diffResult, heatmapAssetId });
      }
      onExportDocument?.(doc, mode, diffResult);
    } catch (err) {
      setDiffError(err instanceof Error ? err.message : 'Failed to export comparison.');
    } finally {
      setExporting(false);
    }
  };

  const assetOptions = useMemo(
    () =>
      (availableAssets ?? []).map((asset) => ({
        value: asset.assetId,
        label: `${asset.label} (${asset.width}×${asset.height})`,
      })),
    [availableAssets],
  );

  const renderAssetPickerBar = () => {
    if (!assetOptions.length && !onSwap) return null;
    return (
      <div className="flex flex-wrap items-end gap-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/40 p-2.5">
        {assetOptions.length > 0 && (
          <>
            <div className="min-w-[140px] flex-1">
              <Select
                label="Before"
                value={before?.assetId ?? ''}
                placeholder="Select image"
                options={assetOptions}
                onChange={(e) => {
                  const found = availableAssets?.find((a) => a.assetId === e.target.value);
                  if (found) onSelectBefore?.(found);
                }}
              />
            </div>
            <div className="min-w-[140px] flex-1">
              <Select
                label="After"
                value={after?.assetId ?? ''}
                placeholder="Select image"
                options={assetOptions}
                onChange={(e) => {
                  const found = availableAssets?.find((a) => a.assetId === e.target.value);
                  if (found) onSelectAfter?.(found);
                }}
              />
            </div>
          </>
        )}
        {onSwap && (
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<FlipHorizontal className="h-3.5 w-3.5" />}
            disabled={!before && !after}
            onClick={onSwap}
          >
            Swap
          </Button>
        )}
      </div>
    );
  };

  if (!before || !after) {
    return (
      <section
        className={cn('space-y-3', !compact && 'p-4', className)}
        aria-label="Before and After Comparison"
      >
        {renderAssetPickerBar()}
        <EmptyState
          icon={<Columns2 className="h-5 w-5" />}
          title="Select two captures to compare"
          description="Choose a Before and After screenshot from Studio or Library to inspect side-by-side, split slider, opacity overlay, or pixel diff."
        />
      </section>
    );
  }

  const alignCss = getAlignmentStyle(alignment);

  return (
    <section
      aria-label="Before and After Comparison"
      className={cn(
        'flex flex-col text-[var(--text-primary)]',
        compact
          ? 'gap-3.5'
          : 'gap-4 rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-panel)] p-5',
        className,
      )}
    >
      <header className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          {!compact && (
            <h2 className="text-base font-semibold tracking-tight">Before &amp; After</h2>
          )}
          <p className={cn('text-xs text-[var(--text-muted)]', !compact && 'mt-0.5')}>
            {before.label} ({before.width}×{before.height}) vs {after.label} ({after.width}×
            {after.height})
          </p>
        </div>
        <Button
          variant="primary"
          size="sm"
          loading={exporting}
          leftIcon={<Download className="h-3.5 w-3.5" />}
          disabled={!canExport || exporting}
          onClick={() => void handleExport()}
        >
          Export Static Comparison
        </Button>
      </header>

      {renderAssetPickerBar()}

      {mismatch?.mismatch && mismatch.message && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--status-warning)]/30 bg-[var(--status-warning-subtle)] p-3 text-xs text-[var(--text-primary)]"
        >
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]"
            aria-hidden="true"
          />
          <span>{mismatch.message}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          items={MODE_TABS}
          value={mode}
          onValueChange={setMode}
          ariaLabel="Comparison view mode"
          size="sm"
        />
        <div className="w-48">
          <Select
            aria-label="Alignment mode"
            value={alignment}
            onChange={(e) => setAlignment(e.target.value as AlignmentMode)}
            options={ALIGNMENT_OPTIONS}
          />
        </div>
      </div>

      {/* Interactive Viewer Stage */}
      {mode === 'side-by-side' && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {[before, after].map((item, idx) => (
            <figure
              key={`${item.assetId}-${idx}`}
              className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-canvas)]"
            >
              <figcaption className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)]/60 px-3 py-1.5 text-xs">
                <span className="font-medium text-[var(--text-primary)]">{item.label}</span>
                <span className="tabular-nums text-[var(--text-muted)]">
                  {item.width}×{item.height}
                </span>
              </figcaption>
              <div className="flex h-72 items-center justify-center overflow-auto p-2">
                <img
                  src={item.url}
                  alt={item.label}
                  className="max-h-full max-w-full"
                  style={alignCss}
                />
              </div>
            </figure>
          ))}
        </div>
      )}

      {(mode === 'split-vertical' || mode === 'split-horizontal') && (
        <div className="space-y-2">
          <div
            ref={stageRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="relative h-80 w-full select-none overflow-hidden rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-canvas)] touch-none"
          >
            {/* Before base layer */}
            <img
              src={before.url}
              alt={before.label}
              draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full"
              style={alignCss}
            />
            {/* After clipped layer */}
            <img
              src={after.url}
              alt={after.label}
              draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full"
              style={{
                ...alignCss,
                clipPath:
                  mode === 'split-vertical'
                    ? `inset(0 0 0 ${splitPercent}%)`
                    : `inset(${splitPercent}% 0 0 0)`,
              }}
            />
            {/* Accessible draggable divider */}
            <div
              role="slider"
              tabIndex={0}
              aria-label={
                mode === 'split-vertical' ? 'Vertical split position' : 'Horizontal split position'
              }
              aria-orientation={mode === 'split-vertical' ? 'horizontal' : 'vertical'}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={splitPercent}
              aria-valuetext={`${splitPercent}%`}
              onKeyDown={handleSliderKeyDown}
              className={cn(
                'absolute z-10 bg-[var(--accent-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--halo)]',
                mode === 'split-vertical'
                  ? 'top-0 bottom-0 w-0.5 -translate-x-1/2 cursor-ew-resize'
                  : 'left-0 right-0 h-0.5 -translate-y-1/2 cursor-ns-resize',
              )}
              style={
                mode === 'split-vertical'
                  ? { left: `${splitPercent}%` }
                  : { top: `${splitPercent}%` }
              }
            >
              <span
                aria-hidden="true"
                className="absolute top-1/2 left-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--accent-contrast)] bg-[var(--accent-primary)] text-[var(--accent-contrast)] shadow-[var(--shadow-md)]"
              >
                {mode === 'split-vertical' ? (
                  <FlipHorizontal className="h-3.5 w-3.5" />
                ) : (
                  <Rows2 className="h-3.5 w-3.5" />
                )}
              </span>
            </div>
            <Badge className="pointer-events-none absolute top-2.5 left-2.5">{before.label}</Badge>
            <Badge variant="accent" className="pointer-events-none absolute top-2.5 right-2.5">
              {after.label}
            </Badge>
          </div>
          <p className="text-xs text-[var(--text-muted)]">
            Drag handle or focus divider and press Arrow keys (Shift for 10% steps). Current split:{' '}
            <span className="tabular-nums font-medium text-[var(--text-primary)]">
              {splitPercent}%
            </span>
            .
          </p>
        </div>
      )}

      {mode === 'opacity-overlay' && (
        <div className="space-y-3">
          <div className="relative h-80 w-full overflow-hidden rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-canvas)]">
            <img
              src={before.url}
              alt={before.label}
              className="pointer-events-none absolute inset-0 h-full w-full"
              style={alignCss}
            />
            <img
              src={after.url}
              alt={after.label}
              className="pointer-events-none absolute inset-0 h-full w-full"
              style={{ ...alignCss, opacity: overlayOpacity / 100 }}
            />
          </div>
          <Slider
            label={`After overlay opacity (${after.label})`}
            value={overlayOpacity}
            onValueChange={setOverlayOpacity}
            min={0}
            max={100}
            unit="%"
          />
        </div>
      )}

      {mode === 'pixel-diff' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-4">
            <div className="min-w-[200px] flex-1">
              <Slider
                label="Perceptual threshold (0 = exact RGBA)"
                value={threshold}
                onValueChange={setThreshold}
                min={0}
                max={25}
                step={1}
                unit="%"
              />
            </div>
            <div aria-live="polite" className="flex flex-wrap items-center gap-2 text-xs">
              {diffResult && diffStatus === 'done' && (
                <>
                  <Badge variant={diffResult.exactMatch ? 'success' : 'warning'}>
                    {diffResult.exactMatch ? (
                      <>
                        <Check className="h-3 w-3" aria-hidden="true" /> Exact match
                      </>
                    ) : (
                      `${diffResult.diffPercent.toFixed(2)}% different`
                    )}
                  </Badge>
                  <span className="tabular-nums text-[var(--text-secondary)]">
                    {diffResult.diffPixels.toLocaleString()} /{' '}
                    {diffResult.totalPixels.toLocaleString()} px
                  </span>
                  {diffResult.boundingBox && (
                    <span className="tabular-nums text-[var(--text-muted)]">
                      BBox {diffResult.boundingBox.x},{diffResult.boundingBox.y} (
                      {diffResult.boundingBox.width}×{diffResult.boundingBox.height})
                    </span>
                  )}
                </>
              )}
            </div>
          </div>

          {diffStatus === 'running' && <ProgressBar label="Computing pixel diff in worker…" />}

          {diffError && (
            <div
              role="alert"
              className="rounded-[var(--radius-md)] border border-[var(--status-error)]/30 bg-[var(--status-error-subtle)] p-3 text-xs text-[var(--status-error)]"
            >
              {diffError}
            </div>
          )}

          <div className="flex h-80 items-center justify-center overflow-auto rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-canvas)] p-2">
            <canvas
              ref={heatmapCanvasRef}
              aria-label="Pixel difference heatmap"
              className="max-h-full max-w-full object-contain"
            />
          </div>
        </div>
      )}
    </section>
  );
}
