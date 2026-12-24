import { zipSync, type Zippable } from 'fflate';
import { sanitizeFilename } from '@/shared';

export interface BatchExportTask<TResult = Blob> {
  readonly id: string;
  readonly filename: string;
  readonly run: (signal: AbortSignal) => Promise<TResult>;
}

export interface BatchExportProgress {
  readonly completed: number;
  readonly total: number;
  readonly currentId: string;
  readonly currentFilename: string;
  readonly fraction: number;
}

export interface BatchExportItemSuccess<TResult = Blob> {
  readonly id: string;
  readonly filename: string;
  readonly ok: true;
  readonly result: TResult;
}

export interface BatchExportItemFailure {
  readonly id: string;
  readonly filename: string;
  readonly ok: false;
  readonly error: string;
}

export type BatchExportItemResult<TResult = Blob> =
  BatchExportItemSuccess<TResult> | BatchExportItemFailure;

export interface BatchExportOptions {
  readonly signal?: AbortSignal;
  readonly concurrency?: number;
  readonly stopOnError?: boolean;
  readonly onProgress?: (progress: BatchExportProgress) => void;
}

export interface BatchExportSummary<TResult = Blob> {
  readonly total: number;
  readonly succeeded: number;
  readonly failed: number;
  readonly cancelled: boolean;
  readonly items: readonly BatchExportItemResult<TResult>[];
  readonly durationMs: number;
}

function makeUniqueName(raw: string, used: Set<string>): string {
  const safe = sanitizeFilename(raw, { fallback: 'export-item' });
  if (!used.has(safe.toLowerCase())) {
    used.add(safe.toLowerCase());
    return safe;
  }
  const dot = safe.lastIndexOf('.');
  const stem = dot > 0 ? safe.slice(0, dot) : safe;
  const ext = dot > 0 ? safe.slice(dot) : '';
  let n = 2;
  while (n < 10_000) {
    const candidate = `${stem}-${n}${ext}`;
    if (!used.has(candidate.toLowerCase())) {
      used.add(candidate.toLowerCase());
      return candidate;
    }
    n += 1;
  }
  return `${stem}-${Date.now()}${ext}`;
}

/**
 * Executes a batch of export tasks with bounded concurrency, cancellation,
 * progress notifications, and partial-failure reporting.
 */
export async function runBatchExport<TResult = Blob>(
  tasks: readonly BatchExportTask<TResult>[],
  options: BatchExportOptions = {},
): Promise<BatchExportSummary<TResult>> {
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const total = tasks.length;
  const results: BatchExportItemResult<TResult>[] = new Array<BatchExportItemResult<TResult>>(
    total,
  );
  const usedNames = new Set<string>();
  const normalizedNames = tasks.map((t) => makeUniqueName(t.filename, usedNames));

  const concurrency = Math.max(1, Math.min(options.concurrency ?? 2, Math.max(1, total)));
  let nextIndex = 0;
  let completed = 0;
  let succeeded = 0;
  let failed = 0;
  let cancelled = Boolean(options.signal?.aborted);
  const localAbort = new AbortController();

  const onExternalAbort = (): void => {
    cancelled = true;
    localAbort.abort();
  };
  options.signal?.addEventListener('abort', onExternalAbort, { once: true });

  const worker = async (): Promise<void> => {
    while (!cancelled) {
      const idx = nextIndex;
      if (idx >= total) return;
      nextIndex += 1;

      const task = tasks[idx];
      const filename = normalizedNames[idx] ?? sanitizeFilename(task.filename);

      if (localAbort.signal.aborted) {
        cancelled = true;
        return;
      }

      try {
        const result = await task.run(localAbort.signal);
        results[idx] = { id: task.id, filename, ok: true, result };
        succeeded += 1;
      } catch (err) {
        if (localAbort.signal.aborted) {
          cancelled = true;
          results[idx] = {
            id: task.id,
            filename,
            ok: false,
            error: 'Export cancelled',
          };
          failed += 1;
          return;
        }
        const message = err instanceof Error ? err.message : 'Export task failed';
        results[idx] = { id: task.id, filename, ok: false, error: message };
        failed += 1;
        if (options.stopOnError) {
          cancelled = true;
          localAbort.abort();
        }
      } finally {
        completed += 1;
        options.onProgress?.({
          completed,
          total,
          currentId: task.id,
          currentFilename: filename,
          fraction: total === 0 ? 1 : completed / total,
        });
      }
    }
  };

  try {
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  } finally {
    options.signal?.removeEventListener('abort', onExternalAbort);
  }

  const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    total,
    succeeded,
    failed,
    cancelled,
    items: results.filter((item): item is BatchExportItemResult<TResult> => item !== undefined),
    durationMs: Math.max(0, end - start),
  };
}

export interface ZipEntryInput {
  readonly filename: string;
  readonly bytes: Uint8Array;
}

/**
 * Packages exported file entries into a single ZIP Blob using fflate.
 * Strips directory traversal and guarantees unique entry names.
 */
export function createExportZip(entries: readonly ZipEntryInput[]): Uint8Array {
  const archive: Zippable = {};
  const used = new Set<string>();
  for (const entry of entries) {
    const safeName = makeUniqueName(entry.filename, used);
    archive[safeName] = [entry.bytes, { level: 6 }];
  }
  return zipSync(archive);
}

export function createExportZipBlob(entries: readonly ZipEntryInput[]): Blob {
  const bytes = createExportZip(entries);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: 'application/zip' });
}

export async function packageBatchToZip(summary: BatchExportSummary<Blob>): Promise<Blob> {
  const entries: ZipEntryInput[] = [];
  for (const item of summary.items) {
    if (!item.ok) continue;
    const buffer = await item.result.arrayBuffer();
    entries.push({ filename: item.filename, bytes: new Uint8Array(buffer) });
  }
  if (entries.length === 0) {
    throw new Error('No successful export items available to package into ZIP');
  }
  return createExportZipBlob(entries);
}
