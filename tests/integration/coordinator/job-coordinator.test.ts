import { describe, expect, it, vi } from 'vitest';
import {
  createInMemoryJournalStore,
  JobCoordinator,
} from '@/application/orchestration/JobCoordinator';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared';

describe('JobCoordinator integration', () => {
  it('enforces per-tab lock and releases it after completion', async () => {
    const store = createInMemoryJournalStore();
    const coordinator = new JobCoordinator({ journalStore: store });

    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = coordinator.runJob({ tabId: 10, mode: 'viewport' }, async (job) => {
      expect(coordinator.isTabLocked(10)).toBe(true);
      await job.transition('capturing', 'capturing', 40);
      await firstDone;
      return 'ok';
    });

    await expect(
      coordinator.runJob({ tabId: 10, mode: 'full-page' }, async () => 'blocked'),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof PSnapError && err.code === PSNAP_ERROR_CODES.TAB_BUSY,
    );

    releaseFirst();
    await expect(first).resolves.toBe('ok');
    expect(coordinator.isTabLocked(10)).toBe(false);

    const journal = await coordinator.getJournal();
    expect(journal[0]?.status).toBe('completed');
  });

  it('enforces maxConcurrentJobs across distinct tabs', async () => {
    const coordinator = new JobCoordinator({
      maxConcurrentJobs: 1,
      journalStore: createInMemoryJournalStore(),
    });

    let release!: () => void;
    const hold = new Promise<void>((r) => {
      release = r;
    });

    const job1 = coordinator.runJob({ tabId: 1, mode: 'viewport' }, async () => {
      await hold;
      return 'done';
    });

    await expect(
      coordinator.runJob({ tabId: 2, mode: 'viewport' }, async () => 'overflow'),
    ).rejects.toThrow(/Maximum concurrent captures/i);

    release();
    await job1;
  });

  it('cancels active jobs and runs registered cleanups in LIFO order even when one throws', async () => {
    const order: string[] = [];
    const coordinator = new JobCoordinator({ journalStore: createInMemoryJournalStore() });

    const jobPromise = coordinator.runJob(
      { id: 'job-cancel-1', tabId: 5, mode: 'full-page' },
      async (job) => {
        job.addCleanup(() => {
          order.push('first');
        });
        job.addCleanup(() => {
          order.push('throws');
          throw new Error('cleanup error');
        });
        job.addCleanup(() => {
          order.push('last');
        });

        await job.transition('capturing', 'capturing', 25);
        await new Promise<void>((_, reject) => {
          job.signal.addEventListener('abort', () => reject(job.signal.reason), { once: true });
          coordinator.cancel('job-cancel-1', 'User pressed Escape');
        });
      },
    );

    await expect(jobPromise).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof PSnapError && err.code === PSNAP_ERROR_CODES.CAPTURE_CANCELLED,
    );
    expect(order).toEqual(['last', 'throws', 'first']);
    expect(coordinator.isTabLocked(5)).toBe(false);
    expect((await coordinator.getJournal())[0]?.status).toBe('cancelled');
  });

  it('aborts jobs that exceed timeoutMs', async () => {
    const coordinator = new JobCoordinator({
      defaultTimeoutMs: 120,
      journalStore: createInMemoryJournalStore(),
    });

    await expect(
      coordinator.runJob({ tabId: 9, mode: 'container' }, async (job) => {
        await new Promise<void>((_, reject) => {
          job.signal.addEventListener('abort', () => reject(job.signal.reason), { once: true });
        });
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof PSnapError && err.code === PSNAP_ERROR_CODES.CAPTURE_TIMEOUT,
    );
    expect(coordinator.isTabLocked(9)).toBe(false);
  });

  it('recovers interrupted in-flight jobs on worker restart and invokes orphan cleanup', async () => {
    const store = createInMemoryJournalStore();
    await store.save([
      {
        id: 'orphan-1',
        tabId: 42,
        mode: 'custom-viewport',
        status: 'capturing',
        phase: 'capturing',
        percent: 55,
        usesDebugger: true,
        createdAt: 1000,
        updatedAt: 2000,
      },
      {
        id: 'finished-1',
        tabId: 43,
        mode: 'viewport',
        status: 'completed',
        phase: 'completed',
        percent: 100,
        usesDebugger: false,
        createdAt: 500,
        updatedAt: 900,
      },
    ]);

    const onOrphanCleanup = vi.fn(async () => undefined);
    const coordinator = new JobCoordinator({ journalStore: store, onOrphanCleanup });

    const recovered = await coordinator.recoverInterruptedJobs();
    expect(recovered).toHaveLength(1);
    expect(recovered[0]?.id).toBe('orphan-1');
    expect(recovered[0]?.status).toBe('interrupted');
    expect(onOrphanCleanup).toHaveBeenCalledTimes(1);

    const journal = await coordinator.getJournal();
    expect(journal.find((j) => j.id === 'orphan-1')?.status).toBe('interrupted');
    expect(journal.find((j) => j.id === 'finished-1')?.status).toBe('completed');
  });
});
