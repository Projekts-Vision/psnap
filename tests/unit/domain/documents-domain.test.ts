import { describe, expect, it } from 'vitest';
import {
  addLayer,
  alignLayers,
  applyDocumentPatch,
  bringForward,
  bringToFront,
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
  sendBackward,
  sendToBack,
  studioDocumentSchema,
  transformLayer,
  transformLayerWithChildren,
  ungroupLayer,
  updateCanvas,
  updateLayer,
  type ImageLayer,
  type ShapeLayer,
} from '@/domain/documents';

function makeImageLayer(
  id: string,
  assetId: string,
  x: number,
  y: number,
  w = 200,
  h = 100,
): ImageLayer {
  return {
    id,
    name: `Image ${id}`,
    type: 'image',
    assetId,
    fit: 'contain',
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x, y, width: w, height: h, rotation: 0, scaleX: 1, scaleY: 1 },
  };
}

function makeShapeLayer(id: string, x: number, y: number, w = 100, h = 100): ShapeLayer {
  return {
    id,
    name: `Shape ${id}`,
    type: 'shape',
    shape: 'rect',
    fill: '#b9a6ff',
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x, y, width: w, height: h, rotation: 0, scaleX: 1, scaleY: 1 },
  };
}

describe('domain/documents immutable operations & patching', () => {
  it('creates a valid StudioDocument and supports immutable layer CRUD', () => {
    const doc0 = createStudioDocument({
      id: 'doc-1',
      name: 'Hero Comp',
      width: 1200,
      height: 800,
      now: 1,
    });
    expect(studioDocumentSchema.safeParse(doc0).success).toBe(true);

    const img = makeImageLayer('l-1', 'asset-1', 10, 20);
    const shape = makeShapeLayer('l-2', 300, 20);

    const doc1 = addLayer(doc0, img, undefined, 2);
    expect(doc0.layers).toHaveLength(0);
    expect(doc1.revision).toBe(1);
    expect(collectAssetIds(doc1)).toEqual(['asset-1']);

    const doc2 = addLayer(doc1, shape, 0, 3);
    expect(doc2.layers.map((l) => l.id)).toEqual(['l-2', 'l-1']);

    const renamed = updateLayer(doc2, 'l-1', (l) => ({ ...l, name: 'Updated' }), 4);
    expect(getLayerById(renamed, 'l-1')?.name).toBe('Updated');

    const dup = duplicateLayer(renamed, 'l-1', 'l-1-copy', 5);
    expect(dup.layers).toHaveLength(3);

    const removed = removeLayer(dup, 'l-2', 6);
    expect(removed.layers.some((l) => l.id === 'l-2')).toBe(false);
  });

  it('reorders, groups/ungroups, aligns, distributes, and transforms layers', () => {
    let doc = createStudioDocument({ id: 'doc-2', now: 1 });
    doc = addLayer(doc, makeShapeLayer('a', 10, 10, 100, 100), undefined, 2);
    doc = addLayer(doc, makeShapeLayer('b', 150, 40, 100, 100), undefined, 3);
    doc = addLayer(doc, makeShapeLayer('c', 500, 80, 100, 100), undefined, 4);

    doc = bringToFront(doc, 'a', 5);
    expect(doc.layers.map((l) => l.id)).toEqual(['b', 'c', 'a']);
    doc = sendToBack(doc, 'a', 6);
    expect(doc.layers.map((l) => l.id)).toEqual(['a', 'b', 'c']);
    doc = bringForward(doc, 'a', 7);
    expect(doc.layers.map((l) => l.id)).toEqual(['b', 'a', 'c']);
    doc = sendBackward(doc, 'a', 8);
    expect(doc.layers.map((l) => l.id)).toEqual(['a', 'b', 'c']);
    doc = reorderLayer(doc, 'c', 0, 9);
    expect(doc.layers.map((l) => l.id)).toEqual(['c', 'a', 'b']);

    const aligned = alignLayers(doc, ['a', 'b', 'c'], 'top', 10);
    expect(aligned.layers.every((l) => l.transform.y === 10)).toBe(true);

    const distributed = distributeLayers(aligned, ['a', 'b', 'c'], 'horizontal', 11);
    expect(getLayerById(distributed, 'b')?.transform.x).toBeGreaterThan(
      getLayerById(distributed, 'a')!.transform.x,
    );

    const moved = transformLayer(distributed, 'a', { x: 42 }, 12);
    expect(getLayerById(moved, 'a')?.transform.x).toBe(42);

    const grouped = groupLayers(moved, ['a', 'b'], { name: 'Pair', now: 13 });
    const group = grouped.layers.find((l) => l.type === 'group');
    expect(group).toBeDefined();
    if (group && group.type === 'group') {
      const dupGrouped = duplicateLayer(grouped, group.id, 'group-copy', 13.5);
      const copiedGroup = getLayerById(dupGrouped, 'group-copy');
      expect(copiedGroup?.type).toBe('group');
      if (copiedGroup?.type === 'group') {
        expect(copiedGroup.childIds).toHaveLength(group.childIds.length);
        for (const childId of copiedGroup.childIds) {
          expect(group.childIds).not.toContain(childId);
          expect(getLayerById(dupGrouped, childId)?.parentId).toBe('group-copy');
        }
      }

      const shifted = transformLayerWithChildren(grouped, group.id, {
        x: group.transform.x + 20,
        y: group.transform.y + 10,
      });
      for (const childId of group.childIds) {
        const beforeChild = getLayerById(grouped, childId)!;
        const afterChild = getLayerById(shifted, childId)!;
        expect(afterChild.transform.x).toBe(beforeChild.transform.x + 20);
        expect(afterChild.transform.y).toBe(beforeChild.transform.y + 10);
      }
    }
    const ungrouped = ungroupLayer(grouped, group!.id, 14);
    expect(ungrouped.layers.some((l) => l.type === 'group')).toBe(false);
  });

  it('produces reversible JSON patches without duplicating document rasters', () => {
    const before = createStudioDocument({ id: 'doc-p', name: 'Before', now: 1 });
    const withImg = addLayer(before, makeImageLayer('img-1', 'asset-xyz', 50, 60), undefined, 2);
    const after = updateCanvas(
      updateLayer(withImg, 'img-1', (l) => ({ ...l, opacity: 0.75 }), 3),
      { background: { type: 'solid', color: '#13131b' } },
      4,
    );

    const patch = createDocumentPatch(before, after, 'edit-op');
    const replayed = applyDocumentPatch(before, patch);
    expect(replayed).toEqual(after);

    const undone = invertDocumentPatch(after, patch);
    expect(undone).toEqual(before);
  });
});
