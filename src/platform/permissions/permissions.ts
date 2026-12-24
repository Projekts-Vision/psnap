import { chromePrefsStorageAdapter } from '@/platform/chrome';
import {
  PERMISSION_METADATA,
  type ManifestPermissionName,
  type PermissionMetadata,
} from './registry';

export const DEBUGGER_EMULATION_PREF_KEY = 'psnap_cdp_emulation_enabled';

export interface PermissionStatusEntry extends PermissionMetadata {
  granted: boolean;
  /** Reflects the in-app user toggle for static MV3 permissions that are user-gated (`debugger`). */
  enabledByUser?: boolean;
}

export interface DebuggerFallbackResult<T> {
  value: T;
  usedDebugger: boolean;
  fallbackReason?: string;
}

function getPermissionsApi(): typeof chrome.permissions | undefined {
  return typeof chrome !== 'undefined' ? chrome.permissions : undefined;
}

export async function hasPermission(permission: ManifestPermissionName): Promise<boolean> {
  const api = getPermissionsApi();
  if (!api?.contains) return false;
  try {
    return await api.contains({ permissions: [permission] });
  } catch {
    return false;
  }
}

export async function hasDebuggerPermission(): Promise<boolean> {
  return hasPermission('debugger');
}

/**
 * Reads the in-app CDP Viewport Emulation preference (defaults to false until user opts in).
 */
export async function isDebuggerEmulationEnabled(): Promise<boolean> {
  try {
    const value = await chromePrefsStorageAdapter.get<boolean>(DEBUGGER_EMULATION_PREF_KEY);
    return value === true;
  } catch {
    return false;
  }
}

export async function setDebuggerEmulationEnabled(enabled: boolean): Promise<boolean> {
  await chromePrefsStorageAdapter.set(DEBUGGER_EMULATION_PREF_KEY, Boolean(enabled));
  return Boolean(enabled);
}

export async function requestPermission(permission: ManifestPermissionName): Promise<boolean> {
  // Chrome MV3 prohibits `debugger` in `optional_permissions`; runtime opt-in is gated by preference.
  if (permission === 'debugger') {
    const granted = await hasDebuggerPermission();
    if (!granted) return false;
    try {
      await setDebuggerEmulationEnabled(true);
      return true;
    } catch {
      return false;
    }
  }
  const api = getPermissionsApi();
  if (!api?.request) return false;
  try {
    return await api.request({ permissions: [permission] });
  } catch {
    return false;
  }
}

export async function requestDebuggerPermission(): Promise<boolean> {
  return requestPermission('debugger');
}

export async function revokePermission(permission: ManifestPermissionName): Promise<boolean> {
  // Static MV3 `debugger` cannot be removed via `chrome.permissions.remove`; disable our in-app gate instead.
  if (permission === 'debugger') {
    try {
      await setDebuggerEmulationEnabled(false);
    } catch {
      // Ignore unavailable storage in non-Chrome contexts.
    }
    return false;
  }
  const api = getPermissionsApi();
  if (!api?.remove) return false;
  try {
    return await api.remove({ permissions: [permission] });
  } catch {
    return false;
  }
}

export async function revokeDebuggerPermission(): Promise<boolean> {
  return revokePermission('debugger');
}

export async function getAllPermissionStatuses(): Promise<PermissionStatusEntry[]> {
  const emulationEnabled = await isDebuggerEmulationEnabled();
  const entries = await Promise.all(
    PERMISSION_METADATA.map(async (meta) => ({
      ...meta,
      granted: await hasPermission(meta.name),
      ...(meta.name === 'debugger' ? { enabledByUser: emulationEnabled } : {}),
    })),
  );
  return entries;
}

export async function runWithDebuggerFallback<T>(options: {
  requestIfMissing?: boolean;
  withDebugger: () => Promise<T>;
  withoutDebugger: () => Promise<T>;
}): Promise<DebuggerFallbackResult<T>> {
  const granted = await hasDebuggerPermission();
  if (!granted) {
    return {
      value: await options.withoutDebugger(),
      usedDebugger: false,
      fallbackReason:
        'Debugger permission is unavailable in this environment; using standard capture fallback.',
    };
  }
  let enabled = await isDebuggerEmulationEnabled();
  if (!enabled && options.requestIfMissing) {
    enabled = await setDebuggerEmulationEnabled(true);
  }
  if (!enabled) {
    return {
      value: await options.withoutDebugger(),
      usedDebugger: false,
      fallbackReason:
        'CDP Viewport Emulation is disabled in Options; using standard capture fallback.',
    };
  }
  try {
    return {
      value: await options.withDebugger(),
      usedDebugger: true,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Debugger session failed or was cancelled.';
    return {
      value: await options.withoutDebugger(),
      usedDebugger: false,
      fallbackReason: reason,
    };
  }
}
