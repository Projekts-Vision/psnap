import React from 'react';
import type {
  AlignMode,
  BackgroundDefinition,
  DistributeAxis,
  FrameKind,
  LayerTransform,
  RedactionMode,
  StudioCanvas,
  StudioDocument,
  StudioLayer,
} from '@/domain/documents';
import {
  AlertTriangle,
  AlignCenter,
  AlignLeft,
  AlignRight,
  Copy,
  ShieldCheck,
  Trash2,
} from '@/ui/icons';
import { Badge, Button, Input, Select, Slider, Switch, Textarea } from '@/ui/primitives';
import type { TextureOption } from './studioTypes';

export interface StudioInspectorProps {
  doc: StudioDocument;
  selectedLayers: StudioLayer[];
  textures: TextureOption[];
  onUpdateCanvas: (patch: Partial<StudioCanvas>, label?: string, coalesceKey?: string) => void;
  onUpdateLayer: (
    layerId: string,
    label: string,
    updater: (layer: StudioLayer) => StudioLayer,
    coalesceKey?: string,
  ) => void;
  onTransformLayer: (layerId: string, patch: Partial<LayerTransform>) => void;
  onAlign: (mode: AlignMode) => void;
  onDistribute: (axis: DistributeAxis) => void;
  onGroup: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onAddFrame: (kind: FrameKind) => void;
  onOpenPrivacySanitize: () => void;
}

const GRADIENT_PRESETS: ReadonlyArray<{
  label: string;
  angle: number;
  from: string;
  to: string;
  darkText?: boolean;
}> = [
  { label: 'Obsidian Halo', angle: 135, from: '#0c0c11', to: '#231b3d' },
  { label: 'Lavender Dusk', angle: 135, from: '#1a142d', to: '#4b3a80' },
  { label: 'Graphite Mist', angle: 145, from: '#13131b', to: '#2b2d3c' },
  { label: 'Daylight Stone', angle: 135, from: '#eef0f6', to: '#d8dcf0', darkText: true },
];

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

function isSafeHex(value: string): boolean {
  return HEX_COLOR_RE.test(value.trim());
}

function toPickerHex(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  const trimmed = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed;
  return fallback;
}

function SectionHeading({ children }: { children: React.ReactNode }): React.ReactElement {
  return <h3 className="text-[11.5px] font-semibold text-[var(--text-primary)]">{children}</h3>;
}

function clampFinite(raw: string, min: number, max: number): number | null {
  if (raw.trim() === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  return Math.max(min, Math.min(max, num));
}

export function StudioInspector({
  doc,
  selectedLayers,
  textures,
  onUpdateCanvas,
  onUpdateLayer,
  onTransformLayer,
  onAlign,
  onDistribute,
  onGroup,
  onDuplicate,
  onDelete,
  onAddFrame,
  onOpenPrivacySanitize,
}: StudioInspectorProps): React.ReactElement {
  const single = selectedLayers.length === 1 ? selectedLayers[0] : undefined;

  if (selectedLayers.length > 1) {
    return (
      <div className="flex h-full flex-col gap-4 overflow-y-auto border-l border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5">
        <SectionHeading>{selectedLayers.length} layers selected</SectionHeading>
        <div className="flex flex-col gap-2">
          <span className="text-[11px] text-[var(--text-muted)]">Align</span>
          <div className="grid grid-cols-3 gap-1.5">
            {(['left', 'center-x', 'right', 'top', 'center-y', 'bottom'] as const).map((mode) => (
              <Button key={mode} size="sm" variant="secondary" onClick={() => onAlign(mode)}>
                {mode.replace('-x', ' H').replace('-y', ' V')}
              </Button>
            ))}
          </div>
        </div>
        {selectedLayers.length >= 3 && (
          <div className="flex flex-col gap-2">
            <span className="text-[11px] text-[var(--text-muted)]">Distribute</span>
            <div className="grid grid-cols-2 gap-1.5">
              <Button size="sm" variant="secondary" onClick={() => onDistribute('horizontal')}>
                Horizontal
              </Button>
              <Button size="sm" variant="secondary" onClick={() => onDistribute('vertical')}>
                Vertical
              </Button>
            </div>
          </div>
        )}
        <div className="flex flex-col gap-1.5 border-t border-[var(--border-subtle)] pt-3">
          <Button size="sm" variant="secondary" onClick={onGroup}>
            Group Selection
          </Button>
          <div className="grid grid-cols-2 gap-1.5">
            <Button size="sm" variant="ghost" onClick={onDuplicate} className="gap-1">
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              Duplicate
            </Button>
            <Button size="sm" variant="danger" onClick={onDelete} className="gap-1">
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Delete
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // No selection -> Canvas appearance inspector
  if (!single) {
    const bg = doc.canvas.background;
    const setBg = (next: BackgroundDefinition): void => {
      onUpdateCanvas({ background: next }, 'Change background', 'canvas-bg');
    };
    const paddingVal = doc.canvas.padding?.top ?? 0;

    return (
      <div className="flex h-full flex-col gap-4 overflow-y-auto border-l border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5">
        <SectionHeading>Canvas</SectionHeading>

        <div className="grid grid-cols-2 gap-2">
          <Input
            label="Width (px)"
            type="number"
            min={64}
            max={8192}
            value={String(doc.canvas.width)}
            onChange={(event) => {
              const w = clampFinite(event.target.value, 64, 8192);
              if (w !== null) onUpdateCanvas({ width: w }, 'Resize canvas', 'canvas-size');
            }}
          />
          <Input
            label="Height (px)"
            type="number"
            min={64}
            max={8192}
            value={String(doc.canvas.height)}
            onChange={(event) => {
              const h = clampFinite(event.target.value, 64, 8192);
              if (h !== null) onUpdateCanvas({ height: h }, 'Resize canvas', 'canvas-size');
            }}
          />
        </div>

        <Select
          label="Background"
          value={bg.type}
          onChange={(event) => {
            const type = event.target.value;
            if (type === 'solid') setBg({ type: 'solid', color: '#0c0c11' });
            if (type === 'linear-gradient') {
              setBg({
                type: 'linear-gradient',
                angleDeg: 135,
                stops: [
                  { offset: 0, color: '#0c0c11' },
                  { offset: 1, color: '#231b3d' },
                ],
              });
            }
            if (type === 'radial-gradient') {
              setBg({
                type: 'radial-gradient',
                centerX: 0.5,
                centerY: 0.35,
                radius: 0.85,
                stops: [
                  { offset: 0, color: '#2b204d' },
                  { offset: 1, color: '#050507' },
                ],
              });
            }
            if (type === 'transparent') setBg({ type: 'transparent' });
            if (type === 'texture' && textures[0]) {
              setBg({ type: 'texture', textureId: textures[0].id, opacity: 1, scale: 1 });
            }
          }}
          options={[
            { value: 'solid', label: 'Solid Color' },
            { value: 'linear-gradient', label: 'Linear Gradient' },
            { value: 'radial-gradient', label: 'Radial Gradient' },
            { value: 'texture', label: 'Studio Texture' },
            { value: 'transparent', label: 'Transparent' },
          ]}
        />

        {bg.type === 'solid' && (
          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-[var(--text-muted)]">Color</span>
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label="Canvas solid background color"
                value={toPickerHex(bg.color, '#0c0c11')}
                onChange={(event) => setBg({ type: 'solid', color: event.target.value })}
                className="h-8 w-10 cursor-pointer rounded-[var(--radius-xs)] border border-[var(--border-default)] bg-transparent"
              />
              <Input
                aria-label="Canvas solid background hex value"
                value={bg.color}
                onChange={(event) => {
                  const val = event.target.value;
                  if (isSafeHex(val)) setBg({ type: 'solid', color: val });
                }}
              />
            </div>
          </div>
        )}

        {(bg.type === 'linear-gradient' || bg.type === 'radial-gradient') && (
          <div className="grid grid-cols-2 gap-1.5">
            {GRADIENT_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() =>
                  bg.type === 'radial-gradient'
                    ? setBg({
                        type: 'radial-gradient',
                        centerX: bg.centerX,
                        centerY: bg.centerY,
                        radius: bg.radius,
                        stops: [
                          { offset: 0, color: preset.to },
                          { offset: 1, color: preset.from },
                        ],
                      })
                    : setBg({
                        type: 'linear-gradient',
                        angleDeg: preset.angle,
                        stops: [
                          { offset: 0, color: preset.from },
                          { offset: 1, color: preset.to },
                        ],
                      })
                }
                className={`h-9 rounded-[var(--radius-sm)] border border-[var(--border-default)] text-[10px] font-medium shadow-[var(--shadow-sm)] ${
                  preset.darkText ? 'text-[#111116]' : 'text-white'
                }`}
                style={{
                  background: `linear-gradient(${preset.angle}deg, ${preset.from}, ${preset.to})`,
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
        )}

        {bg.type === 'texture' && textures.length > 0 && (
          <div className="grid grid-cols-2 gap-1.5">
            {textures.map((tex) => (
              <button
                key={tex.id}
                type="button"
                onClick={() => setBg({ type: 'texture', textureId: tex.id, opacity: 1, scale: 1 })}
                className={`overflow-hidden rounded-[var(--radius-sm)] border text-left ${
                  bg.textureId === tex.id
                    ? 'border-[var(--accent-primary)] ring-1 ring-[var(--accent-border)]'
                    : 'border-[var(--border-subtle)]'
                }`}
              >
                <img src={tex.file} alt={tex.name} className="h-11 w-full object-cover" />
                <span className="block truncate px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
                  {tex.name}
                </span>
              </button>
            ))}
          </div>
        )}

        <Slider
          label="Padding (px)"
          min={0}
          max={160}
          value={paddingVal}
          onValueChange={(val) =>
            onUpdateCanvas(
              { padding: { top: val, right: val, bottom: val, left: val } },
              'Canvas padding',
              'canvas-padding',
            )
          }
        />

        <Slider
          label="Corner Radius"
          min={0}
          max={48}
          value={doc.canvas.borderRadius ?? 0}
          onValueChange={(val) =>
            onUpdateCanvas({ borderRadius: val }, 'Canvas radius', 'canvas-radius')
          }
        />

        <div className="flex flex-col gap-2 border-t border-[var(--border-subtle)] pt-3">
          <SectionHeading>Add Frame</SectionHeading>
          <div className="grid grid-cols-2 gap-1.5">
            {(['browser', 'desktop', 'tablet', 'mobile'] as const).map((kind) => (
              <Button key={kind} size="sm" variant="secondary" onClick={() => onAddFrame(kind)}>
                {kind.charAt(0).toUpperCase() + kind.slice(1)}
              </Button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Single selected layer — contextual properties only
  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto border-l border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5">
      <div className="flex items-center justify-between gap-2">
        <SectionHeading>{single.name}</SectionHeading>
        <Badge variant="neutral" className="text-[10px] uppercase">
          {single.type}
        </Badge>
      </div>

      {/* Common Transform */}
      <div className="grid grid-cols-2 gap-2">
        <Input
          label="X"
          type="number"
          value={String(Math.round(single.transform.x))}
          onChange={(event) => {
            const val = clampFinite(event.target.value, -16384, 16384);
            if (val !== null) onTransformLayer(single.id, { x: val });
          }}
        />
        <Input
          label="Y"
          type="number"
          value={String(Math.round(single.transform.y))}
          onChange={(event) => {
            const val = clampFinite(event.target.value, -16384, 16384);
            if (val !== null) onTransformLayer(single.id, { y: val });
          }}
        />
        <Input
          label="W"
          type="number"
          min={12}
          value={String(Math.round(single.transform.width))}
          onChange={(event) => {
            const val = clampFinite(event.target.value, 12, 16384);
            if (val !== null) onTransformLayer(single.id, { width: val });
          }}
        />
        <Input
          label="H"
          type="number"
          min={12}
          value={String(Math.round(single.transform.height))}
          onChange={(event) => {
            const val = clampFinite(event.target.value, 12, 16384);
            if (val !== null) onTransformLayer(single.id, { height: val });
          }}
        />
      </div>

      <Slider
        label="Opacity"
        min={0}
        max={100}
        value={Math.round(single.opacity * 100)}
        onValueChange={(val) =>
          onUpdateLayer(
            single.id,
            'Change opacity',
            (layer) => ({ ...layer, opacity: val / 100 }),
            `opacity:${single.id}`,
          )
        }
      />

      <Slider
        label="Rotation (°)"
        min={-180}
        max={180}
        value={Math.round(single.transform.rotation)}
        onValueChange={(val) => onTransformLayer(single.id, { rotation: val })}
      />

      {/* Image-specific controls */}
      {single.type === 'image' && (
        <div className="flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-3">
          <SectionHeading>Image</SectionHeading>
          <Slider
            label="Corner Radius"
            min={0}
            max={64}
            value={single.borderRadius ?? 0}
            onValueChange={(val) =>
              onUpdateLayer(
                single.id,
                'Image radius',
                (l) => ({ ...l, borderRadius: val }),
                `rad:${single.id}`,
              )
            }
          />
          <Select
            label="Fit Mode"
            value={single.fit}
            onChange={(event) =>
              onUpdateLayer(single.id, 'Image fit', (l) =>
                l.type === 'image'
                  ? { ...l, fit: event.target.value as 'cover' | 'contain' | 'fill' }
                  : l,
              )
            }
            options={[
              { value: 'contain', label: 'Contain' },
              { value: 'cover', label: 'Cover' },
              { value: 'fill', label: 'Stretch' },
            ]}
          />

          <div className="flex flex-col gap-2 border-t border-[var(--border-subtle)] pt-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[var(--text-muted)]">Crop (px)</span>
              {single.crop && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateLayer(single.id, 'Reset crop', (l) =>
                      l.type === 'image' ? { ...l, crop: undefined } : l,
                    )
                  }
                  className="text-[10.5px] text-[var(--accent-primary)] hover:underline"
                >
                  Reset
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input
                label="Crop X"
                type="number"
                min={0}
                value={String(Math.round(single.crop?.x ?? 0))}
                onChange={(event) => {
                  const val = clampFinite(event.target.value, 0, 16384);
                  if (val === null) return;
                  onUpdateLayer(
                    single.id,
                    'Crop image',
                    (l) =>
                      l.type === 'image'
                        ? {
                            ...l,
                            crop: {
                              x: val,
                              y: l.crop?.y ?? 0,
                              width: l.crop?.width ?? Math.round(l.transform.width),
                              height: l.crop?.height ?? Math.round(l.transform.height),
                            },
                          }
                        : l,
                    `crop:${single.id}`,
                  );
                }}
              />
              <Input
                label="Crop Y"
                type="number"
                min={0}
                value={String(Math.round(single.crop?.y ?? 0))}
                onChange={(event) => {
                  const val = clampFinite(event.target.value, 0, 16384);
                  if (val === null) return;
                  onUpdateLayer(
                    single.id,
                    'Crop image',
                    (l) =>
                      l.type === 'image'
                        ? {
                            ...l,
                            crop: {
                              x: l.crop?.x ?? 0,
                              y: val,
                              width: l.crop?.width ?? Math.round(l.transform.width),
                              height: l.crop?.height ?? Math.round(l.transform.height),
                            },
                          }
                        : l,
                    `crop:${single.id}`,
                  );
                }}
              />
              <Input
                label="Crop W"
                type="number"
                min={16}
                value={String(Math.round(single.crop?.width ?? single.transform.width))}
                onChange={(event) => {
                  const val = clampFinite(event.target.value, 16, 16384);
                  if (val === null) return;
                  onUpdateLayer(
                    single.id,
                    'Crop image',
                    (l) =>
                      l.type === 'image'
                        ? {
                            ...l,
                            crop: {
                              x: l.crop?.x ?? 0,
                              y: l.crop?.y ?? 0,
                              width: val,
                              height: l.crop?.height ?? Math.round(l.transform.height),
                            },
                          }
                        : l,
                    `crop:${single.id}`,
                  );
                }}
              />
              <Input
                label="Crop H"
                type="number"
                min={16}
                value={String(Math.round(single.crop?.height ?? single.transform.height))}
                onChange={(event) => {
                  const val = clampFinite(event.target.value, 16, 16384);
                  if (val === null) return;
                  onUpdateLayer(
                    single.id,
                    'Crop image',
                    (l) =>
                      l.type === 'image'
                        ? {
                            ...l,
                            crop: {
                              x: l.crop?.x ?? 0,
                              y: l.crop?.y ?? 0,
                              width: l.crop?.width ?? Math.round(l.transform.width),
                              height: val,
                            },
                          }
                        : l,
                    `crop:${single.id}`,
                  );
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Text-specific controls */}
      {single.type === 'text' && (
        <div className="flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-3">
          <SectionHeading>Typography</SectionHeading>
          <Textarea
            label="Text Content"
            rows={3}
            value={single.text}
            onChange={(event) =>
              onUpdateLayer(
                single.id,
                'Edit text',
                (l) => (l.type === 'text' ? { ...l, text: event.target.value } : l),
                `text:${single.id}`,
              )
            }
          />
          <Slider
            label="Font Size"
            min={10}
            max={120}
            value={single.style.fontSize}
            onValueChange={(val) =>
              onUpdateLayer(
                single.id,
                'Font size',
                (l) => (l.type === 'text' ? { ...l, style: { ...l.style, fontSize: val } } : l),
                `fsize:${single.id}`,
              )
            }
          />
          <div className="flex items-center gap-1.5">
            {(['left', 'center', 'right'] as const).map((align) => (
              <Button
                key={align}
                size="sm"
                variant={single.style.align === align ? 'primary' : 'secondary'}
                onClick={() =>
                  onUpdateLayer(single.id, 'Text align', (l) =>
                    l.type === 'text' ? { ...l, style: { ...l.style, align } } : l,
                  )
                }
                aria-label={`Align ${align}`}
                className="flex-1"
              >
                {align === 'left' ? (
                  <AlignLeft className="h-3.5 w-3.5" />
                ) : align === 'center' ? (
                  <AlignCenter className="h-3.5 w-3.5" />
                ) : (
                  <AlignRight className="h-3.5 w-3.5" />
                )}
              </Button>
            ))}
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-[var(--text-muted)]">Text Color</span>
            <input
              type="color"
              aria-label="Text color"
              value={toPickerHex(single.style.color, '#F4F4F8')}
              onChange={(event) =>
                onUpdateLayer(
                  single.id,
                  'Text color',
                  (l) =>
                    l.type === 'text'
                      ? { ...l, style: { ...l.style, color: event.target.value } }
                      : l,
                  `tcol:${single.id}`,
                )
              }
              className="h-8 w-full cursor-pointer rounded-[var(--radius-xs)] border border-[var(--border-default)] bg-transparent"
            />
          </div>
        </div>
      )}

      {/* Frame-specific controls */}
      {single.type === 'frame' && (
        <div className="flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-3">
          <SectionHeading>Device Frame</SectionHeading>
          <Select
            label="Style"
            value={single.frameKind}
            onChange={(event) => {
              const nextKind = event.target.value as FrameKind;
              const chromeHeight =
                nextKind === 'browser' ? 40 : nextKind === 'window-minimal' ? 28 : 0;
              onUpdateLayer(single.id, 'Frame kind', (l) =>
                l.type === 'frame' ? { ...l, frameKind: nextKind, chromeHeight } : l,
              );
            }}
            options={[
              { value: 'browser', label: 'Browser' },
              { value: 'desktop', label: 'Desktop Monitor' },
              { value: 'tablet', label: 'Tablet' },
              { value: 'mobile', label: 'Mobile' },
              { value: 'window-minimal', label: 'Minimal Window' },
            ]}
          />
          <Select
            label="Theme"
            value={single.theme}
            onChange={(event) =>
              onUpdateLayer(single.id, 'Frame theme', (l) =>
                l.type === 'frame' ? { ...l, theme: event.target.value as 'dark' | 'light' } : l,
              )
            }
            options={[
              { value: 'dark', label: 'Dark Chrome' },
              { value: 'light', label: 'Light Chrome' },
            ]}
          />
          {single.frameKind === 'browser' && (
            <Input
              label="Address Label"
              value={single.addressLabel ?? ''}
              onChange={(event) =>
                onUpdateLayer(
                  single.id,
                  'Frame URL',
                  (l) => (l.type === 'frame' ? { ...l, addressLabel: event.target.value } : l),
                  `furl:${single.id}`,
                )
              }
            />
          )}
          <Switch
            checked={single.showControls}
            label="Show window controls"
            onCheckedChange={(checked) =>
              onUpdateLayer(single.id, 'Frame controls', (l) =>
                l.type === 'frame' ? { ...l, showControls: checked } : l,
              )
            }
          />
        </div>
      )}

      {/* Annotation / Shape controls */}
      {(single.type === 'annotation' || single.type === 'shape') && (
        <div className="flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-3">
          <SectionHeading>Style</SectionHeading>
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-[var(--text-muted)]">Stroke</span>
              <input
                type="color"
                aria-label="Stroke color"
                value={toPickerHex(single.stroke?.color, '#B9A6FF')}
                onChange={(event) =>
                  onUpdateLayer(
                    single.id,
                    'Stroke color',
                    (l) =>
                      l.type === 'annotation' || l.type === 'shape'
                        ? {
                            ...l,
                            stroke: {
                              ...(l.stroke ?? { color: '#B9A6FF', width: 2 }),
                              color: event.target.value,
                            },
                          }
                        : l,
                    `scol:${single.id}`,
                  )
                }
                className="h-8 w-full cursor-pointer rounded-[var(--radius-xs)] border border-[var(--border-default)] bg-transparent"
              />
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-[var(--text-muted)]">Fill</span>
              <input
                type="color"
                aria-label="Fill color"
                value={toPickerHex(single.fill, '#13131b')}
                onChange={(event) =>
                  onUpdateLayer(
                    single.id,
                    'Fill color',
                    (l) =>
                      l.type === 'annotation' || l.type === 'shape'
                        ? { ...l, fill: event.target.value }
                        : l,
                    `fcol:${single.id}`,
                  )
                }
                className="h-8 w-full cursor-pointer rounded-[var(--radius-xs)] border border-[var(--border-default)] bg-transparent"
              />
            </div>
          </div>

          {single.stroke && (
            <Slider
              label="Stroke Width"
              min={0}
              max={20}
              value={single.stroke.width}
              onValueChange={(val) =>
                onUpdateLayer(
                  single.id,
                  'Stroke width',
                  (l) =>
                    l.type === 'annotation' || l.type === 'shape'
                      ? {
                          ...l,
                          stroke: { ...(l.stroke ?? { color: '#B9A6FF', width: 2 }), width: val },
                        }
                      : l,
                  `sw:${single.id}`,
                )
              }
            />
          )}
          {single.type === 'annotation' && single.kind === 'step' && (
            <Input
              label="Step Number"
              type="number"
              min={1}
              value={String(single.stepNumber ?? 1)}
              onChange={(event) => {
                const val = clampFinite(event.target.value, 1, 999);
                if (val !== null) {
                  onUpdateLayer(single.id, 'Step number', (l) =>
                    l.type === 'annotation' ? { ...l, stepNumber: Math.round(val) } : l,
                  );
                }
              }}
            />
          )}
          {single.type === 'annotation' &&
            (single.kind === 'callout' || single.kind === 'label') && (
              <Textarea
                label="Label Text"
                rows={2}
                value={single.text ?? ''}
                onChange={(event) =>
                  onUpdateLayer(
                    single.id,
                    'Annotation text',
                    (l) => (l.type === 'annotation' ? { ...l, text: event.target.value } : l),
                    `anntxt:${single.id}`,
                  )
                }
              />
            )}
        </div>
      )}

      {/* Redaction security-critical distinction */}
      {single.type === 'redaction' && (
        <div className="flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-3">
          <SectionHeading>Redaction</SectionHeading>
          <Select
            label="Mode"
            value={single.mode}
            onChange={(event) =>
              onUpdateLayer(single.id, 'Redaction mode', (l) =>
                l.type === 'redaction' ? { ...l, mode: event.target.value as RedactionMode } : l,
              )
            }
            options={[
              { value: 'mask', label: 'Opaque Security Mask' },
              { value: 'blur', label: 'Blur (Visual only)' },
              { value: 'pixelate', label: 'Pixelate (Visual only)' },
            ]}
          />

          {single.mode === 'mask' ? (
            <div className="rounded-[var(--radius-sm)] border border-[var(--status-success)]/35 bg-[var(--status-success-subtle)] p-2 text-[11px] text-[var(--text-primary)]">
              <div className="flex items-center gap-1.5 font-medium">
                <ShieldCheck
                  className="h-3.5 w-3.5 text-[var(--status-success)]"
                  aria-hidden="true"
                />
                Opaque mask selected
              </div>
              <p className="mt-1 text-[10.5px] text-[var(--text-secondary)]">
                Run Permanent Sanitize before sharing to overwrite original pixels permanently.
              </p>
            </div>
          ) : (
            <div className="rounded-[var(--radius-sm)] border border-[var(--status-warning)]/40 bg-[var(--status-warning-subtle)] p-2 text-[11px] text-[var(--text-primary)]">
              <div className="flex items-center gap-1.5 font-medium">
                <AlertTriangle
                  className="h-3.5 w-3.5 text-[var(--status-warning)]"
                  aria-hidden="true"
                />
                Visual effect only — not secure
              </div>
              <p className="mt-1 text-[10.5px] text-[var(--text-secondary)]">
                Blur and pixelation can sometimes be reversed. Switch to Opaque Mask for sensitive
                data.
              </p>
            </div>
          )}

          {single.mode !== 'mask' && (
            <Slider
              label="Intensity"
              min={4}
              max={48}
              value={single.intensity ?? 14}
              onValueChange={(val) =>
                onUpdateLayer(
                  single.id,
                  'Redaction intensity',
                  (l) => (l.type === 'redaction' ? { ...l, intensity: val } : l),
                  `rint:${single.id}`,
                )
              }
            />
          )}

          <Button size="sm" variant="primary" onClick={onOpenPrivacySanitize} className="gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Permanent Sanitize…
          </Button>
        </div>
      )}

      <div className="mt-auto grid grid-cols-2 gap-1.5 border-t border-[var(--border-subtle)] pt-3">
        <Button size="sm" variant="secondary" onClick={onDuplicate} className="gap-1">
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          Duplicate
        </Button>
        <Button size="sm" variant="danger" onClick={onDelete} className="gap-1">
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          Delete
        </Button>
      </div>
    </div>
  );
}
