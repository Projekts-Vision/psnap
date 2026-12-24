import { PSNAP_ERROR_CODES, PSnapError } from '@/shared/errors';
import { getDatabase, type PSnapDatabase } from '@/storage/database';

export const PRESET_STORAGE_BUDGETS_MB = [250, 500, 1024, 2048] as const;
export const MIN_STORAGE_BUDGET_MB = 50;
export const MAX_STORAGE_BUDGET_MB = 102400; // 100 GiB application cap
export const BYTES_PER_MB = 1024 * 1024;

export const DEFAULT_WARNING_THRESHOLD_PCT = 75;
export const DEFAULT_CRITICAL_THRESHOLD_PCT = 90;

export type StorageWarningLevel = 'ok' | 'warning' | 'critical' | 'exceeded';

export interface StorageEstimateLike {
  usage?: number;
  quota?: number;
}

export interface StorageEstimator {
  estimate(): Promise<StorageEstimateLike>;
}

export interface StorageUsageReport {
  budgetMb: number;
  budgetBytes: number;
  assetBytes: number;
  thumbnailBytes: number;
  internalBytes: number;
  browserUsageBytes?: number;
  browserQuotaBytes?: number;
  quotaSupported: boolean;
  percentUsed: number;
  remainingBytes: number;
  warningLevel: StorageWarningLevel;
  thresholds: {
    warningPct: number;
    criticalPct: number;
  };
}

export function validateBudgetMb(budgetMb: number): number {
  if (
    !Number.isFinite(budgetMb) ||
    budgetMb < MIN_STORAGE_BUDGET_MB ||
    budgetMb > MAX_STORAGE_BUDGET_MB
  ) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
      message: `Storage budget must be between ${MIN_STORAGE_BUDGET_MB} MB and ${MAX_STORAGE_BUDGET_MB} MB.`,
      recoverable: false,
    });
  }
  return Math.round(budgetMb);
}

export function formatBudgetLabel(budgetMb: number): string {
  if (budgetMb >= 1024 && budgetMb % 1024 === 0) {
    return `${budgetMb / 1024} GB`;
  }
  return `${budgetMb} MB`;
}

export function computeWarningLevel(
  percentUsed: number,
  warningPct: number = DEFAULT_WARNING_THRESHOLD_PCT,
  criticalPct: number = DEFAULT_CRITICAL_THRESHOLD_PCT,
): StorageWarningLevel {
  if (percentUsed >= 100) return 'exceeded';
  if (percentUsed >= criticalPct) return 'critical';
  if (percentUsed >= warningPct) return 'warning';
  return 'ok';
}

export async function estimateBrowserStorage(
  estimator?: StorageEstimator,
): Promise<{ supported: boolean; usage?: number; quota?: number }> {
  const source =
    estimator ??
    (typeof navigator !== 'undefined' &&
    navigator.storage &&
    typeof navigator.storage.estimate === 'function'
      ? navigator.storage
      : undefined);

  if (!source) {
    return { supported: false };
  }

  try {
    const result = await source.estimate();
    return {
      supported: true,
      usage:
        typeof result.usage === 'number' && Number.isFinite(result.usage)
          ? result.usage
          : undefined,
      quota:
        typeof result.quota === 'number' && Number.isFinite(result.quota)
          ? result.quota
          : undefined,
    };
  } catch {
    return { supported: false };
  }
}

export async function getStorageUsage(
  db: PSnapDatabase = getDatabase(),
  budgetMb: number = 500,
  options: {
    estimator?: StorageEstimator;
    warningPct?: number;
    criticalPct?: number;
  } = {},
): Promise<StorageUsageReport> {
  const validBudgetMb = validateBudgetMb(budgetMb);
  const budgetBytes = validBudgetMb * BYTES_PER_MB;
  const warningPct = options.warningPct ?? DEFAULT_WARNING_THRESHOLD_PCT;
  const criticalPct = options.criticalPct ?? DEFAULT_CRITICAL_THRESHOLD_PCT;

  const [assets, thumbnails, browserEstimate] = await Promise.all([
    db.assets.toArray(),
    db.thumbnails.toArray(),
    estimateBrowserStorage(options.estimator),
  ]);

  const assetBytes = assets.reduce((sum, row) => sum + (row.byteSize || row.blob?.size || 0), 0);
  const thumbnailBytes = thumbnails.reduce(
    (sum, row) => sum + (row.byteSize || row.blob?.size || 0),
    0,
  );
  const internalBytes = assetBytes + thumbnailBytes;
  const percentUsed = budgetBytes > 0 ? Math.round((internalBytes / budgetBytes) * 1000) / 10 : 0;
  const remainingBytes = Math.max(0, budgetBytes - internalBytes);

  return {
    budgetMb: validBudgetMb,
    budgetBytes,
    assetBytes,
    thumbnailBytes,
    internalBytes,
    browserUsageBytes: browserEstimate.usage,
    browserQuotaBytes: browserEstimate.quota,
    quotaSupported: browserEstimate.supported,
    percentUsed,
    remainingBytes,
    warningLevel: computeWarningLevel(percentUsed, warningPct, criticalPct),
    thresholds: { warningPct, criticalPct },
  };
}
