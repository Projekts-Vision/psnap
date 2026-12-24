import {
  assertJobStatusTransition,
  isActiveJobStatus,
  isTerminalJobStatus,
  type CaptureMode,
  type CaptureProgress,
  type CaptureWarning,
  type JobStatus,
} from '@/domain/capture';
import { createId, createLogger, PSNAP_ERROR_CODES, PSnapError } from '@/shared';
import { CaptureRateLimiter, MIN_CAPTURE_INTERVAL_MS } from './rateLimiter';

const DEFAULT_MAX_CONCURRENT_JOBS = 2;
const DEFAULT_JOB_TIMEOUT_MS = 120_000;
const JOURNAL_KEY = 'psnap_active_job_journal';
const MAX_JOURNAL_ENTRIES = 25;

export interface JobJournalEntry {
  id: string;
  tabId: number;
  mode: CaptureMode;
  status: JobStatus;
  phase: string;
  percent: number;
  usesDebugger: boolean;
  createdAt: number;
  updatedAt: number;
  errorCode?: string;
  errorMessage?: string;
}

export interface JobJournalStore {
  load(): Promise<JobJournalEntry[]>;
  save(entries: JobJournalEntry[]): Promise<void>;
}

export interface ManagedJobHandle {
  readonly id: string;
  readonly tabId: number;
  readonly mode: CaptureMode;
  readonly signal: AbortSignal;
  getStatus(): JobStatus;
  transition(next: JobStatus, phase?: string, percent?: number): Promise<void>;
  reportProgress(progress: Omit<CaptureProgress, 'jobId'>): Promise<void>;
  emitWarning(warning: CaptureWarning): void;
  setUsesDebugger(active: boolean): Promise<void>;
  addCleanup(callback: () => void | Promise<void>): void;
}

export interface JobCoordinatorOptions {
  maxConcurrentJobs?: number;
  defaultTimeoutMs?: number;
  minCaptureIntervalMs?: number;
  journalStore?: JobJournalStore;
  onProgress?: (progress: CaptureProgress) => void;
  onWarning?: (jobId: string, warning: CaptureWarning) => void;
  onOrphanCleanup?: (entry: JobJournalEntry) => Promise<void>;
  now?: () => number;
}

interface InternalJobState {
  entry: JobJournalEntry;
  controller: AbortController;
  cleanups: Array<() => void | Promise<void>>;
  cleanupRan: boolean;
  timeoutId?: ReturnType<typeof setTimeout>;
}

export function createInMemoryJournalStore(): JobJournalStore {
  let state: JobJournalEntry[] = [];
  return {
    async load() {
      return state.map((item) => ({ ...item }));
    },
    async save(entries) {
      state = entries.map((item) => ({ ...item }));
    },
  };
}

export function createChromeStorageJournalStore(): JobJournalStore {
  return {
    async load() {
      if (typeof chrome === 'undefined' || !chrome.storage?.local) return [];
      const data = await chrome.storage.local.get(JOURNAL_KEY);
      const raw = data[JOURNAL_KEY];
      return Array.isArray(raw) ? (raw as JobJournalEntry[]) : [];
    },
    async save(entries) {
      if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
      const trimmed = entries.slice(-MAX_JOURNAL_ENTRIES);
      await chrome.storage.local.set({ [JOURNAL_KEY]: trimmed });
    },
  };
}

export class JobCoordinator {
  private readonly logger = createLogger('JobCoordinator');
  private readonly maxConcurrentJobs: number;
  private readonly defaultTimeoutMs: number;
  private readonly journalStore: JobJournalStore;
  private readonly onProgress?: (progress: CaptureProgress) => void;
  private readonly onWarning?: (jobId: string, warning: CaptureWarning) => void;
  private readonly onOrphanCleanup?: (entry: JobJournalEntry) => Promise<void>;
  private readonly now: () => number;
  private readonly activeJobs = new Map<string, InternalJobState>();
  private readonly tabLocks = new Map<number, string>();
  private readonly journalCache = new Map<string, JobJournalEntry>();
  private persistQueue: Promise<void> = Promise.resolve();
  readonly rateLimiter: CaptureRateLimiter;

  constructor(options: JobCoordinatorOptions = {}) {
    this.maxConcurrentJobs = Math.max(1, options.maxConcurrentJobs ?? DEFAULT_MAX_CONCURRENT_JOBS);
    this.defaultTimeoutMs = Math.max(100, options.defaultTimeoutMs ?? DEFAULT_JOB_TIMEOUT_MS);
    this.journalStore = options.journalStore ?? createChromeStorageJournalStore();
    this.onProgress = options.onProgress;
    this.onWarning = options.onWarning;
    this.onOrphanCleanup = options.onOrphanCleanup;
    this.now = options.now ?? (() => Date.now());
    this.rateLimiter = new CaptureRateLimiter({
      minIntervalMs: options.minCaptureIntervalMs ?? MIN_CAPTURE_INTERVAL_MS,
      now: this.now,
    });
  }

  getActiveJobIds(): string[] {
    return Array.from(this.activeJobs.keys());
  }

  getJobForTab(tabId: number): JobJournalEntry | undefined {
    const jobId = this.tabLocks.get(tabId);
    if (!jobId) return undefined;
    const state = this.activeJobs.get(jobId);
    return state ? { ...state.entry } : undefined;
  }

  isTabLocked(tabId: number): boolean {
    return this.tabLocks.has(tabId);
  }

  async getJournal(): Promise<JobJournalEntry[]> {
    const stored = await this.journalStore.load();
    return stored.map((item) => ({ ...item }));
  }

  /**
   * Called on MV3 service worker startup. Marks any previously in-flight jobs as interrupted
   * and executes orphan cleanup (such as detaching dangling chrome.debugger sessions).
   */
  async recoverInterruptedJobs(): Promise<JobJournalEntry[]> {
    const stored = await this.journalStore.load();
    const recovered: JobJournalEntry[] = [];
    const timestamp = this.now();

    for (const entry of stored) {
      if (isActiveJobStatus(entry.status) && !this.activeJobs.has(entry.id)) {
        const updated: JobJournalEntry = {
          ...entry,
          status: 'interrupted',
          phase: 'interrupted',
          updatedAt: timestamp,
          errorCode: PSNAP_ERROR_CODES.CAPTURE_INTERRUPTED,
          errorMessage: 'Capture job was interrupted when the service worker restarted.',
        };
        this.journalCache.set(updated.id, updated);
        recovered.push(updated);
        if (this.onOrphanCleanup) {
          await this.onOrphanCleanup(updated).catch((err) => {
            this.logger.warn('Orphan cleanup callback failed', { jobId: updated.id, err });
          });
        }
      } else {
        this.journalCache.set(entry.id, entry);
      }
    }

    if (recovered.length > 0) {
      await this.flushJournal();
      this.logger.info('Recovered interrupted jobs after restart', { count: recovered.length });
    }
    return recovered;
  }

  async runJob<T>(
    params: {
      id?: string;
      tabId: number;
      mode: CaptureMode;
      timeoutMs?: number;
      externalSignal?: AbortSignal;
    },
    executor: (job: ManagedJobHandle) => Promise<T>,
  ): Promise<T> {
    if (this.tabLocks.has(params.tabId)) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.TAB_BUSY,
        message: 'Another capture is already running in this tab.',
        recoverable: true,
        details: { tabId: params.tabId },
      });
    }
    if (this.activeJobs.size >= this.maxConcurrentJobs) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.CAPTURE_FAILED,
        message: `Maximum concurrent captures (${this.maxConcurrentJobs}) reached. Try again shortly.`,
        recoverable: true,
      });
    }

    const jobId = params.id ?? createId('job');
    const createdAt = this.now();
    const controller = new AbortController();
    const entry: JobJournalEntry = {
      id: jobId,
      tabId: params.tabId,
      mode: params.mode,
      status: 'idle',
      phase: 'idle',
      percent: 0,
      usesDebugger: false,
      createdAt,
      updatedAt: createdAt,
    };

    const state: InternalJobState = {
      entry,
      controller,
      cleanups: [],
      cleanupRan: false,
    };

    this.activeJobs.set(jobId, state);
    this.tabLocks.set(params.tabId, jobId);
    this.journalCache.set(jobId, entry);

    const onExternalAbort = (): void => {
      controller.abort(params.externalSignal?.reason ?? new Error('Capture cancelled by caller.'));
    };
    if (params.externalSignal) {
      if (params.externalSignal.aborted) {
        onExternalAbort();
      } else {
        params.externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const timeoutMs = params.timeoutMs ?? this.defaultTimeoutMs;
    state.timeoutId = setTimeout(() => {
      controller.abort(
        new PSnapError({
          code: PSNAP_ERROR_CODES.CAPTURE_TIMEOUT,
          message: `Capture timed out after ${timeoutMs}ms.`,
          recoverable: true,
        }),
      );
    }, timeoutMs);

    const transition = async (next: JobStatus, phase?: string, percent?: number): Promise<void> => {
      if (isTerminalJobStatus(state.entry.status)) return;
      assertJobStatusTransition(state.entry.status, next);
      state.entry = {
        ...state.entry,
        status: next,
        phase: phase ?? next,
        percent: percent ?? state.entry.percent,
        updatedAt: this.now(),
      };
      this.journalCache.set(jobId, state.entry);
      await this.flushJournal();
      this.onProgress?.({
        jobId,
        status: state.entry.status,
        phase: state.entry.phase,
        percent: state.entry.percent,
      });
    };

    const handle: ManagedJobHandle = {
      id: jobId,
      tabId: params.tabId,
      mode: params.mode,
      signal: controller.signal,
      getStatus: () => state.entry.status,
      transition,
      reportProgress: async (progress) => {
        if (isTerminalJobStatus(state.entry.status)) return;
        if (progress.status !== state.entry.status) {
          assertJobStatusTransition(state.entry.status, progress.status);
        }
        state.entry = {
          ...state.entry,
          status: progress.status,
          phase: progress.phase,
          percent: Math.min(100, Math.max(0, progress.percent)),
          updatedAt: this.now(),
        };
        this.journalCache.set(jobId, state.entry);
        this.onProgress?.({ jobId, ...progress });
        await this.flushJournal();
      },
      emitWarning: (warning) => {
        this.onWarning?.(jobId, warning);
      },
      setUsesDebugger: async (active) => {
        state.entry = { ...state.entry, usesDebugger: active, updatedAt: this.now() };
        this.journalCache.set(jobId, state.entry);
        await this.flushJournal();
      },
      addCleanup: (callback) => {
        state.cleanups.push(callback);
      },
    };

    try {
      await transition('preparing', 'preparing', 5);
      if (controller.signal.aborted) {
        throw this.normalizeAbortError(controller.signal.reason);
      }
      const result = await executor(handle);
      if (!isTerminalJobStatus(state.entry.status)) {
        if (state.entry.status === 'preparing') {
          await transition('capturing', 'capturing', 50);
          await transition('processing', 'processing', 80);
        } else if (state.entry.status === 'capturing') {
          await transition('processing', 'processing', 80);
        }
        await transition('completed', 'completed', 100);
      }
      return result;
    } catch (error) {
      const normalized = controller.signal.aborted
        ? this.normalizeAbortError(controller.signal.reason)
        : error instanceof PSnapError
          ? error
          : new PSnapError({
              code: PSNAP_ERROR_CODES.CAPTURE_FAILED,
              message: error instanceof Error ? error.message : 'Capture failed unexpectedly.',
              recoverable: true,
              cause: error,
            });
      const terminalStatus: JobStatus =
        normalized.code === PSNAP_ERROR_CODES.CAPTURE_CANCELLED ? 'cancelled' : 'failed';
      if (!isTerminalJobStatus(state.entry.status)) {
        state.entry = {
          ...state.entry,
          status: terminalStatus,
          phase: terminalStatus,
          updatedAt: this.now(),
          errorCode: normalized.code,
          errorMessage: normalized.message,
        };
        this.journalCache.set(jobId, state.entry);
        await this.flushJournal();
        this.onProgress?.({
          jobId,
          status: terminalStatus,
          phase: terminalStatus,
          percent: state.entry.percent,
          message: normalized.message,
        });
      }
      throw normalized;
    } finally {
      if (state.timeoutId) clearTimeout(state.timeoutId);
      params.externalSignal?.removeEventListener('abort', onExternalAbort);
      await this.runIdempotentCleanups(state);
      this.activeJobs.delete(jobId);
      if (this.tabLocks.get(params.tabId) === jobId) {
        this.tabLocks.delete(params.tabId);
      }
    }
  }

  cancel(jobId: string, reason = 'Cancelled by user.'): boolean {
    const state = this.activeJobs.get(jobId);
    if (!state) return false;
    if (!state.controller.signal.aborted) {
      state.controller.abort(
        new PSnapError({
          code: PSNAP_ERROR_CODES.CAPTURE_CANCELLED,
          message: reason,
          recoverable: true,
        }),
      );
    }
    return true;
  }

  cancelTab(tabId: number, reason = 'Tab closed or navigated away.'): boolean {
    const jobId = this.tabLocks.get(tabId);
    if (!jobId) return false;
    return this.cancel(jobId, reason);
  }

  private normalizeAbortError(reason: unknown): PSnapError {
    if (reason instanceof PSnapError) return reason;
    if (reason instanceof DOMException && reason.name === 'AbortError') {
      return new PSnapError({
        code: PSNAP_ERROR_CODES.CAPTURE_CANCELLED,
        message: reason.message || 'Capture cancelled.',
        recoverable: true,
      });
    }
    return new PSnapError({
      code: PSNAP_ERROR_CODES.CAPTURE_CANCELLED,
      message: reason instanceof Error ? reason.message : 'Capture cancelled.',
      recoverable: true,
    });
  }

  private async runIdempotentCleanups(state: InternalJobState): Promise<void> {
    if (state.cleanupRan) return;
    state.cleanupRan = true;
    while (state.cleanups.length > 0) {
      const fn = state.cleanups.pop();
      if (!fn) continue;
      try {
        await fn();
      } catch (err) {
        this.logger.warn('Job cleanup callback threw', { jobId: state.entry.id, err });
      }
    }
  }

  private flushJournal(): Promise<void> {
    const snapshot = Array.from(this.journalCache.values())
      .sort((a, b) => a.updatedAt - b.updatedAt)
      .slice(-MAX_JOURNAL_ENTRIES);
    this.persistQueue = this.persistQueue
      .then(() => this.journalStore.save(snapshot))
      .catch((err) => {
        this.logger.warn('Failed to persist job journal', { err });
      });
    return this.persistQueue;
  }
}
