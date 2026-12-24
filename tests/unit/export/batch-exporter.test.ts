// @vitest-environment node
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  createExportZip,
  packageBatchToZip,
  runBatchExport,
  type BatchExportProgress,
} from '@/export/bundles/BatchExporter';

describe('BatchExporter', () => {
  it('tracks progress, deduplicates filenames, and reports partial failures without dropping successes', async () => {
    const progress: BatchExportProgress[] = [];
    const summary = await runBatchExport(
      [
        {
          id: '1',
          filename: 'shot.png',
          run: async () => new Blob(['one'], { type: 'image/png' }),
        },
        {
          id: '2',
          filename: 'shot.png',
          run: async () => new Blob(['two'], { type: 'image/png' }),
        },
        {
          id: '3',
          filename: 'broken.png',
          run: async () => {
            throw new Error('disk full');
          },
        },
      ],
      {
        concurrency: 2,
        onProgress: (p) => progress.push(p),
      },
    );

    expect(summary.total).toBe(3);
    expect(summary.succeeded).toBe(2);
    expect(summary.failed).toBe(1);
    expect(summary.cancelled).toBe(false);
    expect(progress).toHaveLength(3);
    expect(progress[2]?.fraction).toBe(1);
    expect(summary.items.map((i) => i.filename)).toEqual(['shot.png', 'shot-2.png', 'broken.png']);

    const zipBlob = await packageBatchToZip(summary);
    expect(zipBlob.type).toBe('application/zip');
    const unzipped = unzipSync(new Uint8Array(await zipBlob.arrayBuffer()));
    expect(Object.keys(unzipped).sort()).toEqual(['shot-2.png', 'shot.png']);
  });

  it('cancels remaining tasks cleanly when AbortSignal fires', async () => {
    const controller = new AbortController();
    const summary = await runBatchExport(
      [
        {
          id: 'a',
          filename: 'a.png',
          run: async (signal) => {
            controller.abort();
            if (signal.aborted) throw new Error('aborted');
            return new Blob(['a']);
          },
        },
        {
          id: 'b',
          filename: 'b.png',
          run: async () => new Blob(['b']),
        },
      ],
      { concurrency: 1, signal: controller.signal },
    );

    expect(summary.cancelled).toBe(true);
    expect(summary.succeeded).toBe(0);
  });

  it('strips path traversal in createExportZip and rejects empty batch packaging', async () => {
    const bytes = createExportZip([
      { filename: '../../evil.png', bytes: new Uint8Array([1, 2, 3]) },
      { filename: '../../evil.png', bytes: new Uint8Array([4, 5, 6]) },
    ]);
    const files = unzipSync(bytes);
    for (const name of Object.keys(files)) {
      expect(name).not.toContain('..');
      expect(name).not.toContain('/');
      expect(name).not.toContain('\\');
    }
    expect(Object.keys(files)).toHaveLength(2);

    await expect(
      packageBatchToZip({
        total: 0,
        succeeded: 0,
        failed: 0,
        cancelled: false,
        items: [],
        durationMs: 0,
      }),
    ).rejects.toThrow(/No successful export items/i);
  });
});
