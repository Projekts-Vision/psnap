import { useState } from 'react';
import type { CaptureDestination } from '@/domain/capture';
import type { ExportImageFormat } from '@/domain/recipes';
import {
  AlertTriangle,
  Camera,
  ExternalLink,
  Keyboard,
  Moon,
  Plus,
  RefreshCw,
  Shield,
  Sun,
  Monitor,
  Trash2,
} from '@/ui/icons';
import { Badge, Button, IconButton, Input, Kbd, Select, Slider, Switch, cn } from '@/ui/primitives';
import type { ThemeMode } from '@/ui/hooks/useTheme';
import {
  detectShortcutConflicts,
  previewExportFilename,
  validateSafeRegexPattern,
  type CommandEntry,
} from './optionsHelpers';

export interface AfterCaptureConfig {
  autoCopyToClipboard: boolean;
  preferredCaptureDestination: CaptureDestination;
}

export interface AfterCaptureSectionProps {
  value: AfterCaptureConfig;
  onChange: (next: AfterCaptureConfig) => void;
}

const DESTINATION_OPTIONS: ReadonlyArray<{ value: CaptureDestination; label: string }> = [
  { value: 'preview', label: 'Quick Preview Overlay (Default)' },
  { value: 'clipboard', label: 'Copy to Clipboard Only' },
  { value: 'download', label: 'Download PNG' },
  { value: 'studio', label: 'Open in Studio' },
  { value: 'library', label: 'Save to Library' },
];

export function AfterCaptureSection({ value, onChange }: AfterCaptureSectionProps) {
  return (
    <section
      aria-labelledby="settings-after-capture-heading"
      className="rounded-[var(--radius-lg)] border border-[var(--accent-border)] bg-[var(--surface-panel)] p-5"
    >
      <div className="flex items-start gap-2.5">
        <Camera className="mt-0.5 h-4 w-4 text-[var(--accent-primary)]" strokeWidth={1.75} />
        <div>
          <h2
            id="settings-after-capture-heading"
            className="text-base font-semibold text-[var(--text-primary)]"
          >
            After capture
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Choose what happens immediately after you take a screenshot.
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-4">
        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-app)] p-3.5">
          <Switch
            label="Auto-copy to clipboard"
            description="Automatically copy every screenshot to your clipboard as soon as it is captured."
            checked={value.autoCopyToClipboard}
            onCheckedChange={(autoCopyToClipboard) => onChange({ ...value, autoCopyToClipboard })}
          />
        </div>

        <Select
          label="Default after capture"
          value={value.preferredCaptureDestination}
          onChange={(e) =>
            onChange({
              ...value,
              preferredCaptureDestination: e.target.value as CaptureDestination,
            })
          }
          options={DESTINATION_OPTIONS}
          helperText="Quick Preview lets you sketch, highlight, blur, copy, download, or jump into Studio right on the page."
        />
      </div>
    </section>
  );
}

export interface PrivacyDefaultsConfig {
  email: boolean;
  phone: boolean;
  paymentCard: boolean;
  ipAddress: boolean;
  sensitiveFields: boolean;
  customPatterns: string[];
}

export interface ExportDefaultsConfig {
  format: ExportImageFormat;
  quality: number;
  scale: number;
  filenamePattern: string;
}

export interface ThemeSectionProps {
  theme: ThemeMode;
  resolvedTheme: 'dark' | 'light';
  onChangeTheme: (next: ThemeMode) => void;
}

const THEME_OPTIONS: ReadonlyArray<{
  value: ThemeMode;
  label: string;
  description: string;
  icon: typeof Moon;
}> = [
  { value: 'dark', label: 'Dark', description: 'Obsidian default', icon: Moon },
  { value: 'light', label: 'Light', description: 'Daylight contrast', icon: Sun },
  { value: 'system', label: 'System', description: 'Follow OS setting', icon: Monitor },
];

export function ThemeSection({ theme, resolvedTheme, onChangeTheme }: ThemeSectionProps) {
  return (
    <section
      aria-labelledby="settings-theme-heading"
      className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2
            id="settings-theme-heading"
            className="text-base font-semibold text-[var(--text-primary)]"
          >
            Appearance
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Applied immediately across Popup, Studio, Library, and Settings.
          </p>
        </div>
        <Badge variant="neutral">Active: {resolvedTheme}</Badge>
      </div>
      <div
        className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3"
        role="radiogroup"
        aria-label="Theme"
      >
        {THEME_OPTIONS.map((option) => {
          const Icon = option.icon;
          const active = theme === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChangeTheme(option.value)}
              className={cn(
                'flex items-center gap-3 rounded-[var(--radius-md)] border p-3 text-left cursor-pointer',
                'transition-[border-color,background-color] duration-[var(--motion-fast)]',
                active
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-subtle)]'
                  : 'border-[var(--border-default)] bg-[var(--surface-elevated)] hover:border-[var(--border-strong)]',
              )}
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--surface-app)] text-[var(--text-primary)]">
                <Icon className="h-4 w-4" strokeWidth={1.75} />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium text-[var(--text-primary)]">
                  {option.label}
                </span>
                <span className="block text-xs text-[var(--text-muted)]">{option.description}</span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export interface ShortcutsSectionProps {
  commands: readonly CommandEntry[];
  onRefresh: () => void;
  onOpenShortcutsPage: () => void;
}

export function ShortcutsSection({
  commands,
  onRefresh,
  onOpenShortcutsPage,
}: ShortcutsSectionProps) {
  const conflicts = detectShortcutConflicts(commands);
  const conflictKeys = new Set(conflicts.map((c) => c.shortcut));

  return (
    <section
      aria-labelledby="settings-shortcuts-heading"
      className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Keyboard className="mt-0.5 h-4 w-4 text-[var(--accent-primary)]" strokeWidth={1.75} />
          <div>
            <h2
              id="settings-shortcuts-heading"
              className="text-base font-semibold text-[var(--text-primary)]"
            >
              Keyboard shortcuts
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Read directly from Chrome commands. Customize bindings in Chrome settings.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <IconButton
            size="sm"
            variant="secondary"
            label="Refresh keyboard shortcuts"
            icon={<RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />}
            onClick={onRefresh}
          />
          <Button
            size="sm"
            variant="secondary"
            rightIcon={<ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />}
            onClick={onOpenShortcutsPage}
          >
            Customize in Chrome
          </Button>
        </div>
      </div>

      {conflicts.length > 0 && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--status-warning)]/40 bg-[var(--status-warning-subtle)] px-3 py-2 text-xs text-[var(--status-warning)]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
          <div>
            Duplicate shortcut detected:{' '}
            {conflicts.map((c) => `${c.shortcut} (${c.commandNames.join(', ')})`).join('; ')}.
          </div>
        </div>
      )}

      <div className="mt-4 divide-y divide-[var(--border-subtle)] rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-app)]">
        {commands.length === 0 ? (
          <p className="px-3.5 py-3 text-xs text-[var(--text-muted)]">
            No extension commands reported in this context.
          </p>
        ) : (
          commands.map((cmd, idx) => {
            const hasConflict = Boolean(cmd.shortcut && conflictKeys.has(cmd.shortcut));
            return (
              <div
                key={cmd.name ?? `cmd-${idx}`}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm text-[var(--text-primary)]">
                    {cmd.description || cmd.name || 'Unnamed command'}
                  </div>
                  {cmd.name && (
                    <div className="text-[11px] text-[var(--text-muted)]">{cmd.name}</div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {hasConflict && <Badge variant="warning">Conflict</Badge>}
                  {cmd.shortcut ? (
                    <Kbd keys={cmd.shortcut.split('+')} />
                  ) : (
                    <span className="text-xs text-[var(--text-muted)]">Not set</span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}

export interface PrivacyDefaultsSectionProps {
  value: PrivacyDefaultsConfig;
  onChange: (next: PrivacyDefaultsConfig) => void;
}

export function PrivacyDefaultsSection({ value, onChange }: PrivacyDefaultsSectionProps) {
  const [patternDraft, setPatternDraft] = useState('');
  const [patternError, setPatternError] = useState<string | null>(null);

  const handleAddPattern = () => {
    const trimmed = patternDraft.trim();
    const check = validateSafeRegexPattern(trimmed);
    if (!check.valid) {
      setPatternError(check.error ?? 'Invalid pattern.');
      return;
    }
    if (value.customPatterns.includes(trimmed)) {
      setPatternError('This pattern is already in your list.');
      return;
    }
    onChange({ ...value, customPatterns: [...value.customPatterns, trimmed] });
    setPatternDraft('');
    setPatternError(null);
  };

  return (
    <section
      aria-labelledby="settings-privacy-heading"
      className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-5"
    >
      <div className="flex items-start gap-2.5">
        <Shield className="mt-0.5 h-4 w-4 text-[var(--accent-primary)]" strokeWidth={1.75} />
        <div>
          <h2
            id="settings-privacy-heading"
            className="text-base font-semibold text-[var(--text-primary)]"
          >
            Privacy Shield defaults
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Deterministic local DOM & pattern detection. Heuristic detection assists manual review
            and is never guaranteed complete.
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-app)] p-3.5">
        <Switch
          label="Email addresses"
          description="Detects standard email text patterns."
          checked={value.email}
          onCheckedChange={(email) => onChange({ ...value, email })}
        />
        <Switch
          label="Phone numbers"
          description="Detects US and international phone formats."
          checked={value.phone}
          onCheckedChange={(phone) => onChange({ ...value, phone })}
        />
        <Switch
          label="Payment cards (Luhn check)"
          description="Validates 13–19 digit sequences against Luhn checksum."
          checked={value.paymentCard}
          onCheckedChange={(paymentCard) => onChange({ ...value, paymentCard })}
        />
        <Switch
          label="IPv4 and IPv6 addresses"
          description="Matches network address literals in visible text."
          checked={value.ipAddress}
          onCheckedChange={(ipAddress) => onChange({ ...value, ipAddress })}
        />
        <Switch
          label="Sensitive form fields"
          description="Flags password, card, and SSN autocomplete inputs."
          checked={value.sensitiveFields}
          onCheckedChange={(sensitiveFields) => onChange({ ...value, sensitiveFields })}
        />
      </div>

      <div className="mt-4">
        <div className="flex items-start gap-2">
          <Input
            label="Custom regex pattern (ReDoS-guarded, max 120 chars)"
            placeholder="e.g. ACCT-[0-9]{6}"
            value={patternDraft}
            error={patternError ?? undefined}
            onChange={(e) => {
              setPatternDraft(e.target.value);
              if (patternError) setPatternError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddPattern();
              }
            }}
          />
          <Button
            className="mt-6 shrink-0"
            variant="secondary"
            leftIcon={<Plus className="h-3.5 w-3.5" strokeWidth={1.75} />}
            onClick={handleAddPattern}
          >
            Add
          </Button>
        </div>

        {value.customPatterns.length > 0 && (
          <ul className="mt-3 flex flex-col gap-1.5">
            {value.customPatterns.map((pattern) => (
              <li
                key={pattern}
                className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-app)] px-3 py-1.5 text-xs"
              >
                <code className="truncate font-[var(--font-mono)] text-[var(--text-primary)]">
                  {pattern}
                </code>
                <IconButton
                  size="sm"
                  variant="danger"
                  label={`Remove pattern ${pattern}`}
                  icon={<Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
                  onClick={() =>
                    onChange({
                      ...value,
                      customPatterns: value.customPatterns.filter((p) => p !== pattern),
                    })
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export interface ExportDefaultsSectionProps {
  value: ExportDefaultsConfig;
  onChange: (next: ExportDefaultsConfig) => void;
}

export function ExportDefaultsSection({ value, onChange }: ExportDefaultsSectionProps) {
  const preview = previewExportFilename({
    pattern: value.filenamePattern,
    format: value.format,
  });

  return (
    <section
      aria-labelledby="settings-export-heading"
      className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-5"
    >
      <h2
        id="settings-export-heading"
        className="text-base font-semibold text-[var(--text-primary)]"
      >
        Export defaults
      </h2>
      <p className="mt-0.5 text-xs text-[var(--text-muted)]">
        Used for quick downloads and as the initial selection in Studio export dialogs.
      </p>

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Select
          label="Default format"
          value={value.format}
          onChange={(e) => onChange({ ...value, format: e.target.value as ExportImageFormat })}
          options={[
            { value: 'png', label: 'PNG (lossless, transparency)' },
            { value: 'webp', label: 'WebP (compact)' },
            { value: 'jpeg', label: 'JPEG (photo)' },
          ]}
        />
        <Select
          label="Default scale"
          value={String(value.scale)}
          onChange={(e) => onChange({ ...value, scale: Number(e.target.value) || 1 })}
          options={[
            { value: '1', label: '1× (CSS pixels)' },
            { value: '2', label: '2× (Retina / high DPI)' },
            { value: '3', label: '3× (Ultra sharp)' },
          ]}
        />
      </div>

      {value.format !== 'png' && (
        <div className="mt-4">
          <Slider
            label="Compression quality"
            value={Math.round(value.quality * 100)}
            min={30}
            max={100}
            step={1}
            unit="%"
            onValueChange={(pct) => onChange({ ...value, quality: pct / 100 })}
          />
        </div>
      )}

      <div className="mt-4 flex flex-col gap-2">
        <Input
          label="Filename template"
          helperText="Tokens: {domain}, {date}, {time}, {width}, {height}, {mode}, {preset}, {title}"
          maxLength={160}
          value={value.filenamePattern}
          onChange={(e) => onChange({ ...value, filenamePattern: e.target.value })}
        />
        <div className="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-app)] px-3 py-2 text-xs">
          <span className="text-[var(--text-muted)]">Preview: </span>
          <code className="break-all font-[var(--font-mono)] text-[var(--text-primary)]">
            {preview}
          </code>
        </div>
      </div>
    </section>
  );
}
