import {
  alignLayers,
  bringForward,
  bringToFront,
  distributeLayers,
  duplicateLayer,
  getLayerById,
  groupLayers,
  removeLayer,
  reorderLayer,
  sendBackward,
  sendToBack,
  transformLayer,
  transformLayerWithChildren,
  ungroupLayer,
  updateCanvas,
  updateLayer,
  type AlignMode,
  type DistributeAxis,
  type LayerTransform,
  type StudioCanvas,
  type StudioDocument,
  type StudioLayer,
} from '@/domain/documents';
import type { HistoryManager } from '@/editor/history';

export interface CommandExecutionResult {
  doc: StudioDocument;
  selectedIds: string[];
  label: string;
}

function commitWithHistory(
  history: HistoryManager,
  prev: StudioDocument,
  next: StudioDocument,
  label: string,
  selectedIds: string[],
  coalesceKey?: string,
): CommandExecutionResult {
  if (next !== prev) {
    history.recordTransition(label, prev, next, coalesceKey);
  }
  return { doc: next, selectedIds, label };
}

export function executeAlign(
  doc: StudioDocument,
  history: HistoryManager,
  layerIds: readonly string[],
  mode: AlignMode,
): CommandExecutionResult {
  const next = alignLayers(doc, layerIds, mode);
  return commitWithHistory(history, doc, next, `Align ${mode}`, [...layerIds]);
}

export function executeDistribute(
  doc: StudioDocument,
  history: HistoryManager,
  layerIds: readonly string[],
  axis: DistributeAxis,
): CommandExecutionResult {
  const next = distributeLayers(doc, layerIds, axis);
  return commitWithHistory(history, doc, next, `Distribute ${axis}`, [...layerIds]);
}

export function executeGroup(
  doc: StudioDocument,
  history: HistoryManager,
  layerIds: readonly string[],
): CommandExecutionResult {
  const beforeIds = new Set(doc.layers.map((l) => l.id));
  const next = groupLayers(doc, layerIds);
  const createdGroup = next.layers.find((l) => l.type === 'group' && !beforeIds.has(l.id));
  return commitWithHistory(
    history,
    doc,
    next,
    'Group layers',
    createdGroup ? [createdGroup.id] : [...layerIds],
  );
}

export function executeUngroup(
  doc: StudioDocument,
  history: HistoryManager,
  groupId: string,
): CommandExecutionResult {
  const target = getLayerById(doc, groupId);
  const childIds = target?.type === 'group' ? [...target.childIds] : [];
  const next = ungroupLayer(doc, groupId);
  return commitWithHistory(history, doc, next, 'Ungroup layer', childIds);
}

export function executeDuplicate(
  doc: StudioDocument,
  history: HistoryManager,
  layerIds: readonly string[],
): CommandExecutionResult {
  let current = doc;
  const createdIds: string[] = [];
  for (const id of layerIds) {
    const prevIds = new Set(current.layers.map((l) => l.id));
    current = duplicateLayer(current, id);
    // For duplicated groups, select only the newly created group (not its cloned children).
    const added = current.layers.filter((l) => !prevIds.has(l.id));
    const addedGroup = added.find((l) => l.type === 'group');
    if (addedGroup) createdIds.push(addedGroup.id);
    else if (added[0]) createdIds.push(added[0].id);
  }
  return commitWithHistory(
    history,
    doc,
    current,
    createdIds.length > 1 ? `Duplicate ${createdIds.length} layers` : 'Duplicate layer',
    createdIds.length > 0 ? createdIds : [...layerIds],
  );
}

export function executeDelete(
  doc: StudioDocument,
  history: HistoryManager,
  layerIds: readonly string[],
): CommandExecutionResult {
  let current = doc;
  const keptLockedIds: string[] = [];
  for (const id of layerIds) {
    const target = getLayerById(current, id);
    if (!target) continue;
    if (target.locked) {
      keptLockedIds.push(id);
      continue;
    }
    current = removeLayer(current, id);
  }
  return commitWithHistory(
    history,
    doc,
    current,
    layerIds.length > 1 ? `Delete ${layerIds.length} layers` : 'Delete layer',
    keptLockedIds,
  );
}

export function executeToggleLock(
  doc: StudioDocument,
  history: HistoryManager,
  layerId: string,
): CommandExecutionResult {
  const target = getLayerById(doc, layerId);
  if (!target) return { doc, selectedIds: [layerId], label: 'Lock layer' };
  const nextLocked = !target.locked;
  const next = updateLayer(doc, layerId, (layer) => ({ ...layer, locked: nextLocked }));
  return commitWithHistory(history, doc, next, nextLocked ? 'Lock layer' : 'Unlock layer', [
    layerId,
  ]);
}

export function executeToggleVisible(
  doc: StudioDocument,
  history: HistoryManager,
  layerId: string,
): CommandExecutionResult {
  const target = getLayerById(doc, layerId);
  if (!target) return { doc, selectedIds: [layerId], label: 'Toggle visibility' };
  const nextVisible = !target.visible;
  const next = updateLayer(doc, layerId, (layer) => ({ ...layer, visible: nextVisible }));
  return commitWithHistory(history, doc, next, nextVisible ? 'Show layer' : 'Hide layer', [
    layerId,
  ]);
}

export function executeRenameLayer(
  doc: StudioDocument,
  history: HistoryManager,
  layerId: string,
  name: string,
): CommandExecutionResult {
  const target = getLayerById(doc, layerId);
  if (!target || target.locked) return { doc, selectedIds: [layerId], label: 'Rename layer' };
  const trimmed = name.trim();
  if (!trimmed) return { doc, selectedIds: [layerId], label: 'Rename layer' };
  const next = updateLayer(doc, layerId, (layer) => ({ ...layer, name: trimmed }));
  return commitWithHistory(history, doc, next, 'Rename layer', [layerId], `rename:${layerId}`);
}

export function executeReorderLayer(
  doc: StudioDocument,
  history: HistoryManager,
  layerId: string,
  targetIndex: number,
): CommandExecutionResult {
  const next = reorderLayer(doc, layerId, targetIndex);
  return commitWithHistory(history, doc, next, 'Reorder layer', [layerId]);
}

export function executeArrange(
  doc: StudioDocument,
  history: HistoryManager,
  layerId: string,
  action: 'forward' | 'backward' | 'front' | 'back',
): CommandExecutionResult {
  const fn =
    action === 'forward'
      ? bringForward
      : action === 'backward'
        ? sendBackward
        : action === 'front'
          ? bringToFront
          : sendToBack;
  const next = fn(doc, layerId);
  const label =
    action === 'forward'
      ? 'Bring forward'
      : action === 'backward'
        ? 'Send backward'
        : action === 'front'
          ? 'Bring to front'
          : 'Send to back';
  return commitWithHistory(history, doc, next, label, [layerId]);
}

export function executeTransform(
  doc: StudioDocument,
  history: HistoryManager,
  layerId: string,
  patch: Partial<LayerTransform>,
  coalesceKey?: string,
): CommandExecutionResult {
  const target = getLayerById(doc, layerId);
  if (!target || target.locked) return { doc, selectedIds: [layerId], label: 'Transform layer' };
  const next =
    target.type === 'group'
      ? transformLayerWithChildren(doc, layerId, { ...target.transform, ...patch })
      : transformLayer(doc, layerId, patch);
  return commitWithHistory(
    history,
    doc,
    next,
    'Transform layer',
    [layerId],
    coalesceKey ?? `transform:${layerId}`,
  );
}

export function executeUpdateLayer(
  doc: StudioDocument,
  history: HistoryManager,
  layerId: string,
  label: string,
  updater: (layer: StudioLayer) => StudioLayer,
  coalesceKey?: string,
): CommandExecutionResult {
  const target = getLayerById(doc, layerId);
  if (!target || target.locked) return { doc, selectedIds: [layerId], label };
  const next = updateLayer(doc, layerId, updater);
  return commitWithHistory(history, doc, next, label, [layerId], coalesceKey);
}

export function executeUpdateCanvas(
  doc: StudioDocument,
  history: HistoryManager,
  patch: Partial<StudioCanvas>,
  label = 'Update canvas',
  coalesceKey?: string,
): CommandExecutionResult {
  const next = updateCanvas(doc, patch);
  return commitWithHistory(history, doc, next, label, [], coalesceKey);
}

export function executeNudge(
  doc: StudioDocument,
  history: HistoryManager,
  layerIds: readonly string[],
  dx: number,
  dy: number,
): CommandExecutionResult {
  let current = doc;
  for (const id of layerIds) {
    const target = getLayerById(current, id);
    if (!target || target.locked) continue;
    current =
      target.type === 'group'
        ? transformLayerWithChildren(current, id, {
            ...target.transform,
            x: target.transform.x + dx,
            y: target.transform.y + dy,
          })
        : transformLayer(current, id, {
            x: target.transform.x + dx,
            y: target.transform.y + dy,
          });
  }
  return commitWithHistory(history, doc, current, 'Move layer', [...layerIds], 'nudge');
}
