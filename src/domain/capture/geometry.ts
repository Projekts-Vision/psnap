import type { Dimensions, Point, Rectangle } from './types';

export const MAX_CANVAS_DIMENSION = 16384;
export const DEFAULT_MAX_TILE_DIMENSION = 16384;
export const RGBA_BYTES_PER_PIXEL = 4;
export const DEFAULT_MAX_BUFFER_BYTES = 256 * 1024 * 1024;

export interface StitchTile {
  index: number;
  row: number;
  column: number;
  segmentIndex: number;
  scrollX: number;
  scrollY: number;
  cssRect: Rectangle;
  sourceCropRect: Rectangle;
  destRect: Rectangle;
}

export interface CanvasSegment {
  index: number;
  row: number;
  column: number;
  rect: Rectangle;
}

export interface StitchTilePlanOptions {
  contentWidth: number;
  contentHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  dpr?: number;
  overlapCss?: number;
  maxTileDimension?: number;
}

export interface StitchTilePlan {
  cssDimensions: Dimensions;
  pixelDimensions: Dimensions;
  devicePixelRatio: number;
  tiles: StitchTile[];
  segments: CanvasSegment[];
  isSegmented: boolean;
}

function validateDpr(dpr: number): number {
  if (!Number.isFinite(dpr) || dpr <= 0) {
    return 1;
  }
  return dpr;
}

export function cssToRaster(value: number, dpr = 1): number {
  return Math.round(value * validateDpr(dpr));
}

export function rasterToCss(value: number, dpr = 1): number {
  return value / validateDpr(dpr);
}

export function scaleDimensionsToRaster(dims: Dimensions, dpr = 1): Dimensions {
  const scale = validateDpr(dpr);
  return {
    width: Math.max(1, Math.round(dims.width * scale)),
    height: Math.max(1, Math.round(dims.height * scale)),
  };
}

export function scaleRectToRaster(rect: Rectangle, dpr = 1): Rectangle {
  const scale = validateDpr(dpr);
  const left = Math.floor(rect.x * scale);
  const top = Math.floor(rect.y * scale);
  const right = Math.ceil((rect.x + rect.width) * scale);
  const bottom = Math.ceil((rect.y + rect.height) * scale);
  return {
    x: left,
    y: top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

export function normalizeRect(start: Point, end: Point): Rectangle {
  const x = Math.min(start.x, end.x);
  const y = Math.min(start.y, end.y);
  return {
    x,
    y,
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

export function clampRect(rect: Rectangle, bounds: Rectangle): Rectangle {
  const minX = bounds.x;
  const minY = bounds.y;
  const maxX = bounds.x + bounds.width;
  const maxY = bounds.y + bounds.height;
  const x = Math.max(minX, Math.min(rect.x, maxX));
  const y = Math.max(minY, Math.min(rect.y, maxY));
  const right = Math.max(x, Math.min(rect.x + rect.width, maxX));
  const bottom = Math.max(y, Math.min(rect.y + rect.height, maxY));
  return {
    x,
    y,
    width: right - x,
    height: bottom - y,
  };
}

export function rectIntersection(a: Rectangle, b: Rectangle): Rectangle | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right <= x || bottom <= y) {
    return null;
  }
  return { x, y, width: right - x, height: bottom - y };
}

export function snapValue(value: number, targets: readonly number[], threshold = 6): number {
  let best = value;
  let bestDist = threshold + 1;
  for (const target of targets) {
    const dist = Math.abs(value - target);
    if (dist <= threshold && dist < bestDist) {
      best = target;
      bestDist = dist;
    }
  }
  return best;
}

export function snapRect(
  rect: Rectangle,
  guidesX: readonly number[],
  guidesY: readonly number[],
  threshold = 6,
): Rectangle {
  const snappedLeft = snapValue(rect.x, guidesX, threshold);
  const snappedTop = snapValue(rect.y, guidesY, threshold);
  const snappedRight = snapValue(rect.x + rect.width, guidesX, threshold);
  const snappedBottom = snapValue(rect.y + rect.height, guidesY, threshold);

  const x =
    snappedLeft !== rect.x
      ? snappedLeft
      : snappedRight !== rect.x + rect.width
        ? snappedRight - rect.width
        : rect.x;
  const y =
    snappedTop !== rect.y
      ? snappedTop
      : snappedBottom !== rect.y + rect.height
        ? snappedBottom - rect.height
        : rect.y;

  return { x, y, width: rect.width, height: rect.height };
}

export function fitDimensions(source: Dimensions, container: Dimensions): Dimensions {
  if (source.width <= 0 || source.height <= 0 || container.width <= 0 || container.height <= 0) {
    return { width: 0, height: 0 };
  }
  const ratio = Math.min(container.width / source.width, container.height / source.height);
  return {
    width: Math.max(1, Math.round(source.width * ratio)),
    height: Math.max(1, Math.round(source.height * ratio)),
  };
}

export function estimateRgbaBytes(dims: Dimensions, buffers = 1): number {
  const width = Math.max(0, Math.ceil(dims.width));
  const height = Math.max(0, Math.ceil(dims.height));
  const count = Math.max(0, buffers);
  return width * height * RGBA_BYTES_PER_PIXEL * count;
}

export function isMemoryWithinBudget(
  dims: Dimensions,
  buffers = 1,
  maxBytes = DEFAULT_MAX_BUFFER_BYTES,
): boolean {
  return estimateRgbaBytes(dims, buffers) <= maxBytes;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${unitIndex === 0 ? value : value.toFixed(1)} ${units[unitIndex] ?? 'B'}`;
}

export function computeCanvasSegments(
  totalWidth: number,
  totalHeight: number,
  maxDimension = MAX_CANVAS_DIMENSION,
): CanvasSegment[] {
  const safeMax = Math.max(1, Math.floor(maxDimension));
  const width = Math.max(1, Math.ceil(totalWidth));
  const height = Math.max(1, Math.ceil(totalHeight));
  const segments: CanvasSegment[] = [];

  let row = 0;
  for (let y = 0; y < height; y += safeMax) {
    const segHeight = Math.min(safeMax, height - y);
    let col = 0;
    for (let x = 0; x < width; x += safeMax) {
      const segWidth = Math.min(safeMax, width - x);
      segments.push({
        index: segments.length,
        row,
        column: col,
        rect: { x, y, width: segWidth, height: segHeight },
      });
      col += 1;
    }
    row += 1;
  }
  return segments;
}

function computeAxisStops(total: number, viewport: number, overlap: number): number[] {
  const safeTotal = Math.max(0, total);
  const safeViewport = Math.max(1, viewport);
  if (safeTotal <= safeViewport) {
    return [0];
  }
  const step = Math.max(1, safeViewport - Math.max(0, Math.min(overlap, safeViewport - 1)));
  const maxScroll = safeTotal - safeViewport;
  const stops: number[] = [];
  for (let pos = 0; pos < maxScroll; pos += step) {
    stops.push(Math.round(pos));
  }
  const finalStop = Math.ceil(maxScroll);
  if (stops[stops.length - 1] !== finalStop) {
    stops.push(finalStop);
  }
  return stops;
}

function findSegmentIndex(segments: readonly CanvasSegment[], rect: Rectangle): number {
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  for (const segment of segments) {
    const insideX = centerX >= segment.rect.x && centerX < segment.rect.x + segment.rect.width;
    const insideY = centerY >= segment.rect.y && centerY < segment.rect.y + segment.rect.height;
    if (insideX && insideY) {
      return segment.index;
    }
  }
  return 0;
}

export function computeStitchTiles(options: StitchTilePlanOptions): StitchTilePlan {
  const dpr = validateDpr(options.dpr ?? 1);
  const maxTileDimension = Math.max(
    1,
    Math.floor(options.maxTileDimension ?? DEFAULT_MAX_TILE_DIMENSION),
  );
  const overlapCss = Math.max(0, options.overlapCss ?? 0);
  const contentWidth = Math.max(1, options.contentWidth);
  const contentHeight = Math.max(1, options.contentHeight);
  const viewportWidth = Math.max(1, options.viewportWidth);
  const viewportHeight = Math.max(1, options.viewportHeight);

  const cssDimensions: Dimensions = { width: contentWidth, height: contentHeight };
  const pixelDimensions = scaleDimensionsToRaster(cssDimensions, dpr);
  const segments = computeCanvasSegments(
    pixelDimensions.width,
    pixelDimensions.height,
    maxTileDimension,
  );

  const xStops = computeAxisStops(contentWidth, viewportWidth, overlapCss);
  const yStops = computeAxisStops(contentHeight, viewportHeight, overlapCss);

  const tiles: StitchTile[] = [];
  let coveredBottomPx = 0;

  for (let row = 0; row < yStops.length; row += 1) {
    const scrollY = yStops[row] ?? 0;
    const destTopPx = row === 0 ? 0 : coveredBottomPx;
    const destBottomPx = Math.min(
      pixelDimensions.height,
      row === yStops.length - 1
        ? pixelDimensions.height
        : Math.round((scrollY + viewportHeight) * dpr),
    );
    const tileHeightPx = Math.max(0, destBottomPx - destTopPx);
    const sourceCropY = Math.max(0, destTopPx - Math.round(scrollY * dpr));

    let coveredRightPx = 0;
    for (let column = 0; column < xStops.length; column += 1) {
      const scrollX = xStops[column] ?? 0;
      const destLeftPx = column === 0 ? 0 : coveredRightPx;
      const destRightPx = Math.min(
        pixelDimensions.width,
        column === xStops.length - 1
          ? pixelDimensions.width
          : Math.round((scrollX + viewportWidth) * dpr),
      );
      const tileWidthPx = Math.max(0, destRightPx - destLeftPx);
      const sourceCropX = Math.max(0, destLeftPx - Math.round(scrollX * dpr));

      const destRect: Rectangle = {
        x: destLeftPx,
        y: destTopPx,
        width: tileWidthPx,
        height: tileHeightPx,
      };
      const cssRect: Rectangle = {
        x: rasterToCss(destLeftPx, dpr),
        y: rasterToCss(destTopPx, dpr),
        width: rasterToCss(tileWidthPx, dpr),
        height: rasterToCss(tileHeightPx, dpr),
      };

      tiles.push({
        index: tiles.length,
        row,
        column,
        segmentIndex: findSegmentIndex(segments, destRect),
        scrollX,
        scrollY,
        cssRect,
        sourceCropRect: {
          x: sourceCropX,
          y: sourceCropY,
          width: tileWidthPx,
          height: tileHeightPx,
        },
        destRect,
      });

      coveredRightPx = destRightPx;
    }

    coveredBottomPx = destBottomPx;
  }

  return {
    cssDimensions,
    pixelDimensions,
    devicePixelRatio: dpr,
    tiles,
    segments,
    isSegmented: segments.length > 1,
  };
}
