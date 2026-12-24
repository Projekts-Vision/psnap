export {
  DEBUGGER_EMULATION_PREF_KEY,
  getAllPermissionStatuses,
  hasDebuggerPermission,
  hasPermission,
  isDebuggerEmulationEnabled,
  requestDebuggerPermission,
  requestPermission,
  revokeDebuggerPermission,
  revokePermission,
  runWithDebuggerFallback,
  setDebuggerEmulationEnabled,
} from './permissions';
export type { DebuggerFallbackResult, PermissionStatusEntry } from './permissions';
export {
  getPermissionMetadata,
  OPTIONAL_PERMISSIONS,
  PERMISSION_METADATA,
  REQUIRED_PERMISSIONS,
} from './registry';
export type { ManifestPermissionName, PermissionMetadata } from './registry';
