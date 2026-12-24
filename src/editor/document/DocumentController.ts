import {
  STUDIO_DOCUMENT_SCHEMA_VERSION,
  type BackgroundDefinition,
  type GroupLayer,
  type LayerTransform,
  type StudioCanvas,
  type StudioDocument,
  type StudioLayer,
  alignLayers,
  applyDocumentPatch,
  collectAssetIds,
  createDocumentPatch,
  createStudioDocument,
  distributeLayers,
  duplicateLayer,
  getLayerById,
  groupLayers,
  invertDocumentPatch,
  removeLayer,
  reorderLayer,
  studioDocumentSchema,
  transformLayer,
  ungroupLayer,
  updateCanvas,
  updateLayer,
  type AlignMode,
  type CreateStudioDocumentOptions,
  type DistributeAxis,
  type DocumentPatchSet,
} from '@/domain/documents';
import { type Rect2D, getAxisAlignedBounds, unionRects } from '@/editor/layers/geometry';

export interface AspectPreset {
  id: string;
  label: string;
  width: number;
  height: number;
}

export const CANVAS_ASPECT_PRESETS: readonly AspectPreset[] = [
  { id: '16-9-hd', label: '16:9 HD', width: 1920, height: 1080 },
  { id: '16-10-desktop', label: '16:10 Desktop', width: 1440, height: 900 },
  { id: '4-3-classic', label: '4:3 Classic', width: 1600, height: 1200 },
  { id: '1-1-square', label: '1:1 Square', width: 1080, height: 1080 },
  { id: '4-5-portrait', label: '4:5 Portrait', width: 1080, height: 1350 },
  { id: '9-16-story', label: '9:16 Story', width: 1080, height: 1920 },
  { id: 'og-social', label: 'OG Social', width: 1200, height: 630 },
  { id: '4k-uhd', label: '4K UHD', width: 3840, height: 2160 },
];

export interface DocumentAssetRefs {
  assetIds: string[];
  textureIds: string[];
}

export interface ResizeCanvasOptions {
  anchor?: 'top-left' | 'center';
  scaleLayers?: boolean;
  now?: number;
}

export interface FitCanvasOptions {
  padding?: number;
  minWidth?: number;
  minHeight?: number;
  now?: number;
}

/** Creates a valid v1 StudioDocument. */
export function createDocument(options: CreateStudioDocumentOptions = {}): StudioDocument {
  return createStudioDocument(options);
}

/** Deep-clones a StudioDocument cleanly without sharing mutable arrays/objects. */
export function cloneDocument(doc: StudioDocument): StudioDocument {
  return structuredClone(doc);
}

/**
 * Validates and migrates a raw deserialized StudioDocument payload to schemaVersion 1.
 * Throws a ZodError or Error if the payload cannot be safely upgraded.
 */
export function migrateDocument(raw: unknown): StudioDocument {
  if (raw === null || typeof raw !== 'object') {
    throw new Error('Invalid StudioDocument payload: expected an object.');
  }
  const candidate = { ...(raw as Record<string, unknown>) };
  const version = candidate.schemaVersion;

  if (version === undefined || version === 0) {
    // Best-effort v0 -> v1 upgrade: stamp schemaVersion and default revision/timestamps
    const now = Date.now();
    candidate.schemaVersion = STUDIO_DOCUMENT_SCHEMA_VERSION;
    if (typeof candidate.revision !== 'number') candidate.revision = 0;
    if (typeof candidate.createdAt !== 'number') candidate.createdAt = now;
    if (typeof candidate.updatedAt !== 'number') candidate.updatedAt = now;
    if (!Array.isArray(candidate.layers)) candidate.layers = [];
  } else if (version !== STUDIO_DOCUMENT_SCHEMA_VERSION) {
    throw new Error(`Unsupported StudioDocument schemaVersion: ${String(version)}`);
  }

  return studioDocumentSchema.parse(candidate);
}

/** Extracts all referenced binary asset IDs and bundled texture IDs from a document. */
export function extractDocumentAssetRefs(doc: StudioDocument): DocumentAssetRefs {
  const assetIds = collectAssetIds(doc);
  const textureIds =
    doc.canvas.background.type === 'texture' ? [doc.canvas.background.textureId] : [];
  return { assetIds, textureIds };
}

/** Computes the rotated axis-aligned bounding box of a single layer (recursing into groups). */
export function getLayerRotatedBounds(
  doc: StudioDocument,
  layer: StudioLayer,
  visited = new Set<string>(),
): Rect2D {
  if (layer.type === 'group' && !visited.has(layer.id)) {
    visited.add(layer.id);
    const layerMap = new Map<string, StudioLayer>();
    for (const l of doc.layers) layerMap.set(l.id, l);

    const childRects: Rect2D[] = [];
    for (const childId of layer.childIds) {
      const child = layerMap.get(childId);
      if (child && child.visible) {
        childRects.push(getLayerRotatedBounds(doc, child, visited));
      }
    }
    visited.delete(layer.id);
    const combined = unionRects(childRects);
    if (combined) return combined;
  }
  return getAxisAlignedBounds(layer.transform);
}

/** Computes the combined axis-aligned bounding box for a set of selected layer IDs. */
export function getSelectionBounds(
  doc: StudioDocument,
  layerIds: readonly string[],
): Rect2D | null {
  if (layerIds.length === 0) return null;
  const idSet = new Set(layerIds);
  const rects: Rect2D[] = [];
  for (const layer of doc.layers) {
    if (idSet.has(layer.id)) {
      rects.push(getLayerRotatedBounds(doc, layer));
    }
  }
  return unionRects(rects);
}

/** Computes the combined bounds of all visible content layers in the document. */
export function getContentBounds(doc: StudioDocument): Rect2D | null {
  const visible = doc.layers.filter((l) => l.visible);
  if (visible.length === 0) return null;
  return unionRects(visible.map((l) => getLayerRotatedBounds(doc, l)));
}

/** Resizes the document canvas, optionally scaling or recentering existing layers. */
export function resizeCanvas(
  doc: StudioDocument,
  width: number,
  height: number,
  options: ResizeCanvasOptions = {},
): StudioDocument {
  const nextW = Math.max(1, Math.min(16384, Math.round(width)));
  const nextH = Math.max(1, Math.min(16384, Math.round(height)));
  const now = options.now ?? Date.now();
  const anchor = options.anchor ?? 'center';
  const prevW = doc.canvas.width;
  const prevH = doc.canvas.height;

  if (nextW === prevW && nextH === prevH) return doc;

  let nextLayers = doc.layers;
  if (options.scaleLayers) {
    const sx = nextW / Math.max(1, prevW);
    const sy = nextH / Math.max(1, prevH);
    nextLayers = doc.layers.map((layer) => ({
      ...layer,
      transform: {
        ...layer.transform,
        x: layer.transform.x * sx,
        y: layer.transform.y * sy,
        width: layer.transform.width * sx,
        height: layer.transform.height * sy,
      },
    }));
  } else if (anchor === 'center') {
    const dx = (nextW - prevW) / 2;
    const dy = (nextH - prevH) / 2;
    nextLayers = doc.layers.map((layer) => ({
      ...layer,
      transform: {
        ...layer.transform,
        x: layer.transform.x + dx,
        y: layer.transform.y + dy,
      },
    }));
  }

  return {
    ...doc,
    canvas: {
      ...doc.canvas,
      width: nextW,
      height: nextH,
    },
    layers: nextLayers,
    updatedAt: now,
    revision: doc.revision + 1,
  };
}

/** Fits the canvas tightly around all visible layers with uniform padding. */
export function fitCanvasToContent(
  doc: StudioDocument,
  options: FitCanvasOptions = {},
): StudioDocument {
  const bounds = getContentBounds(doc);
  if (!bounds) return doc;
  const pad = Math.max(0, options.padding ?? 48);
  const targetW = Math.max(options.minWidth ?? 64, Math.ceil(bounds.width + pad * 2));
  const targetH = Math.max(options.minHeight ?? 64, Math.ceil(bounds.height + pad * 2));
  const dx = pad - bounds.x + (targetW - (bounds.width + pad * 2)) / 2;
  const dy = pad - bounds.y + (targetH - (bounds.height + pad * 2)) / 2;
  const now = options.now ?? Date.now();

  return {
    ...doc,
    canvas: {
      ...doc.canvas,
      width: Math.min(16384, targetW),
      height: Math.min(16384, targetH),
    },
    layers: doc.layers.map((layer) => ({
      ...layer,
      transform: {
        ...layer.transform,
        x: layer.transform.x + dx,
        y: layer.transform.y + dy,
      },
    })),
    updatedAt: now,
    revision: doc.revision + 1,
  };
}

/** Convenience controller wrapping immutable domain operations + HistoryManager patch generation. */
export const DocumentController = {
  create: createDocument,
  clone: cloneDocument,
  migrate: migrateDocument,
  extractAssetRefs: extractDocumentAssetRefs,
  getLayerById,
  getLayerBounds: getLayerRotatedBounds,
  getSelectionBounds,
  getContentBounds,
  resizeCanvas,
  fitCanvasToContent,
  applyBackground(
    doc: StudioDocument,
    background: BackgroundDefinition,
    now?: number,
  ): StudioDocument {
    return updateCanvas(doc, { background }, now);
  },
  updateCanvas(doc: StudioDocument, patch: Partial<StudioCanvas>, now?: number): StudioDocument {
    return updateCanvas(doc, patch, now);
  },
  updateLayer,
  removeLayer,
  duplicateLayer,
  reorderLayer,
  transformLayer(
    doc: StudioDocument,
    layerId: string,
    patch: Partial<LayerTransform>,
    now?: number,
  ): StudioDocument {
    return transformLayer(doc, layerId, patch, now);
  },
  groupLayers,
  ungroupLayer,
  alignLayers(
    doc: StudioDocument,
    layerIds: readonly string[],
    mode: AlignMode,
    now?: number,
  ): StudioDocument {
    return alignLayers(doc, layerIds, mode, now);
  },
  distributeLayers(
    doc: StudioDocument,
    layerIds: readonly string[],
    axis: DistributeAxis,
    now?: number,
  ): StudioDocument {
    return distributeLayers(doc, layerIds, axis, now);
  },
  /** Returns child layers of a group in rendering order. */
  getGroupChildren(doc: StudioDocument, group: GroupLayer): StudioLayer[] {
    const byId = new Map<string, StudioLayer>();
    for (const l of doc.layers) byId.set(l.id, l);
    const children: StudioLayer[] = [];
    for (const id of group.childIds) {
      const child = byId.get(id);
      if (child) children.push(child);
    }
    return children;
  },
  createPatch(before: StudioDocument, after: StudioDocument, label?: string): DocumentPatchSet {
    return createDocumentPatch(before, after, label);
  },
  applyPatch: applyDocumentPatch,
  invertPatch: invertDocumentPatch,
  createTransformPatch(
    doc: StudioDocument,
    layerId: string,
    patch: Partial<LayerTransform>,
    label = 'Transform Layer',
  ): { next: StudioDocument; patchSet: DocumentPatchSet } {
    const next = transformLayer(doc, layerId, patch);
    return { next, patchSet: createDocumentPatch(doc, next, label) };
  },
};
