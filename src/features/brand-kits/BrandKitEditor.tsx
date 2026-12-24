import { useRef, useState, type ChangeEvent } from 'react';
import type { BrandKit, BrandWatermarkConfig } from '@/domain/brand-kits';
import { createId } from '@/shared/utilities';
import { cssColorSchema } from '@/shared/validation';
import { Trash2, Upload } from '@/ui/icons';
import { Button, IconButton, Input, Select, Slider, Switch, Textarea } from '@/ui/primitives';
import { resolveBrandAssetUrl, resolveBrandFilename } from './BrandKitApplier';

export interface UploadedBrandLogo {
  readonly label: string;
  readonly assetId?: string;
  readonly assetPath?: string;
}

export interface BrandKitEditorProps {
  readonly draft: BrandKit;
  readonly onChange: (next: BrandKit) => void;
  readonly onUploadLogo?: (file: File) => Promise<UploadedBrandLogo | null>;
}

export function isValidCssColor(value: string): boolean {
  const trimmed = value.trim();
  if (!cssColorSchema.safeParse(trimmed).success) return false;
  return /^(?:#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|(?:rgba?|hsla?|oklch|oklab|color)\([^)]+\)|[a-zA-Z]{3,24})$/.test(
    trimmed,
  );
}

const FRAME_KIND_OPTIONS: ReadonlyArray<{ value: BrandKit['frameStyle']['kind']; label: string }> =
  [
    { value: 'browser', label: 'Browser window' },
    { value: 'desktop', label: 'Desktop display' },
    { value: 'mobile', label: 'Mobile shell' },
    { value: 'window-minimal', label: 'Minimal window' },
    { value: 'none', label: 'No frame' },
  ];

const WATERMARK_POSITION_OPTIONS: ReadonlyArray<{
  value: BrandWatermarkConfig['position'];
  label: string;
}> = [
  { value: 'top-left', label: 'Top left' },
  { value: 'top-right', label: 'Top right' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'bottom-right', label: 'Bottom right' },
];

const COLOR_FIELDS: ReadonlyArray<{ key: keyof BrandKit['colors']; label: string }> = [
  { key: 'primary', label: 'Primary' },
  { key: 'secondary', label: 'Secondary' },
  { key: 'accent', label: 'Accent' },
  { key: 'background', label: 'Background' },
  { key: 'surface', label: 'Surface' },
  { key: 'text', label: 'Text' },
  { key: 'muted', label: 'Muted' },
];

export function BrandKitEditor({ draft, onChange, onUploadLogo }: BrandKitEditorProps) {
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const wm: BrandWatermarkConfig = draft.watermark ?? {
    enabled: false,
    text: '',
    position: 'bottom-right',
    opacity: 0.5,
  };

  const handleLogoSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setLogoError('Please choose a PNG, JPEG, WebP, or SVG image file.');
      return;
    }
    if (file.size > 1024 * 1024) {
      setLogoError('Logo image exceeds the 1 MB limit.');
      return;
    }
    setLogoError(null);
    if (!onUploadLogo) {
      setLogoError('Logo upload requires Studio/Library asset storage.');
      return;
    }
    setUploadingLogo(true);
    try {
      const uploaded = await onUploadLogo(file);
      if (!uploaded) return;
      const newLogo = {
        id: createId('logo'),
        label: uploaded.label.trim().slice(0, 64) || 'Brand Logo',
        assetId: uploaded.assetId,
        assetPath: uploaded.assetPath,
        variant: 'mark' as const,
      };
      onChange({
        ...draft,
        logos: [...draft.logos, newLogo].slice(0, 12),
        watermark: { ...wm, logoId: newLogo.id },
      });
    } catch (err) {
      setLogoError(err instanceof Error ? err.message : 'Logo upload failed.');
    } finally {
      setUploadingLogo(false);
    }
  };

  const previewFilename = resolveBrandFilename(
    draft,
    {
      domain: 'example.com',
      mode: 'viewport',
      width: 1440,
      height: 900,
      preset: 'desktop',
      title: 'homepage',
      date: '2026-12-24',
      time: '09-30-00',
    },
    'png',
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Input
          label="Kit name"
          value={draft.name}
          onChange={(e) => onChange({ ...draft, name: e.target.value })}
          maxLength={80}
        />
        <Input
          label="Filename pattern"
          value={draft.filenamePattern}
          onChange={(e) => onChange({ ...draft, filenamePattern: e.target.value })}
          helperText={`Preview: ${previewFilename}`}
          maxLength={120}
        />
      </div>

      <Textarea
        label="Description"
        rows={2}
        value={draft.description ?? ''}
        onChange={(e) => onChange({ ...draft, description: e.target.value })}
        maxLength={240}
      />

      {/* Palette */}
      <fieldset className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-3">
        <legend className="px-1 text-xs font-semibold text-[var(--text-secondary)]">Palette</legend>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {COLOR_FIELDS.map(({ key, label }) => {
            const invalid = !isValidCssColor(draft.colors[key]);
            return (
              <label key={key} className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
                <span>{label}</span>
                <div
                  className={`flex items-center gap-1.5 rounded-[var(--radius-sm)] border bg-[var(--surface-elevated)] px-1.5 py-1 ${
                    invalid ? 'border-[var(--status-error)]' : 'border-[var(--border-default)]'
                  }`}
                >
                  <input
                    type="color"
                    aria-label={`${label} color`}
                    value={
                      /^#[0-9a-fA-F]{6}$/.test(draft.colors[key]) ? draft.colors[key] : '#050507'
                    }
                    onChange={(e) =>
                      onChange({
                        ...draft,
                        colors: { ...draft.colors, [key]: e.target.value.toUpperCase() },
                      })
                    }
                    className="h-6 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
                  />
                  <input
                    type="text"
                    aria-label={`${label} hex value`}
                    aria-invalid={invalid || undefined}
                    value={draft.colors[key]}
                    onChange={(e) =>
                      onChange({
                        ...draft,
                        colors: { ...draft.colors, [key]: e.target.value },
                      })
                    }
                    className="w-full min-w-0 bg-transparent font-mono text-xs text-[var(--text-primary)] focus:outline-none"
                  />
                </div>
                {invalid && (
                  <span className="text-[11px] text-[var(--status-error)]">Invalid color</span>
                )}
              </label>
            );
          })}
        </div>
      </fieldset>

      {/* Typography */}
      <fieldset className="grid grid-cols-1 gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-3 sm:grid-cols-3">
        <legend className="px-1 text-xs font-semibold text-[var(--text-secondary)]">
          Typography
        </legend>
        <Input
          label="Heading font"
          value={draft.fonts.heading}
          onChange={(e) =>
            onChange({ ...draft, fonts: { ...draft.fonts, heading: e.target.value } })
          }
        />
        <Input
          label="Body font"
          value={draft.fonts.body}
          onChange={(e) => onChange({ ...draft, fonts: { ...draft.fonts, body: e.target.value } })}
        />
        <Input
          label="Mono font"
          value={draft.fonts.mono}
          onChange={(e) => onChange({ ...draft, fonts: { ...draft.fonts, mono: e.target.value } })}
        />
      </fieldset>

      {/* Frame & Annotations */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <fieldset className="space-y-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-3">
          <legend className="px-1 text-xs font-semibold text-[var(--text-secondary)]">
            Frame style
          </legend>
          <Select
            label="Default frame"
            value={draft.frameStyle.kind}
            options={FRAME_KIND_OPTIONS}
            onChange={(e) =>
              onChange({
                ...draft,
                frameStyle: {
                  ...draft.frameStyle,
                  kind: e.target.value as BrandKit['frameStyle']['kind'],
                },
              })
            }
          />
          <Slider
            label="Border radius"
            value={draft.frameStyle.borderRadius}
            onValueChange={(value) =>
              onChange({ ...draft, frameStyle: { ...draft.frameStyle, borderRadius: value } })
            }
            min={0}
            max={48}
            unit="px"
          />
          <Switch
            checked={draft.frameStyle.showControls}
            onCheckedChange={(checked) =>
              onChange({ ...draft, frameStyle: { ...draft.frameStyle, showControls: checked } })
            }
            label="Show window controls"
          />
        </fieldset>

        <fieldset className="space-y-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-3">
          <legend className="px-1 text-xs font-semibold text-[var(--text-secondary)]">
            Annotation style
          </legend>
          <Input
            label="Stroke color"
            value={draft.annotationStyle.strokeColor}
            error={
              isValidCssColor(draft.annotationStyle.strokeColor)
                ? undefined
                : 'Enter a valid hex or CSS color.'
            }
            onChange={(e) =>
              onChange({
                ...draft,
                annotationStyle: { ...draft.annotationStyle, strokeColor: e.target.value },
              })
            }
          />
          <Slider
            label="Stroke width"
            value={draft.annotationStyle.strokeWidth}
            onValueChange={(value) =>
              onChange({
                ...draft,
                annotationStyle: { ...draft.annotationStyle, strokeWidth: value },
              })
            }
            min={1}
            max={12}
            step={0.5}
            unit="px"
          />
        </fieldset>
      </div>

      {/* Optional Logos */}
      <fieldset className="space-y-2.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-3">
        <legend className="px-1 text-xs font-semibold text-[var(--text-secondary)]">Logos</legend>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-[var(--text-muted)]">
            Optional brand marks for watermark or logo overlays.
          </p>
          <input
            ref={logoInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            onChange={(e) => void handleLogoSelected(e)}
            className="sr-only"
            aria-label="Upload Brand Kit logo"
          />
          <Button
            variant="secondary"
            size="sm"
            loading={uploadingLogo}
            disabled={!onUploadLogo || uploadingLogo || draft.logos.length >= 12}
            leftIcon={<Upload className="h-3.5 w-3.5" />}
            onClick={() => logoInputRef.current?.click()}
          >
            Upload Logo
          </Button>
        </div>
        {logoError && (
          <p role="alert" className="text-xs text-[var(--status-error)]">
            {logoError}
          </p>
        )}
        {draft.logos.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {draft.logos.map((logo) => {
              const previewUrl = resolveBrandAssetUrl(logo.assetPath);
              return (
                <div
                  key={logo.id}
                  className="flex items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-elevated)] px-2 py-1 text-xs"
                >
                  {previewUrl && (
                    <img
                      src={previewUrl}
                      alt={logo.label}
                      className="h-5 w-5 rounded object-contain"
                    />
                  )}
                  <span className="max-w-[140px] truncate text-[var(--text-primary)]">
                    {logo.label}
                  </span>
                  <IconButton
                    label={`Remove logo ${logo.label}`}
                    size="sm"
                    icon={<Trash2 className="h-3 w-3" />}
                    onClick={() =>
                      onChange({
                        ...draft,
                        logos: draft.logos.filter((l) => l.id !== logo.id),
                        watermark:
                          wm.logoId === logo.id ? { ...wm, logoId: undefined } : draft.watermark,
                      })
                    }
                  />
                </div>
              );
            })}
          </div>
        )}
      </fieldset>

      {/* Optional Watermark — OFF by default */}
      <fieldset className="space-y-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-3">
        <legend className="px-1 text-xs font-semibold text-[var(--text-secondary)]">
          Optional watermark
        </legend>
        <Switch
          checked={wm.enabled}
          onCheckedChange={(checked) =>
            onChange({ ...draft, watermark: { ...wm, enabled: checked } })
          }
          label="Include watermark when applying kit"
          description="OFF by default. P-Snap never adds forced company branding to exports."
        />
        {wm.enabled && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input
              label="Watermark text"
              placeholder="Client Studio"
              value={wm.text ?? ''}
              maxLength={80}
              onChange={(e) => onChange({ ...draft, watermark: { ...wm, text: e.target.value } })}
            />
            <Select
              label="Corner position"
              value={wm.position}
              options={WATERMARK_POSITION_OPTIONS}
              onChange={(e) =>
                onChange({
                  ...draft,
                  watermark: {
                    ...wm,
                    position: e.target.value as BrandWatermarkConfig['position'],
                  },
                })
              }
            />
            <div className="sm:col-span-2">
              <Slider
                label="Opacity"
                value={Math.round(wm.opacity * 100)}
                onValueChange={(value) =>
                  onChange({ ...draft, watermark: { ...wm, opacity: value / 100 } })
                }
                min={10}
                max={100}
                unit="%"
              />
            </div>
          </div>
        )}
      </fieldset>
    </div>
  );
}
