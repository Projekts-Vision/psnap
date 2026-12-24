import { describe, expect, it } from 'vitest';
import { addLayer, createStudioDocument, getLayerById, type ShapeLayer } from '@/domain/documents';
import {
  executeAlign,
  executeArrange,
  executeDelete,
  executeDistribute,
  executeDuplicate,
  executeGroup,
  executeNudge,
  executeRenameLayer,
  executeReorderLayer,
  executeToggleLock,
  executeToggleVisible,
  executeTransform,
  executeUngroup,
  executeUpdateCanvas,
  executeUpdateLayer,
} from '@/editor/commands';
import { HistoryManager, createSanitizationNotice } from '@/editor/history';

function rect(id: string, x: number, y: number): ShapeLayer {
  return {
    id,
    name: id,
    type: 'shape',
    shape: 'rect',
    fill: '#B9A6FF',
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x, y, width: 100, height: 60, rotation: 0, scaleX: 1, scaleY: 1 },
  };
}

describe('Studio layer commands & HistoryManager helpers', () => {
  it('executes every layer command and records reversible history entries', () => {
    const history = new HistoryManager();
    const notices: number[] = [];
    const unsubscribe = history.subscribe((snap) => notices.push(snap.entries.length));

    let doc = createStudioDocument({ id: 'd_cmd', width: 1000, height: 600 });
    doc = addLayer(doc, rect('a', 100, 100));
    doc = addLayer(doc, rect('b', 300, 150));
    doc = addLayer(doc, rect('c', 700, 200));

    doc = executeAlign(doc, history, ['a', 'b', 'c'], 'top').doc;
    expect(getLayerById(doc, 'c')?.transform.y).toBe(100);

    doc = executeDistribute(doc, history, ['a', 'b', 'c'], 'horizontal').doc;
    expect(getLayerById(doc, 'b')?.transform.x).toBe(400);

    const grouped = executeGroup(doc, history, ['a', 'b']);
    doc = grouped.doc;
    const grpId = grouped.selectedIds[0]!;
    expect(getLayerById(doc, grpId)?.type).toBe('group');

    doc = executeUngroup(doc, history, grpId).doc;
    expect(getLayerById(doc, grpId)).toBeUndefined();

    const duped = executeDuplicate(doc, history, ['a']);
    doc = duped.doc;
    const copyId = duped.selectedIds[0]!;
    expect(copyId).not.toBe('a');

    doc = executeRenameLayer(doc, history, copyId, '  Card Copy  ').doc;
    expect(getLayerById(doc, copyId)?.name).toBe('Card Copy');
    expect(executeRenameLayer(doc, history, copyId, '   ').doc).toBe(doc);

    doc = executeToggleLock(doc, history, copyId).doc;
    expect(getLayerById(doc, copyId)?.locked).toBe(true);
    // Locked layer is ignored by nudge
    const afterLockedNudge = executeNudge(doc, history, [copyId], 10, 10).doc;
    expect(getLayerById(afterLockedNudge, copyId)?.transform.x).toBe(124);
    doc = executeToggleLock(doc, history, copyId).doc;

    doc = executeToggleVisible(doc, history, copyId).doc;
    expect(getLayerById(doc, copyId)?.visible).toBe(false);

    doc = executeReorderLayer(doc, history, copyId, 0).doc;
    expect(doc.layers[0]?.id).toBe(copyId);

    doc = executeArrange(doc, history, copyId, 'forward').doc;
    doc = executeArrange(doc, history, copyId, 'front').doc;
    doc = executeArrange(doc, history, copyId, 'backward').doc;
    doc = executeArrange(doc, history, copyId, 'back').doc;
    expect(doc.layers[0]?.id).toBe(copyId);

    doc = executeTransform(doc, history, copyId, { x: 50 }).doc;
    doc = executeUpdateLayer(doc, history, copyId, 'Opacity', (l) => ({ ...l, opacity: 0.4 })).doc;
    doc = executeUpdateCanvas(doc, history, { width: 1280 }).doc;
    doc = executeNudge(doc, history, ['a'], 5, -5).doc;
    expect(getLayerById(doc, 'a')?.transform.x).toBe(105);

    doc = executeDelete(doc, history, [copyId]).doc;
    expect(getLayerById(doc, copyId)).toBeUndefined();

    // Verify sanitization notice + resetStack + clear helpers
    const notice = createSanitizationNotice('secret.png', 2);
    history.recordIrreversibleAction(notice.label, notice.detail, { resetStack: true });
    expect(history.depth).toBe(0);
    expect(history.getSnapshot().irreversibleNotices).toHaveLength(1);
    history.clearNotices();
    expect(history.getSnapshot().irreversibleNotices).toHaveLength(0);
    history.clear();
    expect(notices.length).toBeGreaterThan(5);
    unsubscribe();
  });
});
