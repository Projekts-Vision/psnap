export type PatchOp = 'replace' | 'add' | 'remove';

export interface DocumentPatch {
  op: PatchOp;
  /** Path segments from document root, e.g. ['layers', 0, 'transform', 'x'] */
  path: ReadonlyArray<string | number>;
  value?: unknown;
}

export interface HistoryEntry {
  id: string;
  label: string;
  timestamp: number;
  forward: ReadonlyArray<DocumentPatch>;
  inverse: ReadonlyArray<DocumentPatch>;
  coalesceKey?: string;
}

export interface IrreversibleNotice {
  id: string;
  label: string;
  detail: string;
  timestamp: number;
}

export interface HistorySnapshot {
  entries: ReadonlyArray<HistoryEntry>;
  cursor: number;
  canUndo: boolean;
  canRedo: boolean;
  pendingTransactionLabel: string | null;
  irreversibleNotices: ReadonlyArray<IrreversibleNotice>;
}

export interface HistoryOptions {
  maxDepth?: number;
  coalesceWindowMs?: number;
  applyPatches?: <T extends object>(doc: T, patches: ReadonlyArray<DocumentPatch>) => T;
}

const DEFAULT_MAX_DEPTH = 100;
const DEFAULT_COALESCE_MS = 450;

let entryCounter = 0;

function nextId(prefix: string): string {
  entryCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${entryCounter}`;
}

function isBinaryOrRaster(value: unknown): boolean {
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return true;
  if (typeof Blob !== 'undefined' && value instanceof Blob) return true;
  if (typeof ImageData !== 'undefined' && value instanceof ImageData) return true;
  if (typeof value === 'string' && value.startsWith('data:image/') && value.length > 256) {
    return true;
  }
  return false;
}

function assertNoRasterPayload(value: unknown, path: ReadonlyArray<string | number>): void {
  if (isBinaryOrRaster(value)) {
    throw new Error(
      `HistoryManager refuses binary or raster payload at "${path.join('.')}" to prevent duplicate raster copies in undo history.`,
    );
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertNoRasterPayload(value[i], [...path, i]);
    }
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      assertNoRasterPayload(v, [...path, k]);
    }
  }
}

function deepCloneSafe<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => deepCloneSafe(item)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = deepCloneSafe(v);
  }
  return out as T;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(objB, key)) return false;
    if (!deepEqual(objA[key], objB[key])) return false;
  }
  return true;
}

function setAtPath(
  root: unknown,
  path: ReadonlyArray<string | number>,
  value: unknown,
  op: PatchOp,
): unknown {
  if (path.length === 0) {
    return op === 'remove' ? undefined : deepCloneSafe(value);
  }
  const [head, ...rest] = path;
  if (Array.isArray(root)) {
    const idx = typeof head === 'number' ? head : Number(head);
    const next = root.slice();
    if (rest.length === 0) {
      if (op === 'remove') {
        next.splice(idx, 1);
      } else if (op === 'add') {
        next.splice(idx, 0, deepCloneSafe(value));
      } else {
        next[idx] = deepCloneSafe(value);
      }
      return next;
    }
    next[idx] = setAtPath(next[idx], rest, value, op);
    return next;
  }
  if (root !== null && typeof root === 'object') {
    const obj = { ...(root as Record<string, unknown>) };
    const key = String(head);
    if (rest.length === 0) {
      if (op === 'remove') {
        delete obj[key];
      } else {
        obj[key] = deepCloneSafe(value);
      }
      return obj;
    }
    obj[key] = setAtPath(obj[key], rest, value, op);
    return obj;
  }
  return root;
}

export function applyDocumentPatches<T extends object>(
  doc: T,
  patches: ReadonlyArray<DocumentPatch>,
): T {
  let current: unknown = doc;
  for (const patch of patches) {
    current = setAtPath(current, patch.path, patch.value, patch.op);
  }
  return current as T;
}

function diffValues(
  prev: unknown,
  next: unknown,
  path: ReadonlyArray<string | number>,
  forward: DocumentPatch[],
  inverse: DocumentPatch[],
): void {
  if (deepEqual(prev, next)) return;

  if (Array.isArray(prev) && Array.isArray(next)) {
    // Handle tail appends/removals without duplicating unchanged items.
    const shared = Math.min(prev.length, next.length);
    for (let i = 0; i < shared; i += 1) {
      diffValues(prev[i], next[i], [...path, i], forward, inverse);
    }
    if (next.length > prev.length) {
      for (let i = prev.length; i < next.length; i += 1) {
        assertNoRasterPayload(next[i], [...path, i]);
        forward.push({ op: 'add', path: [...path, i], value: deepCloneSafe(next[i]) });
      }
      for (let i = next.length - 1; i >= prev.length; i -= 1) {
        inverse.push({ op: 'remove', path: [...path, i] });
      }
    } else if (prev.length > next.length) {
      for (let i = prev.length - 1; i >= next.length; i -= 1) {
        forward.push({ op: 'remove', path: [...path, i] });
      }
      for (let i = next.length; i < prev.length; i += 1) {
        assertNoRasterPayload(prev[i], [...path, i]);
        inverse.push({ op: 'add', path: [...path, i], value: deepCloneSafe(prev[i]) });
      }
    }
    return;
  }

  const prevIsObj = prev !== null && typeof prev === 'object' && !Array.isArray(prev);
  const nextIsObj = next !== null && typeof next === 'object' && !Array.isArray(next);

  if (prevIsObj && nextIsObj) {
    const prevRec = prev as Record<string, unknown>;
    const nextRec = next as Record<string, unknown>;
    const keys = new Set([...Object.keys(prevRec), ...Object.keys(nextRec)]);
    for (const key of keys) {
      const hasPrev = Object.prototype.hasOwnProperty.call(prevRec, key);
      const hasNext = Object.prototype.hasOwnProperty.call(nextRec, key);
      const childPath = [...path, key];
      if (!hasPrev && hasNext) {
        assertNoRasterPayload(nextRec[key], childPath);
        forward.push({ op: 'add', path: childPath, value: deepCloneSafe(nextRec[key]) });
        inverse.push({ op: 'remove', path: childPath });
      } else if (hasPrev && !hasNext) {
        assertNoRasterPayload(prevRec[key], childPath);
        forward.push({ op: 'remove', path: childPath });
        inverse.push({ op: 'add', path: childPath, value: deepCloneSafe(prevRec[key]) });
      } else {
        diffValues(prevRec[key], nextRec[key], childPath, forward, inverse);
      }
    }
    return;
  }

  assertNoRasterPayload(next, path);
  assertNoRasterPayload(prev, path);
  forward.push({ op: 'replace', path, value: deepCloneSafe(next) });
  inverse.push({ op: 'replace', path, value: deepCloneSafe(prev) });
}

export function diffDocuments<T extends object>(
  prev: T,
  next: T,
): { forward: DocumentPatch[]; inverse: DocumentPatch[] } {
  const forward: DocumentPatch[] = [];
  const inverse: DocumentPatch[] = [];
  diffValues(prev, next, [], forward, inverse);
  return { forward, inverse };
}

interface ActiveTransaction {
  label: string;
  coalesceKey?: string;
  forward: DocumentPatch[];
  inverse: DocumentPatch[];
}

export type HistoryListener = (snapshot: HistorySnapshot) => void;

/**
 * Reversible patch-based undo/redo stack for StudioDocument.
 * Stores structural JSON patches only (never duplicate raster buffers),
 * supports coalesced drag/slider transactions, capped stack depth, and
 * explicit non-undoable notices for permanent sanitization.
 */
export class HistoryManager {
  private entries: HistoryEntry[] = [];
  private cursor = -1;
  private readonly maxDepth: number;
  private readonly coalesceWindowMs: number;
  private readonly applyFn: <T extends object>(doc: T, patches: ReadonlyArray<DocumentPatch>) => T;
  private transaction: ActiveTransaction | null = null;
  private notices: IrreversibleNotice[] = [];
  private readonly listeners = new Set<HistoryListener>();

  constructor(options: HistoryOptions = {}) {
    this.maxDepth = Math.max(1, options.maxDepth ?? DEFAULT_MAX_DEPTH);
    this.coalesceWindowMs = Math.max(0, options.coalesceWindowMs ?? DEFAULT_COALESCE_MS);
    this.applyFn = options.applyPatches ?? applyDocumentPatches;
  }

  get canUndo(): boolean {
    return this.cursor >= 0;
  }

  get canRedo(): boolean {
    return this.cursor < this.entries.length - 1;
  }

  get depth(): number {
    return this.entries.length;
  }

  getSnapshot(): HistorySnapshot {
    return {
      entries: this.entries.slice(),
      cursor: this.cursor,
      canUndo: this.canUndo,
      canRedo: this.canRedo,
      pendingTransactionLabel: this.transaction?.label ?? null,
      irreversibleNotices: this.notices.slice(),
    };
  }

  subscribe(listener: HistoryListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  record(
    label: string,
    forward: ReadonlyArray<DocumentPatch>,
    inverse: ReadonlyArray<DocumentPatch>,
    coalesceKey?: string,
  ): HistoryEntry | null {
    if (forward.length === 0 && inverse.length === 0) return null;
    for (const patch of forward) {
      if (patch.op !== 'remove') assertNoRasterPayload(patch.value, patch.path);
    }
    for (const patch of inverse) {
      if (patch.op !== 'remove') assertNoRasterPayload(patch.value, patch.path);
    }

    if (this.transaction) {
      this.transaction.forward.push(...forward);
      this.transaction.inverse.unshift(...inverse);
      return null;
    }

    return this.commitEntry(label, forward, inverse, coalesceKey);
  }

  recordTransition<T extends object>(
    label: string,
    prevDoc: T,
    nextDoc: T,
    coalesceKey?: string,
  ): HistoryEntry | null {
    const { forward, inverse } = diffDocuments(prevDoc, nextDoc);
    return this.record(label, forward, inverse, coalesceKey);
  }

  beginTransaction(label: string, coalesceKey?: string): void {
    if (this.transaction) {
      this.commitTransaction();
    }
    this.transaction = { label, coalesceKey, forward: [], inverse: [] };
    this.emit();
  }

  commitTransaction(): HistoryEntry | null {
    if (!this.transaction) return null;
    const tx = this.transaction;
    this.transaction = null;
    if (tx.forward.length === 0 && tx.inverse.length === 0) {
      this.emit();
      return null;
    }
    return this.commitEntry(tx.label, tx.forward, tx.inverse, tx.coalesceKey);
  }

  abortTransaction(): void {
    if (!this.transaction) return;
    this.transaction = null;
    this.emit();
  }

  private commitEntry(
    label: string,
    forward: ReadonlyArray<DocumentPatch>,
    inverse: ReadonlyArray<DocumentPatch>,
    coalesceKey?: string,
  ): HistoryEntry {
    const now = Date.now();
    // Truncate redo branch when pushing a new edit.
    if (this.cursor < this.entries.length - 1) {
      this.entries = this.entries.slice(0, this.cursor + 1);
    }

    const head = this.entries[this.cursor];
    if (
      coalesceKey &&
      head &&
      head.coalesceKey === coalesceKey &&
      now - head.timestamp <= this.coalesceWindowMs
    ) {
      const merged: HistoryEntry = {
        id: head.id,
        label,
        timestamp: now,
        forward: [...head.forward, ...forward],
        inverse: [...inverse, ...head.inverse],
        coalesceKey,
      };
      this.entries[this.cursor] = merged;
      this.emit();
      return merged;
    }

    const entry: HistoryEntry = {
      id: nextId('hist'),
      label,
      timestamp: now,
      forward: forward.slice(),
      inverse: inverse.slice(),
      coalesceKey,
    };
    this.entries.push(entry);
    if (this.entries.length > this.maxDepth) {
      const overflow = this.entries.length - this.maxDepth;
      this.entries.splice(0, overflow);
    }
    this.cursor = this.entries.length - 1;
    this.emit();
    return entry;
  }

  undo<T extends object>(doc: T): { doc: T; entry: HistoryEntry } | null {
    if (this.transaction) this.commitTransaction();
    if (!this.canUndo) return null;
    const entry = this.entries[this.cursor];
    if (!entry) return null;
    this.cursor -= 1;
    const nextDoc = this.applyFn(doc, entry.inverse);
    this.emit();
    return { doc: nextDoc, entry };
  }

  redo<T extends object>(doc: T): { doc: T; entry: HistoryEntry } | null {
    if (this.transaction) this.commitTransaction();
    if (!this.canRedo) return null;
    const entry = this.entries[this.cursor + 1];
    if (!entry) return null;
    this.cursor += 1;
    const nextDoc = this.applyFn(doc, entry.forward);
    this.emit();
    return { doc: nextDoc, entry };
  }

  /** Jump directly to a history index (-1 resets before first recorded edit). */
  jumpTo<T extends object>(doc: T, targetIndex: number): T {
    if (this.transaction) this.commitTransaction();
    const clamped = Math.max(-1, Math.min(this.entries.length - 1, targetIndex));
    let current = doc;
    while (this.cursor > clamped) {
      const entry = this.entries[this.cursor];
      if (!entry) break;
      current = this.applyFn(current, entry.inverse);
      this.cursor -= 1;
    }
    while (this.cursor < clamped) {
      const entry = this.entries[this.cursor + 1];
      if (!entry) break;
      current = this.applyFn(current, entry.forward);
      this.cursor += 1;
    }
    this.emit();
    return current;
  }

  /**
   * Records a permanent, non-undoable operation (e.g. permanent pixel sanitization
   * or destructive asset deletion) and clears prior history if requested so users
   * cannot accidentally think sensitive original pixels are recoverable via undo.
   */
  recordIrreversibleAction(
    label: string,
    detail: string,
    options: { resetStack?: boolean } = {},
  ): IrreversibleNotice {
    const notice: IrreversibleNotice = {
      id: nextId('irrev'),
      label,
      detail,
      timestamp: Date.now(),
    };
    this.notices = [notice, ...this.notices].slice(0, 20);
    if (options.resetStack) {
      this.entries = [];
      this.cursor = -1;
      this.transaction = null;
    }
    this.emit();
    return notice;
  }

  clearNotices(): void {
    this.notices = [];
    this.emit();
  }

  clear(): void {
    this.entries = [];
    this.cursor = -1;
    this.transaction = null;
    this.emit();
  }
}

export function createSanitizationNotice(
  assetName: string,
  maskCount: number,
): {
  label: string;
  detail: string;
} {
  return {
    label: 'Permanent Sanitization',
    detail: `Applied ${maskCount} opaque mask${maskCount === 1 ? '' : 's'} to "${assetName}". Original pixels were permanently overwritten and cannot be undone.`,
  };
}
