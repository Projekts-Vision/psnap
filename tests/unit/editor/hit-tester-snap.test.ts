import { describe, expect, it } from 'vitest';
import type { GroupLayer, ShapeLayer, StudioDocument } from '@/domain/documents';
import { addLayer, createStudioDocument } from '@/domain/documents';
import { computeSnap, hitTestDocument, hitTestHandles, hitTestMarquee } from '@/editor/renderer';

function shape(
  id: string,
  x: number,
  y: number,
  w = 100,
  h = 80,
  opts: Partial<ShapeLayer> = {},
): ShapeLayer {
  return {
    id,
    name: id,
    type: 'shape',
    shape: 'rect',
    fill: '#B9A6FF',
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x, y, width: w, height: h, rotation: 0, scaleX: 1, scaleY: 1 },
    ...opts,
  };
}

function buildTestDoc(): StudioDocument {
  let doc = createStudioDocument({ id: 'doc_hit', width: 1000, height: 800 });
  doc = addLayer(doc, shape('bottom', 100, 100, 200, 200));
  doc = addLayer(doc, shape('top', 150, 150, 100, 100));
  doc = addLayer(doc, shape('locked_top', 150, 150, 100, 100, { locked: true }));
  doc = addLayer(doc, shape('hidden_top', 150, 150, 100, 100, { visible: false }));
  doc = addLayer(doc, shape('child_a', 500, 100, 80, 80, { parentId: 'grp' }));
  const group: GroupLayer = {
    id: 'grp',
    name: 'Group',
    type: 'group',
    visible: true,
    locked: false,
    opacity: 1,
    childIds: ['child_a'],
    transform: { x: 480, y: 80, width: 200, height: 200, rotation: 0, scaleX: 1, scaleY: 1 },
  };
  doc = addLayer(doc, group);
  return doc;
}

describe('HitTester', () => {
  it('tests in reverse z-order, skips hidden/locked by default, and supports includeLocked', () => {
    const doc = buildTestDoc();

    expect(hitTestDocument({ x: 180, y: 180 }, doc)).toEqual({ kind: 'layer', layerId: 'top' });
    expect(hitTestDocument({ x: 110, y: 110 }, doc)).toEqual({ kind: 'layer', layerId: 'bottom' });
    expect(hitTestDocument({ x: 180, y: 180 }, doc, { includeLocked: true })).toEqual({
      kind: 'layer',
      layerId: 'locked_top',
    });
    expect(hitTestDocument({ x: 10, y: 10 }, doc)).toEqual({ kind: 'canvas' });
  });

  it('bubbles child hits to parent groupId and falls back to group bounds', () => {
    const doc = buildTestDoc();
    expect(hitTestDocument({ x: 520, y: 120 }, doc)).toEqual({
      kind: 'layer',
      layerId: 'child_a',
      groupId: 'grp',
    });
    expect(hitTestDocument({ x: 640, y: 240 }, doc)).toEqual({
      kind: 'layer',
      layerId: 'grp',
    });
  });

  it('prioritizes resize and rotate handles for single selection and scales hit radius with zoom', () => {
    const doc = buildTestDoc();
    const top = doc.layers.find((l) => l.id === 'top')!;

    // Bottom-right corner of top layer is (250, 250)
    expect(hitTestHandles({ x: 250, y: 250 }, top, 1)).toBe('se');
    expect(hitTestDocument({ x: 252, y: 252 }, doc, { selectedIds: ['top'] })).toEqual({
      kind: 'handle',
      layerId: 'top',
      handle: 'se',
    });

    // Zoomed out 0.5x doubles world hit radius (10px screen -> 20px world)
    expect(hitTestHandles({ x: 266, y: 250 }, top, 0.5, 10)).toBe('se');
    expect(hitTestHandles({ x: 266, y: 250 }, top, 2, 10)).toBeNull();
  });

  it('normalizes negative marquee drags and excludes grouped children from top-level hits', () => {
    const doc = buildTestDoc();
    const hits = hitTestMarquee({ x: 600, y: 300, width: -520, height: -240 }, doc);
    expect(hits).toEqual(expect.arrayContaining(['bottom', 'top', 'grp']));
    expect(hits).not.toContain('child_a');
    expect(hits).not.toContain('locked_top');
    expect(hits).not.toContain('hidden_top');
  });
});

describe('SnapEngine', () => {
  it('snaps moving rect to canvas center and edges within threshold', () => {
    const snapCenter = computeSnap(
      { x: 447, y: 3, width: 100, height: 100 },
      { canvasWidth: 1000, canvasHeight: 800, siblingBounds: [], threshold: 6 },
    );
    expect(snapCenter.dx).toBe(3); // center X 497 -> 500
    expect(snapCenter.dy).toBe(-3); // top edge 3 -> 0
    expect(snapCenter.snappedX).toBe(450);
    expect(snapCenter.snappedY).toBe(0);
    expect(snapCenter.guides.map((g) => g.kind)).toEqual(
      expect.arrayContaining(['canvas-center', 'canvas-edge']),
    );
  });

  it('snaps to sibling edges and grid, ignoring targets beyond threshold', () => {
    const snapSibling = computeSnap(
      { x: 204, y: 120, width: 100, height: 60 },
      {
        canvasWidth: 1000,
        canvasHeight: 800,
        siblingBounds: [{ x: 100, y: 400, width: 100, height: 60 }],
        threshold: 6,
      },
    );
    expect(snapSibling.snappedX).toBe(200);
    expect(snapSibling.guides[0]?.kind).toBe('sibling-edge');

    const noSnap = computeSnap(
      { x: 230, y: 120, width: 100, height: 60 },
      {
        canvasWidth: 1000,
        canvasHeight: 800,
        siblingBounds: [{ x: 100, y: 400, width: 100, height: 60 }],
        threshold: 6,
      },
    );
    expect(noSnap.dx).toBe(0);
    expect(noSnap.dy).toBe(0);
    expect(noSnap.guides).toEqual([]);

    const gridSnap = computeSnap(
      { x: 34, y: 61, width: 80, height: 80 },
      {
        canvasWidth: 1000,
        canvasHeight: 800,
        siblingBounds: [],
        snapToCanvas: false,
        snapToSiblings: false,
        gridSize: 16,
        threshold: 5,
      },
    );
    expect(gridSnap.snappedX).toBe(32);
    expect(gridSnap.snappedY).toBe(64);
    expect(gridSnap.guides.every((g) => g.kind === 'grid')).toBe(true);
  });
});
