import React, { useEffect, useMemo, useState } from 'react';
import { sanitizeFilename } from '@/shared/utilities';
import { estimateEncodedBytes } from '@/export/encoders/ImageEncoders';
import { AlertTriangle, Download } from '@/ui/icons';
import { Badge, Button, Dialog, Input, ProgressBar, Select, Slider, Switch } from '@/ui/primitives';
import { formatBytes, type ExportFormatOption } from './studioTypes';

export interface ExportRequestPayload {
  format: ExportFormatOption;
  scale: number;
  quality: number;
  filename: string;
  sanitizedOnly?: boolean;
}

export interface ExportDialogProps {
  open: boolean;
  onClose: () => void;
  defaultFilename: string;
  canvasWidth: number;
  canvasHeight: number;
  defaultFormat: ExportFormatOption;
  defaultQuality?: number;
  defaultScale?: number;
  hasUnsanitizedRedactions?: boolean;
  exporting: boolean;
  progress: number;
  error: string | null;
  onClearError?: () => void;
  onExport: (payload: ExportRequestPayload) => void;
  onCancelExport: () => void;
}

const FORMAT_EXT: Record<ExportFormatOption, string> = {
  png: '.png',
  jpeg: '.jpg',
  webp: '.webp',
  pdf: '.pdf',
  clipboard: '.png',
  psnap: '.psnap',
};

export function ExportDialog({
  open,
  onClose,
  defaultFilename,
  canvasWidth,
  canvasHeight,
  defaultFormat,
  defaultQuality = 92,
  defaultScale = 1,
  hasUnsanitizedRedactions = false,
  exporting,
  progress,
  error,
  onClearError,
  onExport,
  onCancelExport,
}: ExportDialogProps): React.ReactElement {
  const [format, setFormat] = useState<ExportFormatOption>(defaultFormat);
  const [scale, setScale] = useState<number>(defaultScale);
  const [quality, setQuality] = useState<number>(defaultQuality);
  const [filename, setFilename] = useState<string>(defaultFilename);
  const [sanitizedOnly, setSanitizedOnly] = useState<boolean>(false);

  // Sync defaults & clear stale errors every time the dialog opens or doc name changes.
  useEffect(() => {
    if (!open) return;
    setFormat(defaultFormat);
    setScale(defaultScale);
    setQuality(defaultQuality);
    setFilename(defaultFilename);
    setSanitizedOnly(false);
    onClearError?.();
  }, [defaultFilename, defaultFormat, defaultQuality, defaultScale, onClearError, open]);

  const outWidth = Math.round(canvasWidth * scale);
  const outHeight = Math.round(canvasHeight * scale);
  const safeStem = useMemo(
    () => sanitizeFilename(filename, { fallback: 'psnap-export' }),
    [filename],
  );
  const estimatedBytes = useMemo(() => {
    const imgFormat = format === 'jpeg' || format === 'webp' || format === 'pdf' ? format : 'png';
    const base = estimateEncodedBytes(
      outWidth,
      outHeight,
      imgFormat === 'pdf' ? 'jpeg' : imgFormat,
      quality / 100,
      format === 'png' || format === 'clipboard',
    );
    if (format === 'pdf') return Math.round(base + 2048);
    if (format === 'psnap') return Math.round(base * 1.05 + 4096);
    return base;
  }, [format, outHeight, outWidth, quality]);

  const showScale = format !== 'psnap';
  const showQuality = format === 'jpeg' || format === 'webp' || format === 'pdf';
  const showDimensions = format !== 'psnap';

  return (
    <Dialog
      open={open}
      onClose={exporting ? onCancelExport : onClose}
      title="Export Composition"
      description="Rendered locally via the shared P-Snap Canvas engine. Zero cloud uploads."
      size="md"
    >
      <div className="flex flex-col gap-4">
        <div className={showScale ? 'grid grid-cols-2 gap-3' : 'grid grid-cols-1 gap-3'}>
          <Select
            label="Format"
            value={format}
            onChange={(event) => setFormat(event.target.value as ExportFormatOption)}
            options={[
              { value: 'png', label: 'PNG (Lossless + Alpha)' },
              { value: 'jpeg', label: 'JPEG (Compact)' },
              { value: 'webp', label: 'WebP (Balanced)' },
              { value: 'pdf', label: 'PDF 1.4 (Offline)' },
              { value: 'clipboard', label: 'Copy PNG to Clipboard' },
              { value: 'psnap', label: 'Editable .psnap Bundle' },
            ]}
          />

          {showScale && (
            <Select
              label="Scale"
              value={String(scale)}
              onChange={(event) => setScale(Number(event.target.value))}
              options={[
                { value: '1', label: `1× (${canvasWidth}×${canvasHeight})` },
                { value: '2', label: `2× (${canvasWidth * 2}×${canvasHeight * 2})` },
                { value: '3', label: `3× (${canvasWidth * 3}×${canvasHeight * 3})` },
              ]}
            />
          )}
        </div>

        {showQuality && (
          <Slider label="Quality" min={20} max={100} value={quality} onValueChange={setQuality} />
        )}

        {format === 'psnap' && (
          <div className="flex flex-col gap-2">
            {hasUnsanitizedRedactions && (
              <div className="rounded-[var(--radius-sm)] border border-[var(--status-warning)]/40 bg-[var(--status-warning-subtle)] px-3 py-2 text-[11px] text-[var(--text-primary)]">
                <div className="flex items-center gap-1.5 font-medium">
                  <AlertTriangle
                    className="h-3.5 w-3.5 text-[var(--status-warning)]"
                    aria-hidden="true"
                  />
                  Unsanitized redaction layers present
                </div>
                <p className="mt-0.5 text-[10.5px] text-[var(--text-secondary)]">
                  Editable masks preserve original source pixels in .psnap bundles. Run Permanent
                  Sanitize in Privacy Shield before sharing externally.
                </p>
              </div>
            )}
            <Switch
              checked={sanitizedOnly}
              onCheckedChange={setSanitizedOnly}
              label="Refuse unredacted assets (sanitized-only export)"
            />
          </div>
        )}

        {format !== 'clipboard' && (
          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-[var(--text-muted)]">Filename</span>
            <div className="flex items-center gap-2">
              <Input
                aria-label="Export filename"
                value={filename}
                onChange={(event) => setFilename(event.target.value)}
                placeholder="psnap-composition"
                disabled={exporting}
              />
              <Badge variant="neutral" className="shrink-0 font-mono text-[11px]">
                {FORMAT_EXT[format]}
              </Badge>
            </div>
            <span className="text-[10.5px] text-[var(--text-muted)]">
              Output:{' '}
              <code className="font-mono">
                {safeStem}
                {FORMAT_EXT[format]}
              </code>{' '}
              ·{' '}
              <span className="tabular-nums">
                {showDimensions ? `${outWidth}×${outHeight} px · ` : ''}~
                {formatBytes(estimatedBytes)}
              </span>
            </span>
          </div>
        )}

        {format === 'clipboard' && (
          <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
            Copies lossless PNG ({outWidth}×{outHeight} px · ~{formatBytes(estimatedBytes)})
            directly to your system clipboard.
          </p>
        )}

        {exporting && (
          <div className="flex flex-col gap-1.5">
            <ProgressBar value={progress} max={100} label="Export progress" />
            <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
              Encoding {Math.round(progress)}%…
            </span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-[var(--radius-sm)] border border-[var(--status-error)]/40 bg-[var(--status-error-subtle)] px-3 py-2 text-xs text-[var(--text-primary)]"
          >
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
          <Button variant="secondary" onClick={exporting ? onCancelExport : onClose}>
            {exporting ? 'Cancel Export' : 'Close'}
          </Button>
          <Button
            variant="primary"
            disabled={exporting}
            onClick={() =>
              onExport({
                format,
                scale,
                quality: quality / 100,
                filename: safeStem,
                sanitizedOnly: format === 'psnap' ? sanitizedOnly : undefined,
              })
            }
            className="gap-1.5"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            {format === 'clipboard' ? 'Copy Image' : `Export ${format.toUpperCase()}`}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
