import { PSNAP_ERROR_CODES, PSnapError } from '@/shared/errors';
import type { JobStatus } from './types';

export const ACTIVE_JOB_STATUSES: readonly JobStatus[] = [
  'preparing',
  'selecting',
  'capturing',
  'processing',
  'persisting',
];

export const TERMINAL_JOB_STATUSES: readonly JobStatus[] = [
  'completed',
  'failed',
  'cancelled',
  'interrupted',
];

const TERMINAL_SET = new Set<JobStatus>(TERMINAL_JOB_STATUSES);
const ACTIVE_SET = new Set<JobStatus>(ACTIVE_JOB_STATUSES);

export const JOB_STATUS_TRANSITIONS: Readonly<Record<JobStatus, readonly JobStatus[]>> = {
  idle: ['preparing', 'cancelled', 'failed'],
  preparing: ['selecting', 'capturing', 'cancelled', 'failed', 'interrupted'],
  selecting: ['capturing', 'cancelled', 'failed', 'interrupted'],
  capturing: ['processing', 'cancelled', 'failed', 'interrupted'],
  processing: ['persisting', 'completed', 'cancelled', 'failed', 'interrupted'],
  persisting: ['completed', 'cancelled', 'failed', 'interrupted'],
  completed: [],
  failed: [],
  cancelled: [],
  interrupted: [],
};

export function isTerminalJobStatus(status: JobStatus): boolean {
  return TERMINAL_SET.has(status);
}

export function isActiveJobStatus(status: JobStatus): boolean {
  return ACTIVE_SET.has(status);
}

export function canTransitionJobStatus(from: JobStatus, to: JobStatus): boolean {
  return JOB_STATUS_TRANSITIONS[from].includes(to);
}

export function assertJobStatusTransition(from: JobStatus, to: JobStatus): JobStatus {
  if (!canTransitionJobStatus(from, to)) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.INVALID_STATE_TRANSITION,
      message: `Invalid job status transition: ${from} -> ${to}.`,
      recoverable: false,
      details: { from, to },
    });
  }
  return to;
}
