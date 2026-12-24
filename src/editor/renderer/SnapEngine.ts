import type { Rect2D } from '@/editor/layers/geometry';

export interface SnapGuideLine {
  axis: 'x' | 'y';
  position: number;
  start: number;
  end: number;
  kind: 'canvas-edge' | 'canvas-center' | 'sibling-edge' | 'sibling-center' | 'grid';
}

export interface SnapOptions {
  canvasWidth: number;
  canvasHeight: number;
  siblingBounds: readonly Rect2D[];
  threshold?: number;
  snapToCanvas?: boolean;
  snapToSiblings?: boolean;
  gridSize?: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  snappedX: number;
  snappedY: number;
  guides: SnapGuideLine[];
}

interface Candidate {
  delta: number;
  guide: SnapGuideLine;
}

function getEdges(rect: Rect2D): {
  x: [number, number, number];
  y: [number, number, number];
} {
  return {
    x: [rect.x, rect.x + rect.width / 2, rect.x + rect.width],
    y: [rect.y, rect.y + rect.height / 2, rect.y + rect.height],
  };
}

/** Computes snapped translation deltas and overlay guide lines for a moving bounding box. */
export function computeSnap(moving: Rect2D, options: SnapOptions): SnapResult {
  const threshold = options.threshold ?? 6;
  const snapToCanvas = options.snapToCanvas ?? true;
  const snapToSiblings = options.snapToSiblings ?? true;
  const movingEdges = getEdges(moving);

  let bestX: Candidate | null = null;
  let bestY: Candidate | null = null;

  const tryX = (
    target: number,
    source: number,
    start: number,
    end: number,
    kind: SnapGuideLine['kind'],
  ) => {
    const delta = target - source;
    if (Math.abs(delta) <= threshold && (!bestX || Math.abs(delta) < Math.abs(bestX.delta))) {
      bestX = {
        delta,
        guide: {
          axis: 'x',
          position: target,
          start: Math.min(start, moving.y),
          end: Math.max(end, moving.y + moving.height),
          kind,
        },
      };
    }
  };

  const tryY = (
    target: number,
    source: number,
    start: number,
    end: number,
    kind: SnapGuideLine['kind'],
  ) => {
    const delta = target - source;
    if (Math.abs(delta) <= threshold && (!bestY || Math.abs(delta) < Math.abs(bestY.delta))) {
      bestY = {
        delta,
        guide: {
          axis: 'y',
          position: target,
          start: Math.min(start, moving.x),
          end: Math.max(end, moving.x + moving.width),
          kind,
        },
      };
    }
  };

  if (snapToCanvas) {
    const canvasX: Array<[number, SnapGuideLine['kind']]> = [
      [0, 'canvas-edge'],
      [options.canvasWidth / 2, 'canvas-center'],
      [options.canvasWidth, 'canvas-edge'],
    ];
    const canvasY: Array<[number, SnapGuideLine['kind']]> = [
      [0, 'canvas-edge'],
      [options.canvasHeight / 2, 'canvas-center'],
      [options.canvasHeight, 'canvas-edge'],
    ];
    for (const [target, kind] of canvasX) {
      for (const source of movingEdges.x) {
        tryX(target, source, 0, options.canvasHeight, kind);
      }
    }
    for (const [target, kind] of canvasY) {
      for (const source of movingEdges.y) {
        tryY(target, source, 0, options.canvasWidth, kind);
      }
    }
  }

  if (snapToSiblings) {
    for (const sibling of options.siblingBounds) {
      const sibEdges = getEdges(sibling);
      for (let i = 0; i < sibEdges.x.length; i++) {
        const target = sibEdges.x[i]!;
        const kind: SnapGuideLine['kind'] = i === 1 ? 'sibling-center' : 'sibling-edge';
        for (const source of movingEdges.x) {
          tryX(target, source, sibling.y, sibling.y + sibling.height, kind);
        }
      }
      for (let i = 0; i < sibEdges.y.length; i++) {
        const target = sibEdges.y[i]!;
        const kind: SnapGuideLine['kind'] = i === 1 ? 'sibling-center' : 'sibling-edge';
        for (const source of movingEdges.y) {
          tryY(target, source, sibling.x, sibling.x + sibling.width, kind);
        }
      }
    }
  }

  if (options.gridSize && options.gridSize > 0) {
    const g = options.gridSize;
    const gx = Math.round(moving.x / g) * g;
    const gy = Math.round(moving.y / g) * g;
    tryX(gx, moving.x, 0, options.canvasHeight, 'grid');
    tryY(gy, moving.y, 0, options.canvasWidth, 'grid');
  }

  const chosenX = bestX as Candidate | null;
  const chosenY = bestY as Candidate | null;
  const dx = chosenX ? chosenX.delta : 0;
  const dy = chosenY ? chosenY.delta : 0;
  const guides: SnapGuideLine[] = [];
  if (chosenX) guides.push(chosenX.guide);
  if (chosenY) guides.push(chosenY.guide);

  return {
    dx,
    dy,
    snappedX: moving.x + dx,
    snappedY: moving.y + dy,
    guides,
  };
}
