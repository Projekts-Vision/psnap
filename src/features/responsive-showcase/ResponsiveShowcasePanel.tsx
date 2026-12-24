import { useMemo, useState } from 'react';
import { BUILT_IN_PRESETS, type PresetCategory, type ViewportPreset } from '@/domain/presets';
import type { FrameKind } from '@/domain/documents';
import {
  AlertTriangle,
  Check,
  Laptop,
  Monitor,
  Play,
  ShieldCheck,
  Smartphone,
  Tablet,
  X,
} from '@/ui/icons';
import { Badge, Button, ProgressBar, Select, Switch, cn } from '@/ui/primitives';
import { SHOWCASE_TEMPLATES, type ShowcaseTemplateId } from './ShowcaseComposer';

export type ShowcaseScope = 'visible' | 'full-page';

export interface ShowcaseLaunchConfig {
  readonly templateId: ShowcaseTemplateId;
  readonly presets: readonly ViewportPreset[];
  readonly deviceScaleFactor: 1 | 2 | 3;
  readonly scope: ShowcaseScope;
  readonly frameTheme: 'dark' | 'light';
  readonly defaultFrameKind?: FrameKind;
  readonly showAddressLabel: boolean;
}

export interface ResponsiveShowcasePanelProps {
  readonly presets?: readonly ViewportPreset[];
  readonly initialTemplateId?: ShowcaseTemplateId;
  readonly status?: 'idle' | 'capturing' | 'composing' | 'error';
  readonly progress?: number;
  readonly progressLabel?: string;
  readonly error?: string | null;
  readonly onLaunch?: (config: ShowcaseLaunchConfig) => void;
  readonly onCancel?: () => void;
  readonly compact?: boolean;
  readonly className?: string;
}

const DEFAULT_SELECTED_IDS = [
  'preset-desktop-1440x900',
  'preset-tablet-768x1024',
  'preset-mobile-390x844',
];

const CATEGORY_OPTIONS: ReadonlyArray<{ value: 'all' | PresetCategory; label: string }> = [
  { value: 'all', label: 'All presets' },
  { value: 'desktop', label: 'Desktop' },
  { value: 'mobile-tablet', label: 'Mobile / Tablet' },
  { value: 'social', label: 'Social' },
  { value: 'creative', label: 'Creative' },
];

const QUICK_SETS: ReadonlyArray<{
  label: string;
  ids: readonly string[];
  template: ShowcaseTemplateId;
}> = [
  {
    label: 'Desktop + Mobile',
    ids: ['preset-desktop-1440x900', 'preset-mobile-390x844'],
    template: 'desktop-mobile',
  },
  {
    label: 'Desktop / Tablet / Mobile',
    ids: ['preset-desktop-1440x900', 'preset-tablet-768x1024', 'preset-mobile-390x844'],
    template: 'desktop-tablet-mobile',
  },
  {
    label: 'Laptop Duo',
    ids: ['preset-desktop-1280x720', 'preset-desktop-1920x1080'],
    template: 'side-by-side',
  },
];

function TemplateThumbnail({ id, active }: { id: ShowcaseTemplateId; active: boolean }) {
  const fill = active ? 'var(--accent-primary)' : 'var(--text-muted)';
  const stroke = active ? 'var(--accent-border)' : 'var(--border-default)';
  const soft = active ? 'var(--accent-subtle)' : 'var(--surface-elevated)';

  return (
    <svg
      viewBox="0 0 88 52"
      className="h-12 w-full rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-canvas)]"
      aria-hidden="true"
    >
      {id === 'side-by-side' && (
        <>
          <rect x="8" y="13" width="32" height="24" rx="3" fill={soft} stroke={stroke} />
          <rect x="48" y="13" width="32" height="24" rx="3" fill={soft} stroke={stroke} />
          <rect x="11" y="17" width="26" height="2" rx="1" fill={fill} opacity="0.65" />
          <rect x="51" y="17" width="26" height="2" rx="1" fill={fill} opacity="0.65" />
        </>
      )}
      {id === 'overlapping' && (
        <>
          <rect x="10" y="9" width="40" height="24" rx="3" fill={soft} stroke={stroke} />
          <rect
            x="24"
            y="15"
            width="40"
            height="24"
            rx="3"
            fill="var(--surface-panel)"
            stroke={stroke}
          />
          <rect x="38" y="21" width="40" height="24" rx="3" fill={soft} stroke={fill} />
        </>
      )}
      {id === 'desktop-mobile' && (
        <>
          <rect x="10" y="9" width="54" height="33" rx="3" fill={soft} stroke={stroke} />
          <rect
            x="56"
            y="16"
            width="20"
            height="30"
            rx="4"
            fill="var(--surface-panel)"
            stroke={fill}
          />
        </>
      )}
      {id === 'desktop-tablet-mobile' && (
        <>
          <rect x="8" y="10" width="44" height="28" rx="3" fill={soft} stroke={stroke} />
          <rect
            x="42"
            y="14"
            width="24"
            height="30"
            rx="3"
            fill="var(--surface-panel)"
            stroke={stroke}
          />
          <rect x="61" y="20" width="17" height="26" rx="4" fill={soft} stroke={fill} />
        </>
      )}
      {id === 'stacked' && (
        <>
          <rect x="18" y="6" width="52" height="17" rx="3" fill={soft} stroke={stroke} />
          <rect x="18" y="28" width="52" height="17" rx="3" fill={soft} stroke={fill} />
        </>
      )}
      {id === 'freeform' && (
        <>
          <rect x="10" y="8" width="28" height="18" rx="3" fill={soft} stroke={stroke} />
          <rect x="46" y="12" width="32" height="20" rx="3" fill={soft} stroke={fill} />
          <rect x="16" y="30" width="26" height="15" rx="3" fill={soft} stroke={stroke} />
        </>
      )}
    </svg>
  );
}

function getPresetIcon(preset: ViewportPreset) {
  if (preset.mobile && preset.width <= 520) return <Smartphone className="h-3.5 w-3.5" />;
  if (preset.mobile) return <Tablet className="h-3.5 w-3.5" />;
  if (preset.width <= 1366) return <Laptop className="h-3.5 w-3.5" />;
  return <Monitor className="h-3.5 w-3.5" />;
}

export function ResponsiveShowcasePanel({
  presets = BUILT_IN_PRESETS,
  initialTemplateId = 'desktop-tablet-mobile',
  status = 'idle',
  progress,
  progressLabel,
  error,
  onLaunch,
  onCancel,
  compact = false,
  className,
}: ResponsiveShowcasePanelProps) {
  const [templateId, setTemplateId] = useState<ShowcaseTemplateId>(initialTemplateId);
  const [category, setCategory] = useState<'all' | PresetCategory>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    DEFAULT_SELECTED_IDS.filter((id) => presets.some((p) => p.id === id)),
  );
  const [dpr, setDpr] = useState<1 | 2 | 3>(2);
  const [scope, setScope] = useState<ShowcaseScope>('visible');
  const [frameTheme, setFrameTheme] = useState<'dark' | 'light'>('dark');
  const [showAddressLabel, setShowAddressLabel] = useState(true);

  const isRunning = status === 'capturing' || status === 'composing';

  const visiblePresets = useMemo(
    () => (category === 'all' ? presets : presets.filter((p) => p.category === category)),
    [presets, category],
  );

  const selectedPresets = useMemo(
    () =>
      selectedIds
        .map((id) => presets.find((p) => p.id === id))
        .filter((p): p is ViewportPreset => Boolean(p)),
    [selectedIds, presets],
  );

  const togglePreset = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const applyQuickSet = (ids: readonly string[], nextTemplate: ShowcaseTemplateId) => {
    const valid = ids.filter((id) => presets.some((p) => p.id === id));
    if (valid.length > 0) {
      setSelectedIds(valid);
      setTemplateId(nextTemplate);
    }
  };

  const handleLaunch = () => {
    if (selectedPresets.length === 0 || isRunning) return;
    onLaunch?.({
      templateId,
      presets: selectedPresets,
      deviceScaleFactor: dpr,
      scope,
      frameTheme,
      showAddressLabel,
    });
  };

  return (
    <section
      aria-label="Responsive Showcase Builder"
      className={cn(
        'flex flex-col text-[var(--text-primary)]',
        compact
          ? 'gap-4'
          : 'gap-5 rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-panel)] p-5',
        className,
      )}
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {!compact && (
            <h2 className="text-base font-semibold tracking-tight">Responsive Showcase</h2>
          )}
          <p className={cn('text-xs text-[var(--text-muted)]', !compact && 'mt-1')}>
            Capture multiple real viewports, frame each device cleanly, and edit every layer in
            Studio.
          </p>
        </div>
        <Badge variant="accent">{selectedPresets.length} selected</Badge>
      </header>

      {/* Honest operational warning per spec §5 */}
      <div
        role="note"
        className="flex gap-2.5 rounded-[var(--radius-md)] border border-[var(--status-warning)]/30 bg-[var(--status-warning-subtle)] p-3 text-xs leading-relaxed text-[var(--text-primary)]"
      >
        <AlertTriangle
          className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]"
          aria-hidden="true"
        />
        <div className="space-y-1">
          <p className="font-medium">Viewport resizes may trigger reloads or layout resets</p>
          <p className="text-[var(--text-secondary)]">
            Unsaved form state, open menus, or animations can change while switching device sizes.
            Your authenticated session stays inside the tab — P-Snap never reads or extracts cookies
            or credentials.
          </p>
        </div>
      </div>

      {/* Template Picker */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[var(--text-secondary)]">
            Composition template
          </h3>
          <span className="text-xs text-[var(--text-muted)]">6 editable layouts</span>
        </div>
        <div
          role="radiogroup"
          aria-label="Showcase composition template"
          className="grid grid-cols-2 gap-2"
        >
          {SHOWCASE_TEMPLATES.map((tpl) => {
            const active = tpl.id === templateId;
            return (
              <button
                key={tpl.id}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={isRunning}
                onClick={() => setTemplateId(tpl.id)}
                className={cn(
                  'flex flex-col gap-1.5 rounded-[var(--radius-md)] border p-2 text-left cursor-pointer',
                  'transition-[border-color,background-color] duration-[var(--motion-fast)] ease-[var(--ease-out)]',
                  'disabled:opacity-50 disabled:cursor-not-allowed',
                  active
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-subtle)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-elevated)]/60 hover:border-[var(--border-default)]',
                )}
              >
                <TemplateThumbnail id={tpl.id} active={active} />
                <div className="flex w-full items-start justify-between gap-1">
                  <span className="text-xs font-medium leading-tight text-[var(--text-primary)]">
                    {tpl.name}
                  </span>
                  {active && (
                    <Check
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]"
                      aria-hidden="true"
                    />
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Device Preset Picker */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[var(--text-secondary)]">Target viewports</h3>
          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_SETS.map((set) => (
              <button
                key={set.label}
                type="button"
                disabled={isRunning}
                onClick={() => applyQuickSet(set.ids, set.template)}
                className="rounded-[var(--radius-full)] border border-[var(--border-default)] bg-[var(--surface-elevated)] px-2.5 py-0.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
              >
                {set.label}
              </button>
            ))}
          </div>
        </div>

        <Select
          label="Category filter"
          value={category}
          onChange={(e) => setCategory(e.target.value as 'all' | PresetCategory)}
          options={CATEGORY_OPTIONS}
          disabled={isRunning}
        />

        <div className="grid max-h-56 grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
          {visiblePresets.map((preset) => {
            const selected = selectedIds.includes(preset.id);
            const rasterW = preset.width * dpr;
            const rasterH = preset.height * dpr;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={selected}
                disabled={isRunning}
                onClick={() => togglePreset(preset.id)}
                className={cn(
                  'flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border px-2.5 py-2 text-left cursor-pointer',
                  'transition-[border-color,background-color] duration-[var(--motion-fast)] ease-[var(--ease-out)]',
                  'disabled:opacity-50 disabled:cursor-not-allowed',
                  selected
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-subtle)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-elevated)]/50 hover:border-[var(--border-default)]',
                )}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={cn(
                      'shrink-0',
                      selected ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]',
                    )}
                    aria-hidden="true"
                  >
                    {getPresetIcon(preset)}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-[var(--text-primary)]">
                      {preset.name}
                    </div>
                    <div className="tabular-nums text-[11px] text-[var(--text-muted)]">
                      {preset.width}×{preset.height} CSS → {rasterW}×{rasterH} px
                    </div>
                  </div>
                </div>
                <span
                  aria-hidden="true"
                  className={cn(
                    'flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border',
                    selected
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--accent-contrast)]'
                      : 'border-[var(--border-strong)] bg-transparent',
                  )}
                >
                  {selected && <Check className="h-3 w-3" />}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Capture Options */}
      <div className="grid grid-cols-1 gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/40 p-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-[var(--text-secondary)]">
            Pixel density (DPR)
          </span>
          <div role="group" aria-label="Device pixel ratio" className="flex gap-1">
            {([1, 2, 3] as const).map((factor) => (
              <button
                key={factor}
                type="button"
                aria-pressed={dpr === factor}
                disabled={isRunning}
                onClick={() => setDpr(factor)}
                className={cn(
                  'h-8 flex-1 rounded-[var(--radius-sm)] border text-xs font-medium tabular-nums cursor-pointer',
                  dpr === factor
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-subtle)] text-[var(--accent-primary)]'
                    : 'border-[var(--border-default)] bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                )}
              >
                {factor}x
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-[var(--text-secondary)]">
            Capture scope
          </span>
          <div role="group" aria-label="Capture scope" className="flex gap-1">
            {(['visible', 'full-page'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={scope === mode}
                disabled={isRunning}
                onClick={() => setScope(mode)}
                className={cn(
                  'h-8 flex-1 rounded-[var(--radius-sm)] border text-xs font-medium cursor-pointer',
                  scope === mode
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-subtle)] text-[var(--accent-primary)]'
                    : 'border-[var(--border-default)] bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                )}
              >
                {mode === 'visible' ? 'Visible' : 'Full page'}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-[var(--text-secondary)]">
            Frame theme
          </span>
          <div role="group" aria-label="Device frame theme" className="flex gap-1">
            {(['dark', 'light'] as const).map((theme) => (
              <button
                key={theme}
                type="button"
                aria-pressed={frameTheme === theme}
                disabled={isRunning}
                onClick={() => setFrameTheme(theme)}
                className={cn(
                  'h-8 flex-1 rounded-[var(--radius-sm)] border text-xs font-medium capitalize cursor-pointer',
                  frameTheme === theme
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-subtle)] text-[var(--accent-primary)]'
                    : 'border-[var(--border-default)] bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                )}
              >
                {theme}
              </button>
            ))}
          </div>
        </div>
      </div>

      <Switch
        checked={showAddressLabel}
        onCheckedChange={setShowAddressLabel}
        disabled={isRunning}
        label="Show domain label in browser frames"
        description="Strips query parameters and tokens from the displayed hostname."
      />

      {isRunning && (
        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/60 p-3">
          <ProgressBar
            label={
              progressLabel ??
              (status === 'composing' ? 'Composing showcase layers…' : 'Capturing viewports…')
            }
            value={progress}
            showPercent={typeof progress === 'number'}
          />
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-[var(--radius-md)] border border-[var(--status-error)]/30 bg-[var(--status-error-subtle)] p-3 text-xs text-[var(--status-error)]"
        >
          {error}
        </div>
      )}

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-3">
        <div className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
          <ShieldCheck className="h-3.5 w-3.5 text-[var(--status-success)]" aria-hidden="true" />
          <span>Local rendering only · editable layers</span>
        </div>
        <div className="flex items-center gap-2">
          {isRunning && onCancel && (
            <Button
              variant="danger"
              size="md"
              leftIcon={<X className="h-4 w-4" />}
              onClick={onCancel}
            >
              Cancel
            </Button>
          )}
          <Button
            variant="primary"
            size="md"
            loading={isRunning}
            disabled={selectedPresets.length === 0 || isRunning}
            leftIcon={<Play className="h-4 w-4" />}
            onClick={handleLaunch}
          >
            Launch Showcase
          </Button>
        </div>
      </footer>
    </section>
  );
}
