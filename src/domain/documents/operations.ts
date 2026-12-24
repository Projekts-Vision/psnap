import { createId } from '@/shared/utilities';
import type { Rectangle } from '@/domain/capture';
import {
  STUDIO_DOCUMENT_SCHEMA_VERSION,
  type BackgroundDefinition,
  type GroupLayer,
  type LayerTransform,
  type StudioCanvas,
  type StudioDocument,
  type StudioLayer,
} from './types';

export type AlignMode = 'left' | 'center-x' | 'right' | 'top' | 'center-y' | 'bottom';
export type DistributeAxis = 'horizontal' | 'vertical';

export interface CreateStudioDocumentOptions {
  id?: string;
  name?: string;
  width?: number;
  height?: number;
  background?: BackgroundDefinition;
  layers?: StudioLayer[];
  now?: number;
}

function bumpRevision(
  doc: StudioDocument,
  layers: StudioLayer[],
  now = Date.now(),
): StudioDocument {
  return {
    ...doc,
    layers,
    updatedAt: now,
    revision: doc.revision + 1,
  };
}

export function createStudioDocument(options: CreateStudioDocumentOptions = {}): StudioDocument {
  const now = options.now ?? Date.now();
  return {
    schemaVersion: STUDIO_DOCUMENT_SCHEMA_VERSION,
    id: options.id ?? createId('doc'),
    name: options.name ?? 'Untitled Composition',
    canvas: {
      width: options.width ?? 1440,
      height: options.height ?? 900,
      background: options.background ?? { type: 'solid', color: '#050507' },
    },
    layers: options.layers ? [...options.layers] : [],
    createdAt: now,
    updatedAt: now,
    revision: 0,
  };
}

export function getLayerById(doc: StudioDocument, layerId: string): StudioLayer | undefined {
  return doc.layers.find((layer) => layer.id === layerId);
}

export function addLayer(
  doc: StudioDocument,
  layer: StudioLayer,
  index?: number,
  now = Date.now(),
): StudioDocument {
  const next = [...doc.layers];
  if (index === undefined || index < 0 || index >= next.length) {
    next.push(layer);
  } else {
    next.splice(index, 0, layer);
  }
  return bumpRevision(doc, next, now);
}

export function updateLayer(
  doc: StudioDocument,
  layerId: string,
  updater: (layer: StudioLayer) => StudioLayer,
  now = Date.now(),
): StudioDocument {
  let changed = false;
  const next = doc.layers.map((layer) => {
    if (layer.id !== layerId) {
      return layer;
    }
    const updated = updater(layer);
    if (updated !== layer) {
      changed = true;
    }
    return updated;
  });
  return changed ? bumpRevision(doc, next, now) : doc;
}

export function removeLayer(
  doc: StudioDocument,
  layerId: string,
  now = Date.now(),
): StudioDocument {
  const target = getLayerById(doc, layerId);
  if (!target) {
    return doc;
  }
  const removedIds = new Set<string>([layerId]);
  if (target.type === 'group') {
    for (const childId of target.childIds) {
      removedIds.add(childId);
    }
  }
  const next = doc.layers
    .filter((layer) => !removedIds.has(layer.id))
    .map((layer) => {
      if (layer.type === 'group' && layer.childIds.some((id) => removedIds.has(id))) {
        return { ...layer, childIds: layer.childIds.filter((id) => !removedIds.has(id)) };
      }
      if (layer.type === 'frame' && layer.childLayerIds.some((id) => removedIds.has(id))) {
        return {
          ...layer,
          childLayerIds: layer.childLayerIds.filter((id) => !removedIds.has(id)),
        };
      }
      return layer;
    });
  return bumpRevision(doc, next, now);
}

function cloneLayerSubtree(
  layerById: ReadonlyMap<string, StudioLayer>,
  source: StudioLayer,
  assignedId: string,
  parentId: string | undefined,
  offset: { dx: number; dy: number },
  visited: Set<string>,
): StudioLayer[] {
  if (visited.has(source.id)) {
    return [];
  }
  visited.add(source.id);

  const cloned = {
    ...structuredClone(source),
    id: assignedId,
    name: parentId === undefined ? `${source.name} Copy` : source.name,
    transform: {
      ...source.transform,
      x: source.transform.x + offset.dx,
      y: source.transform.y + offset.dy,
    },
  } as StudioLayer;
  if (parentId !== undefined) {
    cloned.parentId = parentId;
  }

  if (cloned.type !== 'group') {
    return [cloned];
  }

  const emittedChildren: StudioLayer[] = [];
  const nextChildIds: string[] = [];
  for (const childId of cloned.childIds) {
    const childSource = layerById.get(childId);
    if (!childSource) continue;
    const newChildId = createId('layer');
    const subtree = cloneLayerSubtree(
      layerById,
      childSource,
      newChildId,
      assignedId,
      offset,
      visited,
    );
    if (subtree.length > 0) {
      nextChildIds.push(newChildId);
      emittedChildren.push(...subtree);
    }
  }
  cloned.childIds = nextChildIds;
  return [...emittedChildren, cloned];
}

export function duplicateLayer(
  doc: StudioDocument,
  layerId: string,
  newId?: string,
  now = Date.now(),
): StudioDocument {
  const index = doc.layers.findIndex((layer) => layer.id === layerId);
  const original = index >= 0 ? doc.layers[index] : undefined;
  if (!original) {
    return doc;
  }
  const assignedId = newId ?? createId('layer');
  if (original.type !== 'group') {
    const copy = {
      ...structuredClone(original),
      id: assignedId,
      name: `${original.name} Copy`,
      transform: {
        ...original.transform,
        x: original.transform.x + 24,
        y: original.transform.y + 24,
      },
    } as StudioLayer;
    return addLayer(doc, copy, index + 1, now);
  }
  const layerById = new Map(doc.layers.map((layer) => [layer.id, layer]));
  const clonedSubtree = cloneLayerSubtree(
    layerById,
    original,
    assignedId,
    original.parentId,
    { dx: 24, dy: 24 },
    new Set<string>(),
  );
  const next = [...doc.layers];
  next.splice(index + 1, 0, ...clonedSubtree);
  return bumpRevision(doc, next, now);
}

export function reorderLayer(
  doc: StudioDocument,
  layerId: string,
  targetIndex: number,
  now = Date.now(),
): StudioDocument {
  const fromIndex = doc.layers.findIndex((layer) => layer.id === layerId);
  if (fromIndex < 0) {
    return doc;
  }
  const clamped = Math.max(0, Math.min(targetIndex, doc.layers.length - 1));
  if (fromIndex === clamped) {
    return doc;
  }
  const next = [...doc.layers];
  const [moved] = next.splice(fromIndex, 1);
  if (!moved) {
    return doc;
  }
  next.splice(clamped, 0, moved);
  return bumpRevision(doc, next, now);
}

export function bringForward(
  doc: StudioDocument,
  layerId: string,
  now = Date.now(),
): StudioDocument {
  const idx = doc.layers.findIndex((layer) => layer.id === layerId);
  return idx < 0 ? doc : reorderLayer(doc, layerId, idx + 1, now);
}

export function sendBackward(
  doc: StudioDocument,
  layerId: string,
  now = Date.now(),
): StudioDocument {
  const idx = doc.layers.findIndex((layer) => layer.id === layerId);
  return idx < 0 ? doc : reorderLayer(doc, layerId, idx - 1, now);
}

export function bringToFront(
  doc: StudioDocument,
  layerId: string,
  now = Date.now(),
): StudioDocument {
  return reorderLayer(doc, layerId, doc.layers.length - 1, now);
}

export function sendToBack(doc: StudioDocument, layerId: string, now = Date.now()): StudioDocument {
  return reorderLayer(doc, layerId, 0, now);
}

export function transformLayer(
  doc: StudioDocument,
  layerId: string,
  patch: Partial<LayerTransform>,
  now = Date.now(),
): StudioDocument {
  return updateLayer(
    doc,
    layerId,
    (layer) => ({ ...layer, transform: { ...layer.transform, ...patch } }),
    now,
  );
}

function collectDescendantIds(
  layerById: ReadonlyMap<string, StudioLayer>,
  group: GroupLayer,
  out: Set<string>,
): void {
  for (const childId of group.childIds) {
    if (out.has(childId)) continue;
    out.add(childId);
    const child = layerById.get(childId);
    if (child && child.type === 'group') {
      collectDescendantIds(layerById, child, out);
    }
  }
}

export function transformLayerWithChildren(
  doc: StudioDocument,
  layerId: string,
  nextTransform: Partial<LayerTransform>,
  now = Date.now(),
): StudioDocument {
  const target = getLayerById(doc, layerId);
  if (!target || target.locked) {
    return doc;
  }
  const old = target.transform;
  const merged: LayerTransform = { ...old, ...nextTransform };
  if (target.type !== 'group') {
    return updateLayer(doc, layerId, (layer) => ({ ...layer, transform: merged }), now);
  }

  const ratioX = old.width > 0 && merged.width !== old.width ? merged.width / old.width : 1;
  const ratioY = old.height > 0 && merged.height !== old.height ? merged.height / old.height : 1;
  const layerById = new Map(doc.layers.map((layer) => [layer.id, layer]));
  const descendants = new Set<string>();
  collectDescendantIds(layerById, target, descendants);

  const next = doc.layers.map((layer) => {
    if (layer.id === layerId) {
      return { ...layer, transform: merged };
    }
    if (!descendants.has(layer.id) || layer.locked) {
      return layer;
    }
    return {
      ...layer,
      transform: {
        ...layer.transform,
        x: merged.x + (layer.transform.x - old.x) * ratioX,
        y: merged.y + (layer.transform.y - old.y) * ratioY,
        width: layer.transform.width * ratioX,
        height: layer.transform.height * ratioY,
      },
    };
  });
  return bumpRevision(doc, next, now);
}

export function updateCanvas(
  doc: StudioDocument,
  patch: Partial<StudioCanvas>,
  now = Date.now(),
): StudioDocument {
  return {
    ...doc,
    canvas: { ...doc.canvas, ...patch },
    updatedAt: now,
    revision: doc.revision + 1,
  };
}

export function computeLayerBounds(layers: readonly StudioLayer[]): Rectangle | null {
  if (layers.length === 0) {
    return null;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const layer of layers) {
    const width = Math.abs(layer.transform.width * layer.transform.scaleX);
    const height = Math.abs(layer.transform.height * layer.transform.scaleY);
    minX = Math.min(minX, layer.transform.x);
    minY = Math.min(minY, layer.transform.y);
    maxX = Math.max(maxX, layer.transform.x + width);
    maxY = Math.max(maxY, layer.transform.y + height);
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

export function groupLayers(
  doc: StudioDocument,
  layerIds: readonly string[],
  options: { id?: string; name?: string; now?: number } = {},
): StudioDocument {
  const uniqueIds = Array.from(new Set(layerIds));
  const members = doc.layers.filter((layer) => uniqueIds.includes(layer.id));
  if (members.length < 2) {
    return doc;
  }
  const bounds = computeLayerBounds(members);
  if (!bounds) {
    return doc;
  }
  const groupId = options.id ?? createId('group');
  const group: GroupLayer = {
    id: groupId,
    type: 'group',
    name: options.name ?? 'Group',
    visible: true,
    locked: false,
    opacity: 1,
    transform: {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
    },
    childIds: members.map((member) => member.id),
    collapsed: false,
  };
  const memberSet = new Set(group.childIds);
  const next = doc.layers.map((layer) =>
    memberSet.has(layer.id) ? { ...layer, parentId: groupId } : layer,
  );
  next.push(group);
  return bumpRevision(doc, next, options.now);
}

export function ungroupLayer(
  doc: StudioDocument,
  groupId: string,
  now = Date.now(),
): StudioDocument {
  const target = getLayerById(doc, groupId);
  if (!target || target.type !== 'group') {
    return doc;
  }
  const childSet = new Set(target.childIds);
  const next = doc.layers
    .filter((layer) => layer.id !== groupId)
    .map((layer) => {
      if (!childSet.has(layer.id)) {
        return layer;
      }
      const { parentId: _removed, ...rest } = layer;
      return rest as StudioLayer;
    });
  return bumpRevision(doc, next, now);
}

function getAlignedPosition(
  layer: StudioLayer,
  bounds: Rectangle,
  mode: AlignMode,
): Partial<LayerTransform> {
  const width = Math.abs(layer.transform.width * layer.transform.scaleX);
  const height = Math.abs(layer.transform.height * layer.transform.scaleY);
  switch (mode) {
    case 'left':
      return { x: bounds.x };
    case 'center-x':
      return { x: bounds.x + (bounds.width - width) / 2 };
    case 'right':
      return { x: bounds.x + bounds.width - width };
    case 'top':
      return { y: bounds.y };
    case 'center-y':
      return { y: bounds.y + (bounds.height - height) / 2 };
    case 'bottom':
      return { y: bounds.y + bounds.height - height };
  }
}

export function alignLayers(
  doc: StudioDocument,
  layerIds: readonly string[],
  mode: AlignMode,
  now = Date.now(),
): StudioDocument {
  const idSet = new Set(layerIds);
  const targets = doc.layers.filter((layer) => idSet.has(layer.id) && !layer.locked);
  if (targets.length === 0) {
    return doc;
  }
  const bounds =
    targets.length === 1
      ? { x: 0, y: 0, width: doc.canvas.width, height: doc.canvas.height }
      : computeLayerBounds(targets);
  if (!bounds) {
    return doc;
  }
  const next = doc.layers.map((layer) =>
    idSet.has(layer.id) && !layer.locked
      ? { ...layer, transform: { ...layer.transform, ...getAlignedPosition(layer, bounds, mode) } }
      : layer,
  );
  return bumpRevision(doc, next, now);
}

export function distributeLayers(
  doc: StudioDocument,
  layerIds: readonly string[],
  axis: DistributeAxis,
  now = Date.now(),
): StudioDocument {
  const idSet = new Set(layerIds);
  const targets = doc.layers.filter((layer) => idSet.has(layer.id) && !layer.locked);
  if (targets.length < 3) {
    return doc;
  }
  const sorted = [...targets].sort((a, b) =>
    axis === 'horizontal' ? a.transform.x - b.transform.x : a.transform.y - b.transform.y,
  );
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (!first || !last) {
    return doc;
  }

  const sizeOf = (layer: StudioLayer): number =>
    axis === 'horizontal'
      ? Math.abs(layer.transform.width * layer.transform.scaleX)
      : Math.abs(layer.transform.height * layer.transform.scaleY);
  const posOf = (layer: StudioLayer): number =>
    axis === 'horizontal' ? layer.transform.x : layer.transform.y;

  const spanStart = posOf(first);
  const spanEnd = posOf(last) + sizeOf(last);
  const totalSize = sorted.reduce((sum, layer) => sum + sizeOf(layer), 0);
  const gap = (spanEnd - spanStart - totalSize) / (sorted.length - 1);

  const updates = new Map<string, number>();
  let cursor = spanStart;
  for (const layer of sorted) {
    updates.set(layer.id, cursor);
    cursor += sizeOf(layer) + gap;
  }

  const next = doc.layers.map((layer) => {
    const newPos = updates.get(layer.id);
    if (newPos === undefined) {
      return layer;
    }
    return {
      ...layer,
      transform:
        axis === 'horizontal'
          ? { ...layer.transform, x: newPos }
          : { ...layer.transform, y: newPos },
    };
  });
  return bumpRevision(doc, next, now);
}

export function collectAssetIds(doc: StudioDocument): string[] {
  const ids = new Set<string>();
  if (doc.canvas.background.type === 'image') {
    ids.add(doc.canvas.background.assetId);
  }
  for (const layer of doc.layers) {
    if (layer.type === 'image') {
      ids.add(layer.assetId);
    }
  }
  return Array.from(ids);
}
