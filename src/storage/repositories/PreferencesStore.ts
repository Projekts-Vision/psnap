import { z } from 'zod';
import type { ExtensionSettings } from '@/messaging/contracts';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared/errors';
import { assertValid } from '@/shared/validation';

export const PREFERENCES_STORAGE_KEY = 'psnap.preferences.v1';
export const MAX_PREF_STRING_BYTES = 16 * 1024;
export const MAX_PREF_PAYLOAD_BYTES = 64 * 1024;

const DATA_URI_PATTERN = /^data:(?:image|application|video|audio)\//i;
const BASE64_BLOB_PATTERN = /^[A-Za-z0-9+/=\r\n]{1024,}$/;
const LONG_EMBEDDED_BASE64_PATTERN = /[A-Za-z0-9+/]{2048,}={0,2}/;

export interface PrivacyDetectors {
  email: boolean;
  phone: boolean;
  card: boolean;
  ip: boolean;
  formField: boolean;
}

export const DEFAULT_PRIVACY_DETECTORS: Readonly<PrivacyDetectors> = {
  email: true,
  phone: true,
  card: true,
  ip: true,
  formField: true,
};

export interface Preferences extends ExtensionSettings {
  customPrivacyPatterns: string[];
  privacyDetectors: PrivacyDetectors;
  preferredCaptureDestination: 'preview' | 'studio' | 'library' | 'download' | 'clipboard';
  autoCopyToClipboard: boolean;
  cleanCaptureFreezeAnimations: boolean;
  defaultScaleFactor: number;
  exportScale: number;
  storageWarningThresholdPct: number;
}

export const DEFAULT_PREFERENCES: Readonly<Preferences> = {
  theme: 'dark',
  defaultExportFormat: 'png',
  defaultExportQuality: 0.92,
  defaultDelayMs: 0,
  defaultFilenamePattern: 'psnap-{domain}-{date}-{time}',
  storageBudgetMb: 500,
  enableSnapGuides: true,
  includeCursor: false,
  privacyAutoScan: false,
  customPrivacyPatterns: [],
  privacyDetectors: { ...DEFAULT_PRIVACY_DETECTORS },
  preferredCaptureDestination: 'preview',
  autoCopyToClipboard: true,
  cleanCaptureFreezeAnimations: true,
  defaultScaleFactor: 2,
  exportScale: 1,
  storageWarningThresholdPct: 75,
};

export const privacyDetectorsSchema = z
  .object({
    email: z.boolean(),
    phone: z.boolean(),
    card: z.boolean(),
    ip: z.boolean(),
    formField: z.boolean(),
  })
  .strict();

export const preferencesSchema = z
  .object({
    theme: z.enum(['dark', 'light', 'system']),
    defaultExportFormat: z.enum(['png', 'jpeg', 'webp']),
    defaultExportQuality: z.number().finite().min(0.1).max(1),
    defaultDelayMs: z.number().int().min(0).max(60000),
    defaultFilenamePattern: z.string().trim().min(1).max(160),
    storageBudgetMb: z.number().int().min(50).max(102400),
    enableSnapGuides: z.boolean(),
    includeCursor: z.boolean(),
    privacyAutoScan: z.boolean(),
    customPrivacyPatterns: z.array(z.string().min(1).max(200)).max(50),
    privacyDetectors: privacyDetectorsSchema,
    preferredCaptureDestination: z.enum(['preview', 'studio', 'library', 'download', 'clipboard']),
    autoCopyToClipboard: z.boolean(),
    cleanCaptureFreezeAnimations: z.boolean(),
    defaultScaleFactor: z.number().finite().min(0.5).max(4),
    exportScale: z.number().finite().min(0.5).max(4),
    storageWarningThresholdPct: z.number().int().min(50).max(99),
  })
  .strict();

export interface StorageAreaLike {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

export type PreferencesChangeListener = (next: Preferences) => void;

function byteLengthUtf8(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

/**
 * Rejects oversized strings, data URLs, and base64 payloads so binary screenshots
 * never end up inside chrome.storage.local.
 */
export function assertLightweightPreferencesPayload(
  value: unknown,
  path = 'preferences',
  depth = 0,
): void {
  if (depth > 6) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
      message: `Preference "${path}" exceeds maximum nesting depth.`,
      recoverable: false,
    });
  }
  if (value === null || value === undefined) return;
  if (typeof value === 'boolean' || typeof value === 'number') return;

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (DATA_URI_PATTERN.test(trimmed)) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
        message: `Refusing to store data URI under "${path}". Store binary assets in IndexedDB.`,
        recoverable: false,
      });
    }
    if (BASE64_BLOB_PATTERN.test(trimmed) || LONG_EMBEDDED_BASE64_PATTERN.test(trimmed)) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
        message: `Refusing to store oversized base64 string under "${path}". Store binary assets in IndexedDB.`,
        recoverable: false,
      });
    }
    if (byteLengthUtf8(value) > MAX_PREF_STRING_BYTES) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
        message: `Preference "${path}" exceeds maximum string size (${MAX_PREF_STRING_BYTES} bytes).`,
        recoverable: false,
      });
    }
    return;
  }

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertLightweightPreferencesPayload(value[i], `${path}[${i}]`, depth + 1);
    }
    return;
  }

  if (typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      assertLightweightPreferencesPayload(entry, `${path}.${key}`, depth + 1);
    }
    return;
  }

  throw new PSnapError({
    code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
    message: `Preference "${path}" has unsupported value type "${typeof value}".`,
    recoverable: false,
  });
}

function getDefaultStorageArea(): StorageAreaLike {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    return {
      get: (keys) => chrome.storage.local.get(keys),
      set: (items) => chrome.storage.local.set(items),
      remove: (keys) => chrome.storage.local.remove(keys),
    };
  }
  throw new PSnapError({
    code: PSNAP_ERROR_CODES.STORAGE_FAILED,
    message: 'chrome.storage.local is unavailable in this runtime.',
    recoverable: false,
  });
}

export class PreferencesStore {
  private readonly listeners = new Set<PreferencesChangeListener>();

  constructor(private readonly area?: StorageAreaLike) {}

  private resolveArea(): StorageAreaLike {
    return this.area ?? getDefaultStorageArea();
  }

  async get(): Promise<Preferences> {
    const rawResult = await this.resolveArea().get(PREFERENCES_STORAGE_KEY);
    const stored = rawResult[PREFERENCES_STORAGE_KEY];
    if (!stored || typeof stored !== 'object') {
      return {
        ...DEFAULT_PREFERENCES,
        customPrivacyPatterns: [],
        privacyDetectors: { ...DEFAULT_PRIVACY_DETECTORS },
      };
    }
    const partial = stored as Partial<Preferences>;
    const merged = {
      ...DEFAULT_PREFERENCES,
      ...partial,
      privacyDetectors: {
        ...DEFAULT_PRIVACY_DETECTORS,
        ...(partial.privacyDetectors ?? {}),
      },
    };
    const parsed = preferencesSchema.safeParse(merged);
    if (parsed.success) {
      return parsed.data;
    }
    return {
      ...DEFAULT_PREFERENCES,
      customPrivacyPatterns: [],
      privacyDetectors: { ...DEFAULT_PRIVACY_DETECTORS },
    };
  }

  async set(patch: Partial<Preferences>): Promise<Preferences> {
    assertLightweightPreferencesPayload(patch);
    const current = await this.get();
    const candidate = {
      ...current,
      ...patch,
      privacyDetectors: {
        ...current.privacyDetectors,
        ...(patch.privacyDetectors ?? {}),
      },
    };
    assertLightweightPreferencesPayload(candidate);

    const validated = assertValid(
      preferencesSchema,
      candidate,
      PSNAP_ERROR_CODES.VALIDATION_FAILED,
    );

    const serializedSize = byteLengthUtf8(JSON.stringify(validated));
    if (serializedSize > MAX_PREF_PAYLOAD_BYTES) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.STORAGE_QUOTA_EXCEEDED,
        message: `Preferences payload exceeds ${MAX_PREF_PAYLOAD_BYTES} bytes.`,
        recoverable: false,
      });
    }

    await this.resolveArea().set({ [PREFERENCES_STORAGE_KEY]: validated });
    this.notify(validated);
    return validated;
  }

  async reset(): Promise<Preferences> {
    const defaults: Preferences = {
      ...DEFAULT_PREFERENCES,
      customPrivacyPatterns: [],
      privacyDetectors: { ...DEFAULT_PRIVACY_DETECTORS },
    };
    await this.resolveArea().set({ [PREFERENCES_STORAGE_KEY]: defaults });
    this.notify(defaults);
    return defaults;
  }

  subscribe(listener: PreferencesChangeListener): () => void {
    this.listeners.add(listener);

    // Sync updates written from other extension contexts (Popup/Options/Studio/Library/SW).
    let chromeListener:
      ((changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void) | null =
      null;
    if (!this.area && typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chromeListener = (changes, areaName) => {
        if (areaName !== 'local') return;
        const change = changes[PREFERENCES_STORAGE_KEY];
        if (!change || !change.newValue || typeof change.newValue !== 'object') return;
        const incoming = change.newValue as Partial<Preferences>;
        const parsed = preferencesSchema.safeParse({
          ...DEFAULT_PREFERENCES,
          ...incoming,
          privacyDetectors: {
            ...DEFAULT_PRIVACY_DETECTORS,
            ...(incoming.privacyDetectors ?? {}),
          },
        });
        if (parsed.success) {
          listener(parsed.data);
        }
      };
      chrome.storage.onChanged.addListener(chromeListener);
    }

    return () => {
      this.listeners.delete(listener);
      if (chromeListener && typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
        chrome.storage.onChanged.removeListener(chromeListener);
      }
    };
  }

  private notify(next: Preferences): void {
    for (const listener of this.listeners) {
      listener(next);
    }
  }
}

export function createInMemoryStorageArea(): StorageAreaLike {
  const map = new Map<string, unknown>();
  return {
    async get(keys) {
      const result: Record<string, unknown> = {};
      const keyList = Array.isArray(keys) ? keys : [keys];
      for (const key of keyList) {
        if (map.has(key)) {
          result[key] = map.get(key);
        }
      }
      return result;
    },
    async set(items) {
      for (const [key, value] of Object.entries(items)) {
        map.set(key, structuredClone(value));
      }
    },
    async remove(keys) {
      const keyList = Array.isArray(keys) ? keys : [keys];
      for (const key of keyList) {
        map.delete(key);
      }
    },
  };
}
