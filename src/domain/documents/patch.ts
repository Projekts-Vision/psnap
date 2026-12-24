import type { StudioDocument } from './types';

export type JsonPatchOp =
  | { op: 'add'; path: string; value: unknown }
  | { op: 'remove'; path: string }
  | { op: 'replace'; path: string; value: unknown };

export interface DocumentPatchSet {
  label?: string;
  forward: JsonPatchOp[];
  inverse: JsonPatchOp[];
  timestamp: number;
}

function escapePointerSegment(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

function unescapePointerSegment(segment: string): string {
  return segment.replace(/~1/g, '/').replace(/~0/g, '~');
}

function joinPointer(base: string, segment: string | number): string {
  return `${base}/${escapePointerSegment(String(segment))}`;
}

function splitPointer(pointer: string): string[] {
  if (pointer === '') {
    return [];
  }
  if (!pointer.startsWith('/')) {
    throw new Error(`Invalid JSON Pointer: ${pointer}`);
  }
  return pointer.slice(1).split('/').map(unescapePointerSegment);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneValue<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  return structuredClone(value);
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (
    typeof a !== typeof b ||
    a === null ||
    b === null ||
    typeof a !== 'object' ||
    typeof b !== 'object'
  ) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    return a.every((item, index) => valuesEqual(item, b[index]));
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    return false;
  }
  return keysA.every((key) =>
    valuesEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  );
}

function diffInternal(
  before: unknown,
  after: unknown,
  path: string,
  forward: JsonPatchOp[],
  inverse: JsonPatchOp[],
): void {
  if (Object.is(before, after)) {
    return;
  }

  if (Array.isArray(before) && Array.isArray(after)) {
    const minLen = Math.min(before.length, after.length);
    for (let i = 0; i < minLen; i += 1) {
      diffInternal(before[i], after[i], joinPointer(path, i), forward, inverse);
    }
    if (after.length > before.length) {
      for (let i = before.length; i < after.length; i += 1) {
        const opPath = joinPointer(path, i);
        forward.push({ op: 'add', path: opPath, value: cloneValue(after[i]) });
        inverse.unshift({ op: 'remove', path: opPath });
      }
    } else if (before.length > after.length) {
      for (let i = before.length - 1; i >= after.length; i -= 1) {
        const opPath = joinPointer(path, i);
        forward.push({ op: 'remove', path: opPath });
        inverse.unshift({ op: 'add', path: opPath, value: cloneValue(before[i]) });
      }
    }
    return;
  }

  if (isPlainObject(before) && isPlainObject(after)) {
    const allKeys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of allKeys) {
      const hasBefore =
        Object.prototype.hasOwnProperty.call(before, key) && before[key] !== undefined;
      const hasAfter = Object.prototype.hasOwnProperty.call(after, key) && after[key] !== undefined;
      const opPath = joinPointer(path, key);
      if (hasBefore && !hasAfter) {
        forward.push({ op: 'remove', path: opPath });
        inverse.unshift({ op: 'add', path: opPath, value: cloneValue(before[key]) });
      } else if (!hasBefore && hasAfter) {
        forward.push({ op: 'add', path: opPath, value: cloneValue(after[key]) });
        inverse.unshift({ op: 'remove', path: opPath });
      } else if (hasBefore && hasAfter) {
        diffInternal(before[key], after[key], opPath, forward, inverse);
      }
    }
    return;
  }

  if (!valuesEqual(before, after)) {
    forward.push({ op: 'replace', path, value: cloneValue(after) });
    inverse.unshift({ op: 'replace', path, value: cloneValue(before) });
  }
}

export function diffValues(
  before: unknown,
  after: unknown,
): { forward: JsonPatchOp[]; inverse: JsonPatchOp[] } {
  const forward: JsonPatchOp[] = [];
  const inverse: JsonPatchOp[] = [];
  diffInternal(before, after, '', forward, inverse);
  return { forward, inverse };
}

function applySingleOp(root: unknown, op: JsonPatchOp): unknown {
  const segments = splitPointer(op.path);
  if (segments.length === 0) {
    if (op.op === 'remove') {
      return undefined;
    }
    return cloneValue(op.value);
  }
  const parentSegments = segments.slice(0, -1);
  const lastKey = segments[segments.length - 1] ?? '';

  let cursor: unknown = root;
  for (const segment of parentSegments) {
    if (Array.isArray(cursor)) {
      cursor = cursor[Number(segment)];
    } else if (isPlainObject(cursor)) {
      cursor = cursor[segment];
    } else {
      throw new Error(`Cannot traverse patch path: ${op.path}`);
    }
  }

  if (Array.isArray(cursor)) {
    const index = lastKey === '-' ? cursor.length : Number(lastKey);
    if (op.op === 'add') {
      cursor.splice(index, 0, cloneValue(op.value));
    } else if (op.op === 'remove') {
      cursor.splice(index, 1);
    } else {
      cursor[index] = cloneValue(op.value);
    }
  } else if (isPlainObject(cursor)) {
    if (op.op === 'remove') {
      delete cursor[lastKey];
    } else {
      cursor[lastKey] = cloneValue(op.value);
    }
  } else {
    throw new Error(`Invalid patch target at path: ${op.path}`);
  }
  return root;
}

export function applyJsonPatch<T>(target: T, ops: readonly JsonPatchOp[]): T {
  let result: unknown = cloneValue(target);
  for (const op of ops) {
    result = applySingleOp(result, op);
  }
  return result as T;
}

export function createDocumentPatch(
  before: StudioDocument,
  after: StudioDocument,
  label?: string,
  timestamp = Date.now(),
): DocumentPatchSet {
  const { forward, inverse } = diffValues(before, after);
  return { label, forward, inverse, timestamp };
}

export function applyDocumentPatch(doc: StudioDocument, patch: DocumentPatchSet): StudioDocument {
  return applyJsonPatch(doc, patch.forward);
}

export function invertDocumentPatch(doc: StudioDocument, patch: DocumentPatchSet): StudioDocument {
  return applyJsonPatch(doc, patch.inverse);
}
