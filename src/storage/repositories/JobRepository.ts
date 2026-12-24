import { jobRecordSchema, type JobRecord } from '@/domain/assets';
import {
  ACTIVE_JOB_STATUSES,
  canTransitionJobStatus,
  TERMINAL_JOB_STATUSES,
  type JobStatus,
} from '@/domain/capture';
import { PSNAP_ERROR_CODES } from '@/shared/errors';
import { assertValid } from '@/shared/validation';
import { getDatabase, type PSnapDatabase } from '@/storage/database';

export class JobRepository {
  constructor(private readonly db: PSnapDatabase = getDatabase()) {}

  async saveJob(job: JobRecord): Promise<JobRecord> {
    const validated = assertValid(jobRecordSchema, job, PSNAP_ERROR_CODES.VALIDATION_FAILED);
    await this.db.jobs.put(validated);
    return validated;
  }

  async getJob(id: string): Promise<JobRecord | undefined> {
    return this.db.jobs.get(id);
  }

  async listJobs(status?: JobStatus): Promise<JobRecord[]> {
    const rows = status
      ? await this.db.jobs.where('status').equals(status).toArray()
      : await this.db.jobs.toArray();
    return rows.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /**
   * Lists jobs that were left in a non-terminal active state (e.g. after service worker suspension).
   */
  async listInterruptedCandidates(): Promise<JobRecord[]> {
    const activeStatuses = Array.from(ACTIVE_JOB_STATUSES);
    const rows = await this.db.jobs.where('status').anyOf(activeStatuses).toArray();
    return rows.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /**
   * Transitions any active jobs left over from a previous session into `interrupted`.
   * Respects the canonical job lifecycle transition table.
   */
  async markInterruptedJobs(now: number = Date.now(), maxIdleMs = 0): Promise<JobRecord[]> {
    const candidates = await this.listInterruptedCandidates();
    const updated: JobRecord[] = [];

    await this.db.transaction('rw', this.db.jobs, async () => {
      for (const job of candidates) {
        if (maxIdleMs > 0 && now - job.updatedAt < maxIdleMs) {
          continue;
        }
        if (!canTransitionJobStatus(job.status, 'interrupted')) {
          continue;
        }
        const nextJob: JobRecord = {
          ...job,
          status: 'interrupted',
          phase: 'interrupted',
          updatedAt: now,
          completedAt: now,
          error: job.error ?? {
            code: PSNAP_ERROR_CODES.CAPTURE_INTERRUPTED,
            message: 'Capture job was interrupted before completion. Temporary state cleaned up.',
            recoverable: true,
          },
        };
        await this.db.jobs.put(nextJob);
        updated.push(nextJob);
      }
    });

    return updated;
  }

  async deleteJob(id: string): Promise<boolean> {
    const existing = await this.db.jobs.get(id);
    if (!existing) return false;
    await this.db.jobs.delete(id);
    return true;
  }

  async deleteCompletedBefore(cutoffTimestamp: number): Promise<number> {
    const terminalStatuses = Array.from(TERMINAL_JOB_STATUSES);
    const rows = await this.db.jobs.where('status').anyOf(terminalStatuses).toArray();
    const toDelete = rows
      .filter((job) => (job.completedAt ?? job.updatedAt) < cutoffTimestamp)
      .map((job) => job.id);
    if (toDelete.length === 0) return 0;
    await this.db.jobs.bulkDelete(toDelete);
    return toDelete.length;
  }
}
