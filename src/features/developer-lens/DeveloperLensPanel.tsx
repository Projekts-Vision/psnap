import { useEffect, useMemo, useRef, useState } from 'react';
import type { StudioLayer } from '@/domain/documents';
import { Check, Code2, Copy, Crosshair, Layers } from '@/ui/icons';
import { Badge, Button, EmptyState, type BadgeVariant } from '@/ui/primitives';
import {
  computeContrastRatio,
  formatCssSnippet,
  formatLineHeight,
  formatSpecLayers,
  normalizeColorToHex,
} from './StyleSpecFormatter';
import {
  DEFAULT_DEV_LENS_SELECTION,
  type DevLensSpecSelection,
  type ElementStyleMetrics,
} from './types';

export interface DeveloperLensPanelProps {
  metrics: ElementStyleMetrics | null;
  onRenderLayers?: (layers: StudioLayer[]) => void;
  onCopyCss?: (css: string) => void | Promise<void>;
  onInspectTab?: () => void;
  isInspecting?: boolean;
  /** Removes outer panel chrome and duplicate heading when mounted inside Studio's drawer. */
  compact?: boolean;
  className?: string;
}

const SPEC_TOGGLES: ReadonlyArray<{ key: keyof DevLensSpecSelection; label: string }> = [
  { key: 'dimensions', label: 'Dimensions' },
  { key: 'spacing', label: 'Spacing' },
  { key: 'border', label: 'Border & Radius' },
  { key: 'typography', label: 'Typography' },
  { key: 'colors', label: 'Colors' },
  { key: 'contrast', label: 'WCAG Contrast' },
];

function contrastBadgeVariant(level: 'AAA' | 'AA' | 'AA Large' | 'Fail'): BadgeVariant {
  if (level === 'AAA' || level === 'AA') return 'success';
  if (level === 'AA Large') return 'warning';
  return 'error';
}

function roundNum(value: number): number {
  return Math.round(value * 10) / 10;
}

function BoxModelDiagram({ metrics }: { metrics: ElementStyleMetrics }) {
  const { margin, borderWidth, padding, rect } = metrics;
  const dimText = `${roundNum(rect.width)} × ${roundNum(rect.height)}`;

  return (
    <svg
      viewBox="0 0 280 156"
      role="img"
      aria-label={`Box model: ${dimText} pixels`}
      className="w-full rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-app)]"
    >
      {/* Margin box */}
      <rect
        x="8"
        y="8"
        width="264"
        height="140"
        rx="6"
        fill="rgba(251, 191, 36, 0.08)"
        stroke="rgba(251, 191, 36, 0.45)"
        strokeDasharray="3 2"
      />
      <text x="16" y="21" fill="var(--text-muted)" fontSize="9" fontFamily="var(--font-mono)">
        margin
      </text>
      <text
        x="140"
        y="22"
        textAnchor="middle"
        fill="var(--text-secondary)"
        fontSize="10"
        fontFamily="var(--font-mono)"
      >
        {roundNum(margin.top)}
      </text>
      <text
        x="140"
        y="142"
        textAnchor="middle"
        fill="var(--text-secondary)"
        fontSize="10"
        fontFamily="var(--font-mono)"
      >
        {roundNum(margin.bottom)}
      </text>
      <text
        x="20"
        y="81"
        textAnchor="middle"
        fill="var(--text-secondary)"
        fontSize="10"
        fontFamily="var(--font-mono)"
      >
        {roundNum(margin.left)}
      </text>
      <text
        x="260"
        y="81"
        textAnchor="middle"
        fill="var(--text-secondary)"
        fontSize="10"
        fontFamily="var(--font-mono)"
      >
        {roundNum(margin.right)}
      </text>

      {/* Border box */}
      <rect
        x="34"
        y="28"
        width="212"
        height="100"
        rx="5"
        fill="rgba(185, 166, 255, 0.08)"
        stroke="rgba(185, 166, 255, 0.55)"
      />
      <text x="41" y="40" fill="var(--text-muted)" fontSize="9" fontFamily="var(--font-mono)">
        border
      </text>
      <text
        x="140"
        y="41"
        textAnchor="middle"
        fill="var(--text-secondary)"
        fontSize="9"
        fontFamily="var(--font-mono)"
      >
        {roundNum(borderWidth.top)}
      </text>
      <text
        x="140"
        y="123"
        textAnchor="middle"
        fill="var(--text-secondary)"
        fontSize="9"
        fontFamily="var(--font-mono)"
      >
        {roundNum(borderWidth.bottom)}
      </text>

      {/* Padding box */}
      <rect
        x="58"
        y="46"
        width="164"
        height="64"
        rx="4"
        fill="rgba(52, 211, 153, 0.09)"
        stroke="rgba(52, 211, 153, 0.5)"
      />
      <text x="64" y="57" fill="var(--text-muted)" fontSize="8.5" fontFamily="var(--font-mono)">
        padding
      </text>
      <text
        x="140"
        y="58"
        textAnchor="middle"
        fill="var(--text-secondary)"
        fontSize="9.5"
        fontFamily="var(--font-mono)"
      >
        {roundNum(padding.top)}
      </text>
      <text
        x="140"
        y="105"
        textAnchor="middle"
        fill="var(--text-secondary)"
        fontSize="9.5"
        fontFamily="var(--font-mono)"
      >
        {roundNum(padding.bottom)}
      </text>
      <text
        x="72"
        y="81"
        textAnchor="middle"
        fill="var(--text-secondary)"
        fontSize="9.5"
        fontFamily="var(--font-mono)"
      >
        {roundNum(padding.left)}
      </text>
      <text
        x="208"
        y="81"
        textAnchor="middle"
        fill="var(--text-secondary)"
        fontSize="9.5"
        fontFamily="var(--font-mono)"
      >
        {roundNum(padding.right)}
      </text>

      {/* Content core */}
      <rect
        x="86"
        y="63"
        width="108"
        height="30"
        rx="3"
        fill="var(--surface-elevated)"
        stroke="var(--accent-primary)"
        strokeWidth="1.25"
      />
      <text
        x="140"
        y="82"
        textAnchor="middle"
        fill="var(--text-primary)"
        fontSize="11"
        fontWeight="600"
        fontFamily="var(--font-mono)"
      >
        {dimText}
      </text>
    </svg>
  );
}

export function DeveloperLensPanel({
  metrics,
  onRenderLayers,
  onCopyCss,
  onInspectTab,
  isInspecting = false,
  compact = false,
  className = '',
}: DeveloperLensPanelProps) {
  const [selection, setSelection] = useState<DevLensSpecSelection>(DEFAULT_DEV_LENS_SELECTION);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const contrast = useMemo(
    () => (metrics ? computeContrastRatio(metrics.color, metrics.backgroundColor) : null),
    [metrics],
  );

  const cssSnippet = useMemo(
    () => (metrics ? formatCssSnippet(metrics, selection) : ''),
    [metrics, selection],
  );

  const toggleSpec = (key: keyof DevLensSpecSelection) => {
    setSelection((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleCopy = async () => {
    if (!cssSnippet) return;
    if (onCopyCss) {
      await onCopyCss(cssSnippet);
    } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(cssSnippet);
    }
    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1800);
  };

  const handleRenderOnCanvas = () => {
    if (!metrics || !onRenderLayers) return;
    const layers = formatSpecLayers(metrics, selection);
    onRenderLayers(layers);
  };

  if (!metrics || !contrast) {
    return (
      <section
        aria-label="Developer Lens"
        className={`flex h-full flex-col text-[var(--text-primary)] ${
          compact ? '' : 'bg-[var(--surface-panel)] p-4'
        } ${className}`}
      >
        {!compact && (
          <div className="mb-4 flex items-center gap-2">
            <Code2 className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
            <h2 className="text-sm font-semibold">Developer Lens</h2>
          </div>
        )}
        <EmptyState
          icon={<Code2 className="h-5 w-5" />}
          title="No element inspected"
          description="Pick an element on your tab to inspect spacing, typography, colors, WCAG contrast, and copy-ready CSS."
          action={
            onInspectTab ? (
              <Button
                size="sm"
                variant="primary"
                loading={isInspecting}
                leftIcon={<Crosshair className="h-3.5 w-3.5" />}
                onClick={onInspectTab}
              >
                Inspect Element on Tab
              </Button>
            ) : undefined
          }
        />
      </section>
    );
  }

  const fgHex = normalizeColorToHex(metrics.color);
  const bgHex = normalizeColorToHex(metrics.backgroundColor);

  return (
    <section
      aria-label="Developer Lens"
      className={`flex h-full flex-col overflow-y-auto text-[var(--text-primary)] ${
        compact ? 'gap-3' : 'gap-4 bg-[var(--surface-panel)] p-4'
      } ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        {compact ? (
          <Badge variant="accent" className="font-mono">
            {`<${metrics.tagName.toLowerCase()}>`}
          </Badge>
        ) : (
          <div className="flex items-center gap-2 min-w-0">
            <Code2 className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
            <h2 className="truncate text-sm font-semibold">Developer Lens</h2>
          </div>
        )}
        <div className="flex items-center gap-1.5 shrink-0">
          {!compact && (
            <Badge variant="accent" className="font-mono">
              {`<${metrics.tagName.toLowerCase()}>`}
            </Badge>
          )}
          {onInspectTab && (
            <Button
              size="sm"
              variant="ghost"
              loading={isInspecting}
              leftIcon={<Crosshair className="h-3.5 w-3.5" />}
              onClick={onInspectTab}
            >
              Inspect
            </Button>
          )}
        </div>
      </div>

      {/* Box-model diagram */}
      <BoxModelDiagram metrics={metrics} />

      {/* Typography card */}
      <div className="flex flex-col gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3">
        <div className="text-xs font-medium text-[var(--text-secondary)]">Typography</div>
        <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
          {metrics.fontFamily}
        </div>
        <div className="grid grid-cols-3 gap-2 pt-1 font-mono text-xs text-[var(--text-secondary)] tabular-nums">
          <div>
            <div className="text-[10px] text-[var(--text-muted)]">Size</div>
            <div className="text-[var(--text-primary)]">{roundNum(metrics.fontSize)}px</div>
          </div>
          <div>
            <div className="text-[10px] text-[var(--text-muted)]">Weight</div>
            <div className="text-[var(--text-primary)]">{metrics.fontWeight}</div>
          </div>
          <div>
            <div className="text-[10px] text-[var(--text-muted)]">Line</div>
            <div className="text-[var(--text-primary)]">{formatLineHeight(metrics.lineHeight)}</div>
          </div>
        </div>
      </div>

      {/* Color swatches + WCAG contrast */}
      <div className="flex flex-col gap-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            Colors &amp; Contrast
          </span>
          <Badge variant={contrastBadgeVariant(contrast.level)} className="tabular-nums">
            {contrast.formatted} · {contrast.level}
          </Badge>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="flex items-center gap-2 rounded-[var(--radius-xs)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-2">
            <span
              aria-hidden="true"
              className="h-5 w-5 shrink-0 rounded-[var(--radius-xs)] border border-[var(--border-default)]"
              style={{ backgroundColor: fgHex }}
            />
            <div className="min-w-0">
              <div className="text-[10px] text-[var(--text-muted)]">Text</div>
              <div className="font-mono text-xs text-[var(--text-primary)]">{fgHex}</div>
            </div>
          </div>
          <div className="flex items-center gap-2 rounded-[var(--radius-xs)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-2">
            <span
              aria-hidden="true"
              className="h-5 w-5 shrink-0 rounded-[var(--radius-xs)] border border-[var(--border-default)]"
              style={{ backgroundColor: bgHex }}
            />
            <div className="min-w-0">
              <div className="text-[10px] text-[var(--text-muted)]">Fill</div>
              <div className="font-mono text-xs text-[var(--text-primary)]">{bgHex}</div>
            </div>
          </div>
        </div>
      </div>

      {/* Canvas overlay toggles */}
      <fieldset className="flex flex-col gap-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-app)]/50 p-3">
        <legend className="px-1 text-xs font-medium text-[var(--text-secondary)]">
          Include in Canvas &amp; CSS
        </legend>
        <div className="grid grid-cols-2 gap-2">
          {SPEC_TOGGLES.map(({ key, label }) => (
            <label
              key={key}
              className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)]"
            >
              <input
                type="checkbox"
                checked={selection[key]}
                onChange={() => toggleSpec(key)}
                className="h-3.5 w-3.5 accent-[var(--accent-primary)]"
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {/* Live CSS snippet */}
      <pre className="max-h-36 overflow-auto rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-app)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--text-secondary)]">
        <code>{cssSnippet || '/* Select at least one spec above */'}</code>
      </pre>

      <div className="mt-auto flex flex-col gap-2 border-t border-[var(--border-subtle)] pt-3">
        {onRenderLayers && (
          <Button
            variant="secondary"
            fullWidth
            disabled={!Object.values(selection).some(Boolean)}
            leftIcon={<Layers className="h-4 w-4" />}
            onClick={handleRenderOnCanvas}
          >
            Add Specs to Canvas
          </Button>
        )}
        <Button
          variant="primary"
          fullWidth
          disabled={!cssSnippet}
          leftIcon={copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          onClick={() => void handleCopy()}
        >
          {copied ? 'Copied CSS' : 'Copy CSS'}
        </Button>
      </div>
      <span className="sr-only" role="status" aria-live="polite">
        {copied ? 'CSS snippet copied to clipboard.' : ''}
      </span>
    </section>
  );
}
