import type { GroupLayer, StudioDocument, StudioLayer } from '@/domain/documents';
import {
  type Point2D,
  type Rect2D,
  type ResizeHandleId,
  getAxisAlignedBounds,
  getHandlePositions,
  hitTestAnnotationLayer,
  hitTestFrameLayer,
  hitTestImageLayer,
  hitTestRedactionLayer,
  hitTestShapeLayer,
  hitTestTextLayer,
  pointInRect,
  rectsIntersect,
  worldToLocal,
} from '@/editor/layers';

export type HitTarget =
  | { kind: 'handle'; layerId: string; handle: ResizeHandleId | 'rotate' }
  | { kind: 'layer'; layerId: string; groupId?: string }
  | { kind: 'canvas' };

export interface HitTestOptions {
  /** Current viewport zoom (used to keep handle hit radii consistent in screen pixels). */
  zoom?: number;
  /** Currently selected layer IDs (handles are checked first on single selection). */
  selectedIds?: readonly string[];
  /** Screen-space hit radius for resize/rotate handles. Defaults to 10px. */
  handleRadiusPx?: number;
  /** Allow hitting locked layers (e.g. for inspection). Defaults to false. */
  includeLocked?: boolean;
}

function hitTestSingleLayer(point: Point2D, layer: StudioLayer): boolean {
  if (!layer.visible) return false;
  switch (layer.type) {
    case 'image':
      return hitTestImageLayer(point, layer);
    case 'text':
      return hitTestTextLayer(point, layer);
    case 'shape':
      return hitTestShapeLayer(point, layer);
    case 'annotation':
      return hitTestAnnotationLayer(point, layer);
    case 'frame':
      return hitTestFrameLayer(point, layer);
    case 'redaction':
      return hitTestRedactionLayer(point, layer);
    case 'group': {
      const local = worldToLocal(point, layer.transform);
      return pointInRect(local, {
        x: 0,
        y: 0,
        width: layer.transform.width,
        height: layer.transform.height,
      });
    }
  }
}

/** Tests whether a world-space point hits any of the 8 resize handles or the rotation handle of a layer. */
export function hitTestHandles(
  worldPoint: Point2D,
  layer: StudioLayer,
  zoom = 1,
  handleRadiusPx = 10,
): ResizeHandleId | 'rotate' | null {
  const radiusWorld = handleRadiusPx / Math.max(zoom, 0.05);
  const handles = getHandlePositions(layer.transform, zoom);
  for (const h of handles) {
    if (Math.hypot(worldPoint.x - h.x, worldPoint.y - h.y) <= radiusWorld) {
      return h.id;
    }
  }
  return null;
}

/**
 * Transforms a world-space point into the coordinate space of a group's children,
 * inverting GroupLayerRenderer's forward transform (applyLayerTransform + translate(-g.x, -g.y)).
 */
function worldToGroupSpace(point: Point2D, group: GroupLayer): Point2D {
  const { rotation, scaleX, scaleY, x, y } = group.transform;
  if (rotation === 0 && scaleX === 1 && scaleY === 1) {
    return point;
  }
  const local = worldToLocal(point, group.transform);
  return { x: local.x + x, y: local.y + y };
}

function getAncestorGroups(
  layerId: string,
  childToGroup: Map<string, string>,
  layerById: Map<string, StudioLayer>,
): GroupLayer[] | null {
  const chain: GroupLayer[] = [];
  const seen = new Set<string>([layerId]);
  let parentId = childToGroup.get(layerId);
  while (parentId) {
    if (seen.has(parentId)) break;
    seen.add(parentId);
    const parent = layerById.get(parentId);
    if (!parent || parent.type !== 'group') break;
    if (!parent.visible) return null; // Hidden ancestor group hides all children from hit-testing
    chain.push(parent);
    parentId = childToGroup.get(parentId);
  }
  chain.reverse();
  return chain;
}

function toLayerTestPoint(worldPoint: Point2D, ancestors: readonly GroupLayer[]): Point2D {
  let pt = worldPoint;
  for (const group of ancestors) {
    pt = worldToGroupSpace(pt, group);
  }
  return pt;
}

/**
 * Performs accurate reverse z-order pointer hit-testing for handles, groups, and layers.
 */
export function hitTestDocument(
  worldPoint: Point2D,
  doc: StudioDocument,
  options: HitTestOptions = {},
): HitTarget {
  const zoom = options.zoom ?? 1;
  const handleRadiusPx = options.handleRadiusPx ?? 10;
  const includeLocked = options.includeLocked ?? false;
  const selectedIds = options.selectedIds ?? [];

  const layerById = new Map<string, StudioLayer>();
  const childToGroup = new Map<string, string>();
  for (const layer of doc.layers) {
    layerById.set(layer.id, layer);
    if (layer.type === 'group') {
      for (const childId of layer.childIds) {
        childToGroup.set(childId, layer.id);
      }
    }
  }

  // 1. Check active resize/rotation handles first for single selection
  if (selectedIds.length === 1) {
    const active = layerById.get(selectedIds[0] ?? '');
    if (active && active.visible && (includeLocked || !active.locked)) {
      const ancestors = getAncestorGroups(active.id, childToGroup, layerById);
      if (ancestors) {
        const testPoint = toLayerTestPoint(worldPoint, ancestors);
        const handle = hitTestHandles(testPoint, active, zoom, handleRadiusPx);
        if (handle) {
          return { kind: 'handle', layerId: active.id, handle };
        }
      }
    }
  }

  // 2. Reverse z-order layer hit test (respecting ancestor group visibility & transforms)
  for (let i = doc.layers.length - 1; i >= 0; i--) {
    const layer = doc.layers[i]!;
    if (!layer.visible || (!includeLocked && layer.locked)) continue;
    if (layer.type === 'group') continue; // Test concrete children first
    const ancestors = getAncestorGroups(layer.id, childToGroup, layerById);
    if (!ancestors) continue;
    const testPoint = toLayerTestPoint(worldPoint, ancestors);
    if (hitTestSingleLayer(testPoint, layer)) {
      const groupId = childToGroup.get(layer.id);
      return groupId
        ? { kind: 'layer', layerId: layer.id, groupId }
        : { kind: 'layer', layerId: layer.id };
    }
  }

  // 3. Fallback to group bounds
  for (let i = doc.layers.length - 1; i >= 0; i--) {
    const layer = doc.layers[i]!;
    if (layer.type === 'group' && layer.visible && (includeLocked || !layer.locked)) {
      const ancestors = getAncestorGroups(layer.id, childToGroup, layerById);
      if (!ancestors) continue;
      const testPoint = toLayerTestPoint(worldPoint, ancestors);
      if (hitTestSingleLayer(testPoint, layer)) {
        return { kind: 'layer', layerId: layer.id };
      }
    }
  }

  return { kind: 'canvas' };
}

/** Returns all selectable top-level layer IDs intersecting a world-space marquee rectangle. */
export function hitTestMarquee(
  marquee: Rect2D,
  doc: StudioDocument,
  includeLocked = false,
): string[] {
  const norm: Rect2D = {
    x: marquee.width < 0 ? marquee.x + marquee.width : marquee.x,
    y: marquee.height < 0 ? marquee.y + marquee.height : marquee.y,
    width: Math.abs(marquee.width),
    height: Math.abs(marquee.height),
  };

  const childIds = new Set<string>();
  for (const l of doc.layers) {
    if (l.type === 'group') {
      for (const cid of l.childIds) childIds.add(cid);
    }
  }

  const hits: string[] = [];
  for (const layer of doc.layers) {
    if (!layer.visible || (!includeLocked && layer.locked) || childIds.has(layer.id)) continue;
    if (rectsIntersect(norm, getAxisAlignedBounds(layer.transform))) {
      hits.push(layer.id);
    }
  }
  return hits;
}
