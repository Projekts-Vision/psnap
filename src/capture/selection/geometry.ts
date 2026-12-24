export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ViewportBounds {
  width: number;
  height: number;
}

export type AspectRatioLock = 'free' | '16:9' | '4:3' | '1:1' | '9:16';

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export interface SnapTargets {
  vertical: number[];
  horizontal: number[];
}

export interface SnapResult {
  value: number;
  snapped: boolean;
  guide?: number;
}

export interface SnapRectResult {
  rect: Rect;
  guideX?: number;
  guideY?: number;
}

export const ASPECT_RATIO_VALUES: Record<Exclude<AspectRatioLock, 'free'>, number> = {
  '16:9': 16 / 9,
  '4:3': 4 / 3,
  '1:1': 1,
  '9:16': 9 / 16,
};

export function normalizeRect(x1: number, y1: number, x2: number, y2: number): Rect {
  const x = Math.min(x1, x2);
  const y = Math.min(y1, y2);
  return {
    x,
    y,
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

export function clampNumber(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

export function clampRectToViewport(rect: Rect, bounds: ViewportBounds): Rect {
  const maxW = Math.max(0, bounds.width);
  const maxH = Math.max(0, bounds.height);
  const width = clampNumber(rect.width, 0, maxW);
  const height = clampNumber(rect.height, 0, maxH);
  const x = clampNumber(rect.x, 0, Math.max(0, maxW - width));
  const y = clampNumber(rect.y, 0, Math.max(0, maxH - height));
  return { x, y, width, height };
}

export function constrainAspectRatio(
  anchorX: number,
  anchorY: number,
  cursorX: number,
  cursorY: number,
  lock: AspectRatioLock,
): Rect {
  if (lock === 'free') {
    return normalizeRect(anchorX, anchorY, cursorX, cursorY);
  }

  const ratio = ASPECT_RATIO_VALUES[lock];
  const dx = cursorX - anchorX;
  const dy = cursorY - anchorY;
  const signX = dx < 0 ? -1 : 1;
  const signY = dy < 0 ? -1 : 1;

  let width = Math.abs(dx);
  let height = Math.abs(dy);

  if (height === 0 || width / height > ratio) {
    height = width / ratio;
  } else {
    width = height * ratio;
  }

  return normalizeRect(anchorX, anchorY, anchorX + width * signX, anchorY + height * signY);
}

export function resizeRectByHandle(
  start: Rect,
  handle: ResizeHandle,
  deltaX: number,
  deltaY: number,
  lock: AspectRatioLock,
  bounds: ViewportBounds,
  minSize = 8,
): Rect {
  let left = start.x;
  let top = start.y;
  let right = start.x + start.width;
  let bottom = start.y + start.height;

  if (handle.includes('w')) left += deltaX;
  if (handle.includes('e')) right += deltaX;
  if (handle.includes('n')) top += deltaY;
  if (handle.includes('s')) bottom += deltaY;

  if (lock !== 'free') {
    const ratio = ASPECT_RATIO_VALUES[lock];
    const anchorX = handle.includes('w') ? right : left;
    const anchorY = handle.includes('n') ? bottom : top;
    const isHorizontalEdge = handle === 'n' || handle === 's';
    const isVerticalEdge = handle === 'e' || handle === 'w';

    if (isHorizontalEdge) {
      const h = Math.max(minSize, Math.abs(handle === 'n' ? bottom - top : bottom - top));
      const w = h * ratio;
      const centerX = start.x + start.width / 2;
      return clampRectToViewport(
        {
          x: centerX - w / 2,
          y: handle === 'n' ? anchorY - h : anchorY,
          width: w,
          height: h,
        },
        bounds,
      );
    }

    if (isVerticalEdge) {
      const w = Math.max(minSize, Math.abs(right - left));
      const h = w / ratio;
      const centerY = start.y + start.height / 2;
      return clampRectToViewport(
        {
          x: handle === 'w' ? anchorX - w : anchorX,
          y: centerY - h / 2,
          width: w,
          height: h,
        },
        bounds,
      );
    }

    const cursorX = handle.includes('w') ? left : right;
    const cursorY = handle.includes('n') ? top : bottom;
    const constrained = constrainAspectRatio(anchorX, anchorY, cursorX, cursorY, lock);
    return clampRectToViewport(constrained, bounds);
  }

  if (right - left < minSize) {
    if (handle.includes('w')) left = right - minSize;
    else right = left + minSize;
  }
  if (bottom - top < minSize) {
    if (handle.includes('n')) top = bottom - minSize;
    else bottom = top + minSize;
  }

  // Clamp moving edges to viewport bounds so the anchored opposite edge never shifts.
  if (handle.includes('w')) left = clampNumber(left, 0, Math.max(0, right - minSize));
  if (handle.includes('e'))
    right = clampNumber(right, Math.min(bounds.width, left + minSize), bounds.width);
  if (handle.includes('n')) top = clampNumber(top, 0, Math.max(0, bottom - minSize));
  if (handle.includes('s'))
    bottom = clampNumber(bottom, Math.min(bounds.height, top + minSize), bounds.height);

  return clampRectToViewport(normalizeRect(left, top, right, bottom), bounds);
}

export function nudgeRect(rect: Rect, dx: number, dy: number, bounds: ViewportBounds): Rect {
  return clampRectToViewport(
    {
      x: Math.round(rect.x + dx),
      y: Math.round(rect.y + dy),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    },
    bounds,
  );
}

export function snapCoordinate(
  value: number,
  candidates: readonly number[],
  threshold = 6,
): SnapResult {
  let bestDelta = threshold + 1;
  let bestTarget: number | undefined;

  for (const candidate of candidates) {
    const delta = Math.abs(candidate - value);
    if (delta <= threshold && delta < bestDelta) {
      bestDelta = delta;
      bestTarget = candidate;
    }
  }

  if (bestTarget === undefined) {
    return { value, snapped: false };
  }
  return { value: bestTarget, snapped: true, guide: bestTarget };
}

export function snapRectMove(rect: Rect, targets: SnapTargets, threshold = 6): SnapRectResult {
  let x = rect.x;
  let y = rect.y;
  let guideX: number | undefined;
  let guideY: number | undefined;

  const leftSnap = snapCoordinate(rect.x, targets.vertical, threshold);
  const rightSnap = snapCoordinate(rect.x + rect.width, targets.vertical, threshold);
  if (
    leftSnap.snapped &&
    (!rightSnap.snapped ||
      Math.abs(leftSnap.value - rect.x) <= Math.abs(rightSnap.value - (rect.x + rect.width)))
  ) {
    x = leftSnap.value;
    guideX = leftSnap.guide;
  } else if (rightSnap.snapped) {
    x = rightSnap.value - rect.width;
    guideX = rightSnap.guide;
  }

  const topSnap = snapCoordinate(rect.y, targets.horizontal, threshold);
  const bottomSnap = snapCoordinate(rect.y + rect.height, targets.horizontal, threshold);
  if (
    topSnap.snapped &&
    (!bottomSnap.snapped ||
      Math.abs(topSnap.value - rect.y) <= Math.abs(bottomSnap.value - (rect.y + rect.height)))
  ) {
    y = topSnap.value;
    guideY = topSnap.guide;
  } else if (bottomSnap.snapped) {
    y = bottomSnap.value - rect.height;
    guideY = bottomSnap.guide;
  }

  return { rect: { ...rect, x, y }, guideX, guideY };
}

export function formatDimensions(rect: Rect, dpr: number): { css: string; px: string } {
  const cw = Math.round(rect.width);
  const ch = Math.round(rect.height);
  const pw = Math.round(rect.width * dpr);
  const ph = Math.round(rect.height * dpr);
  return {
    css: `${cw} × ${ch}`,
    px: `${pw} × ${ph}px`,
  };
}
