import { describe, expect, it, vi } from 'vitest';
import type { ImageLayer, ShapeLayer, StudioDocument } from '@/domain/documents';
import {
  addLayer,
  createStudioDocument,
  groupLayers,
  removeLayer,
  transformLayer,
  ungroupLayer,
  updateCanvas,
  updateLayer,
} from '@/domain/documents';
import { HistoryManager, diffDocuments } from '@/editor/history';

function makeImage(id: string, assetId: string): ImageLayer {
  return {
    id,
    name: `Image ${id}`,
    type: 'image',
    assetId,
    fit: 'contain',
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x: 40, y: 40, width: 640, height: 480, rotation: 0, scaleX: 1, scaleY: 1 },
  };
}

function makeShape(id: string, x = 20, y = 20): ShapeLayer {
  return {
    id,
    name: `Shape ${id}`,
    type: 'shape',
    shape: 'rect',
    fill: '#B9A6FF',
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x, y, width: 120, height: 80, rotation: 0, scaleX: 1, scaleY: 1 },
  };
}

describe('HistoryManager', () => {
  it('reverses and replays create, transform, style, background, crop, group, and delete', () => {
    const history = new HistoryManager({ maxDepth: 50 });
    const d0: StudioDocument = createStudioDocument({
      id: 'doc_hist',
      width: 1200,
      height: 800,
      now: 1,
    });

    const d1 = addLayer(d0, makeImage('img1', 'asset_big_4k'), undefined, 2);
    history.recordTransition('Add Image', d0, d1);

    const d2 = addLayer(d1, makeShape('shp1', 100, 100), undefined, 3);
    history.recordTransition('Add Shape', d1, d2);

    const d3 = transformLayer(d2, 'shp1', { x: 300, y: 220, rotation: 15 }, 4);
    history.recordTransition('Transform Shape', d2, d3);

    const d4 = updateLayer(
      d3,
      'shp1',
      (l) => ({ ...l, opacity: 0.65, ...(l.type === 'shape' ? { fill: '#34D399' } : {}) }),
      5,
    );
    history.recordTransition('Style Shape', d3, d4);

    const d5 = updateCanvas(
      d4,
      {
        background: {
          type: 'linear-gradient',
          angleDeg: 135,
          stops: [
            { offset: 0, color: '#050507' },
            { offset: 1, color: '#13131b' },
          ],
        },
      },
      6,
    );
    history.recordTransition('Change Background', d4, d5);

    const d6 = updateLayer(
      d5,
      'img1',
      (l) => (l.type === 'image' ? { ...l, crop: { x: 10, y: 20, width: 400, height: 300 } } : l),
      7,
    );
    history.recordTransition('Crop Image', d5, d6);

    const d7 = groupLayers(d6, ['img1', 'shp1'], { id: 'grp1', name: 'Hero Group', now: 8 });
    history.recordTransition('Group Layers', d6, d7);

    const d8 = removeLayer(d7, 'grp1', 9);
    history.recordTransition('Delete Group', d7, d8);

    // Undo all 8 transitions step-by-step back to d0
    let current = d8;
    const states = [d7, d6, d5, d4, d3, d2, d1, d0];
    for (const expected of states) {
      const undone = history.undo(current);
      expect(undone).not.toBeNull();
      current = undone!.doc;
      expect(current).toEqual(expected);
    }
    expect(history.canUndo).toBe(false);
    expect(history.undo(current)).toBeNull();

    // Redo back to d7 and verify ungroup works too
    const forwardStates = [d1, d2, d3, d4, d5, d6, d7];
    for (const expected of forwardStates) {
      const redone = history.redo(current);
      expect(redone).not.toBeNull();
      current = redone!.doc;
      expect(current).toEqual(expected);
    }
    const ungrouped = ungroupLayer(current, 'grp1', 10);
    expect(ungrouped.layers.map((l) => l.id)).toEqual(expect.arrayContaining(['img1', 'shp1']));
  });

  it('coalesces continuous drag/slider updates via coalesceKey and explicit transactions', () => {
    vi.useFakeTimers();
    try {
      const history = new HistoryManager({ coalesceWindowMs: 400 });
      const base = addLayer(createStudioDocument({ id: 'd_coal' }), makeShape('s1', 0, 0));

      let current = base;
      for (const x of [10, 20, 35, 50]) {
        const next = transformLayer(current, 's1', { x });
        history.recordTransition('Drag Shape', current, next, 'drag:s1');
        current = next;
        vi.advanceTimersByTime(100);
      }

      // 4 rapid drags collapsed into 1 undo step
      expect(history.depth).toBe(1);
      const undone = history.undo(current);
      expect(undone?.doc.layers[0]?.transform.x).toBe(0);

      // Transaction batches multiple edits into a single entry
      current = base;
      history.beginTransaction('Resize & Move');
      const s1 = transformLayer(current, 's1', { x: 100 });
      history.recordTransition('Move X', current, s1);
      const s2 = transformLayer(s1, 's1', { y: 80 });
      history.recordTransition('Move Y', s1, s2);
      history.commitTransaction();
      current = s2;

      expect(history.depth).toBe(1);
      expect(history.undo(current)?.doc.layers[0]?.transform).toMatchObject({ x: 0, y: 0 });

      // Aborted transaction leaves history unchanged
      history.beginTransaction('Cancelled Edit');
      const aborted = transformLayer(current, 's1', { x: 999 });
      history.recordTransition('Temp', current, aborted);
      history.abortTransaction();
      expect(history.depth).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('enforces zero duplicate raster copies per undo action', () => {
    const history = new HistoryManager();
    const base = addLayer(
      createStudioDocument({ id: 'd_noraster' }),
      makeImage('img1', 'asset_4k'),
    );
    const moved = transformLayer(base, 'img1', { x: 250 });

    const { forward } = diffDocuments(base, moved);
    const serializedBytes = JSON.stringify(forward).length;
    expect(serializedBytes).toBeLessThan(256);
    expect(JSON.stringify(forward)).not.toContain('asset_4k');

    // Explicitly reject raw binary/raster payloads
    const fakeDataUrl = `data:image/png;base64,${'A'.repeat(400)}`;
    expect(() => history.recordTransition('Bad Img', base, { ...base, name: fakeDataUrl })).toThrow(
      /refuses binary or raster payload/i,
    );

    expect(() =>
      history.record('Bad Buffer', [{ op: 'add', path: ['raw'], value: new Uint8Array(16) }], []),
    ).toThrow(/refuses binary or raster payload/i);

    expect(() =>
      history.record('Bad Blob', [{ op: 'add', path: ['blob'], value: new Blob(['x']) }], []),
    ).toThrow(/refuses binary or raster payload/i);
  });

  it('caps history depth, supports jumpTo, truncates redo branch, and tracks irreversible notices', () => {
    const history = new HistoryManager({ maxDepth: 3 });
    let doc = addLayer(createStudioDocument({ id: 'd_cap' }), makeShape('s1', 0, 0));
    const historyDocs = [doc];

    for (let i = 1; i <= 5; i += 1) {
      const next = transformLayer(doc, 's1', { x: i * 10 });
      history.recordTransition(`Move ${i}`, doc, next);
      doc = next;
      historyDocs.push(doc);
    }

    expect(history.depth).toBe(3);

    const jumped = history.jumpTo(doc, 0);
    expect(jumped.layers[0]?.transform.x).toBe(30);

    // Recording new edit truncates redo branch
    const branched = transformLayer(jumped, 's1', { x: 999 });
    history.recordTransition('Branch', jumped, branched);
    expect(history.canRedo).toBe(false);

    // Non-undoable sanitization notice helper
    history.recordIrreversibleAction(
      'Permanent Sanitization',
      'Original sensitive pixels overwritten in asset_1.',
    );
    expect(history.getSnapshot().irreversibleNotices).toHaveLength(1);
    expect(history.getSnapshot().irreversibleNotices[0]?.label).toBe('Permanent Sanitization');
  });
});
