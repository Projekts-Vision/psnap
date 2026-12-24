import type { StudioDocument, StudioLayer } from '@/domain/documents';
import type { CanvasContext2D, Rect2D } from './geometry';

export type AssetSource = CanvasImageSource;

/** Asset lookup map accepting either a Record or a ReadonlyMap for preview and export callers. */
export type AssetRegistry =
  Readonly<Record<string, AssetSource | undefined>> | ReadonlyMap<string, AssetSource>;

export interface LayerRenderContext {
  ctx: CanvasContext2D;
  doc: StudioDocument;
  assets: AssetRegistry;
  /** Optional textures map keyed by textureId (falls back to assets if omitted). */
  textures?: AssetRegistry;
  /** Underlying rendered canvas snapshot (used by magnifier loupe and blur/pixelate redactions). */
  backdropCanvas?: CanvasImageSource | null;
  /** Scale factor applied by the active viewport/export transform. */
  renderScale: number;
  /** True only in interactive Studio preview; always false for exports. */
  isPreview: boolean;
  /** Active tile clip in document coordinates (for tiled 4K+ export). */
  tileRect?: Rect2D;
  /** Guard against cyclic group/frame references. */
  visited: Set<string>;
}

export function lookupAsset(
  registry: AssetRegistry | undefined,
  id: string,
): AssetSource | undefined {
  if (!registry || !id) return undefined;
  if (registry instanceof Map) {
    return (registry as ReadonlyMap<string, AssetSource>).get(id);
  }
  return (registry as Readonly<Record<string, AssetSource | undefined>>)[id];
}

export function getSourceSize(source: CanvasImageSource): { width: number; height: number } {
  const rec = source as {
    width?: number | { baseVal?: { value?: number } };
    height?: number | { baseVal?: { value?: number } };
    naturalWidth?: number;
    naturalHeight?: number;
    videoWidth?: number;
    videoHeight?: number;
  };
  const rawW = typeof rec.width === 'number' ? rec.width : rec.width?.baseVal?.value;
  const rawH = typeof rec.height === 'number' ? rec.height : rec.height?.baseVal?.value;
  const width = rec.naturalWidth || rec.videoWidth || rawW || 0;
  const height = rec.naturalHeight || rec.videoHeight || rawH || 0;
  return { width, height };
}

export function applyShadowStyle(ctx: CanvasContext2D, shadow: StudioLayer['shadow']): void {
  if (!shadow || (shadow.blur <= 0 && shadow.offsetX === 0 && shadow.offsetY === 0)) {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    return;
  }
  ctx.shadowColor = shadow.color;
  ctx.shadowBlur = shadow.blur;
  ctx.shadowOffsetX = shadow.offsetX;
  ctx.shadowOffsetY = shadow.offsetY;
}

export function clearShadow(ctx: CanvasContext2D): void {
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
}

export function supportsCanvasFilter(ctx: CanvasContext2D): boolean {
  return 'filter' in ctx && typeof ctx.filter === 'string';
}

export function setCanvasFilter(ctx: CanvasContext2D, filterValue: string): void {
  if (supportsCanvasFilter(ctx)) {
    ctx.filter = filterValue;
  }
}

export function createScratchCanvas(
  width: number,
  height: number,
): (HTMLCanvasElement | OffscreenCanvas) | null {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(w, h);
  }
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    return canvas;
  }
  return null;
}

export function getScratchContext(
  canvas: HTMLCanvasElement | OffscreenCanvas,
): CanvasContext2D | null {
  return canvas.getContext('2d') as CanvasContext2D | null;
}
