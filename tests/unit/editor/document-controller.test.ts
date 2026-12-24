import { describe, expect, it } from 'vitest';
import type {
  GroupLayer,
  ImageLayer,
  ShapeLayer,
  StudioDocument,
  TextLayer,
} from '@/domain/documents';
import { addLayer } from '@/domain/documents';
import {
  CANVAS_ASPECT_PRESETS,
  DocumentController,
  cloneDocument,
  createDocument,
  extractDocumentAssetRefs,
  fitCanvasToContent,
  getContentBounds,
  getLayerRotatedBounds,
  getSelectionBounds,
  migrateDocument,
  resizeCanvas,
} from '@/editor/document';

function makeRectShape(
  id: string,
  x: number,
  y: number,
  w = 100,
  h = 60,
  rotation = 0,
): ShapeLayer {
  return {
    id,
    name: `Shape ${id}`,
    type: 'shape',
    shape: 'rect',
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x, y, width: w, height: h, rotation, scaleX: 1, scaleY: 1 },
    fill: '#B9A6FF',
  };
}

function makeImageLayer(id: string, assetId: string, x = 0, y = 0): ImageLayer {
  return {
    id,
    name: `Image ${id}`,
    type: 'image',
    assetId,
    fit: 'contain',
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x, y, width: 400, height: 300, rotation: 0, scaleX: 1, scaleY: 1 },
  };
}

function makeTextLayer(id: string, text: string, x = 20, y = 20): TextLayer {
  return {
    id,
    name: `Text ${id}`,
    type: 'text',
    text,
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x, y, width: 200, height: 48, rotation: 0, scaleX: 1, scaleY: 1 },
    style: {
      fontFamily: 'Outfit',
      fontSize: 24,
      fontWeight: 600,
      lineHeight: 1.2,
      color: '#F4F4F8',
      align: 'left',
    },
  };
}

describe('DocumentController & document operations', () => {
  it('creates, clones, and migrates v0 documents to schemaVersion 1', () => {
    const doc = createDocument({ id: 'doc_1', name: 'Launch', width: 1200, height: 800, now: 100 });
    expect(doc.schemaVersion).toBe(1);
    expect(doc.canvas.width).toBe(1200);
    expect(CANVAS_ASPECT_PRESETS.length).toBeGreaterThanOrEqual(8);

    const withLayer = addLayer(doc, makeRectShape('s1', 10, 20), undefined, 110);
    const cloned = cloneDocument(withLayer);
    expect(cloned).toEqual(withLayer);
    expect(cloned).not.toBe(withLayer);
    expect(cloned.layers).not.toBe(withLayer.layers);

    // v0 migration stamps defaults cleanly
    const migrated = migrateDocument({
      id: 'legacy_1',
      name: 'Legacy',
      canvas: { width: 800, height: 600, background: { type: 'solid', color: '#050507' } },
    });
    expect(migrated.schemaVersion).toBe(1);
    expect(migrated.revision).toBe(0);
    expect(migrated.layers).toEqual([]);

    expect(() => migrateDocument(null)).toThrow(/expected an object/i);
    expect(() =>
      migrateDocument({
        schemaVersion: 99,
        id: 'future',
        name: 'Future',
        canvas: { width: 100, height: 100, background: { type: 'transparent' } },
      }),
    ).toThrow(/Unsupported StudioDocument schemaVersion/i);
  });

  it('extracts both asset IDs and bundled texture IDs', () => {
    let doc = createDocument({
      id: 'doc_refs',
      background: { type: 'texture', textureId: 'obsidian-grain', opacity: 0.9, scale: 1 },
    });
    doc = addLayer(doc, makeImageLayer('img1', 'asset_a'));
    doc = addLayer(doc, makeImageLayer('img2', 'asset_b'));

    const refs = extractDocumentAssetRefs(doc);
    expect(refs.textureIds).toEqual(['obsidian-grain']);
    expect(refs.assetIds).toEqual(expect.arrayContaining(['asset_a', 'asset_b']));
    expect(refs.assetIds).toHaveLength(2);
  });

  it('handles layer CRUD, reorder, duplicate, transform, group/ungroup, align, and distribute', () => {
    let doc: StudioDocument = createDocument({ id: 'doc_ops', width: 1000, height: 600, now: 1 });
    doc = addLayer(doc, makeRectShape('a', 100, 100, 100, 50), undefined, 2);
    doc = addLayer(doc, makeRectShape('b', 300, 200, 100, 50), undefined, 3);
    doc = addLayer(doc, makeRectShape('c', 700, 150, 100, 50), undefined, 4);

    // Duplicate offsets by +24, +24
    doc = DocumentController.duplicateLayer(doc, 'a', 'a_copy', 5);
    const copy = DocumentController.getLayerById(doc, 'a_copy');
    expect(copy?.transform.x).toBe(124);
    expect(copy?.transform.y).toBe(124);
    doc = DocumentController.removeLayer(doc, 'a_copy', 6);
    expect(doc.layers.map((l) => l.id)).toEqual(['a', 'b', 'c']);

    // Reorder c to front index 0
    doc = DocumentController.reorderLayer(doc, 'c', 0, 7);
    expect(doc.layers.map((l) => l.id)).toEqual(['c', 'a', 'b']);

    // Update layer + transform
    doc = DocumentController.updateLayer(
      doc,
      'a',
      (l) => ({ ...l, opacity: 0.5, name: 'Renamed A' }),
      8,
    );
    expect(DocumentController.getLayerById(doc, 'a')?.name).toBe('Renamed A');
    doc = DocumentController.transformLayer(doc, 'a', { x: 100, y: 100, rotation: 90 }, 9);
    const rotBounds = getLayerRotatedBounds(doc, DocumentController.getLayerById(doc, 'a')!);
    expect(rotBounds.width).toBeCloseTo(50, 1);
    expect(rotBounds.height).toBeCloseTo(100, 1);

    // Reset rotation and align/distribute
    doc = DocumentController.transformLayer(doc, 'a', { rotation: 0, x: 50, y: 100 }, 10);
    doc = DocumentController.transformLayer(doc, 'b', { x: 200, y: 200 }, 11);
    doc = DocumentController.transformLayer(doc, 'c', { x: 650, y: 300 }, 12);
    doc = DocumentController.alignLayers(doc, ['a', 'b', 'c'], 'top', 13);
    expect(DocumentController.getLayerById(doc, 'a')?.transform.y).toBe(100);
    expect(DocumentController.getLayerById(doc, 'b')?.transform.y).toBe(100);
    expect(DocumentController.getLayerById(doc, 'c')?.transform.y).toBe(100);

    doc = DocumentController.distributeLayers(doc, ['a', 'b', 'c'], 'horizontal', 14);
    expect(DocumentController.getLayerById(doc, 'b')?.transform.x).toBe(350);

    // Group and ungroup
    doc = DocumentController.groupLayers(doc, ['a', 'b'], {
      id: 'grp_1',
      name: 'Card Group',
      now: 15,
    });
    const group = DocumentController.getLayerById(doc, 'grp_1') as GroupLayer;
    expect(group.type).toBe('group');
    expect(DocumentController.getGroupChildren(doc, group).map((c) => c.id)).toEqual(['a', 'b']);

    // Recursive group bounds match union of visible children
    const groupBounds = getLayerRotatedBounds(doc, group);
    expect(groupBounds.x).toBe(50);
    expect(groupBounds.width).toBe(400);

    doc = DocumentController.ungroupLayer(doc, 'grp_1', 16);
    expect(DocumentController.getLayerById(doc, 'grp_1')).toBeUndefined();
    expect(doc.layers.map((l) => l.id)).toEqual(expect.arrayContaining(['a', 'b', 'c']));
  });

  it('resizes canvas with center anchor, scaleLayers, and fits tightly to visible content', () => {
    let doc = createDocument({ id: 'doc_sz', width: 1000, height: 600, now: 1 });
    doc = addLayer(doc, makeRectShape('r1', 200, 150, 200, 100), undefined, 2);
    const hidden = { ...makeTextLayer('t_hidden', 'Hidden', 900, 900), visible: false };
    doc = addLayer(doc, hidden, undefined, 3);

    // Center anchor shifts layer by (400/2, 200/2)
    const centered = resizeCanvas(doc, 1400, 800, { anchor: 'center', now: 4 });
    expect(centered.canvas.width).toBe(1400);
    expect(centered.layers[0]?.transform.x).toBe(400);
    expect(centered.layers[0]?.transform.y).toBe(250);

    // No-op resize returns same reference
    expect(resizeCanvas(doc, 1000, 600)).toBe(doc);

    // Scaled resize doubles geometry
    const scaled = resizeCanvas(doc, 2000, 1200, { scaleLayers: true, now: 5 });
    expect(scaled.layers[0]?.transform.x).toBe(400);
    expect(scaled.layers[0]?.transform.width).toBe(400);

    // Fit ignores invisible layer
    expect(getContentBounds(doc)).toEqual({ x: 200, y: 150, width: 200, height: 100 });
    expect(getSelectionBounds(doc, [])).toBeNull();

    const fitted = fitCanvasToContent(doc, { padding: 40, now: 6 });
    expect(fitted.canvas.width).toBe(280);
    expect(fitted.canvas.height).toBe(180);
    expect(fitted.layers[0]?.transform.x).toBe(40);
    expect(fitted.layers[0]?.transform.y).toBe(40);
  });

  it('creates reversible JSON patches via DocumentController', () => {
    let doc = createDocument({ id: 'doc_patch', width: 800, height: 600 });
    doc = addLayer(doc, makeRectShape('s1', 10, 20));
    const { next, patchSet } = DocumentController.createTransformPatch(doc, 's1', {
      x: 150,
      y: 250,
    });
    expect(DocumentController.getLayerById(next, 's1')?.transform.x).toBe(150);

    const undone = DocumentController.invertPatch(next, patchSet);
    expect(DocumentController.getLayerById(undone, 's1')?.transform.x).toBe(10);
    expect(DocumentController.getLayerById(undone, 's1')?.transform.y).toBe(20);

    const redone = DocumentController.applyPatch(undone, patchSet);
    expect(DocumentController.getLayerById(redone, 's1')?.transform.x).toBe(150);
  });
});
