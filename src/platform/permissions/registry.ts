export type ManifestPermissionName =
  'activeTab' | 'scripting' | 'storage' | 'downloads' | 'offscreen' | 'clipboardWrite' | 'debugger';

export interface PermissionMetadata {
  readonly name: ManifestPermissionName;
  readonly label: string;
  readonly kind: 'required' | 'optional';
  /** True when MV3 requires static declaration while runtime use stays behind an in-app user toggle. */
  readonly userGated?: boolean;
  readonly requestContext: string;
  readonly purpose: string;
  readonly fallback: string;
}

export const PERMISSION_METADATA: readonly PermissionMetadata[] = [
  {
    name: 'activeTab',
    label: 'Active Tab',
    kind: 'required',
    requestContext: 'User clicks P-Snap, runs a shortcut, or starts a capture.',
    purpose: 'Grants temporary access to capture the visible viewport of the active tab.',
    fallback: 'Restricted browser pages show an actionable explanation and cannot be captured.',
  },
  {
    name: 'scripting',
    label: 'On-Demand Scripting',
    kind: 'required',
    requestContext: 'User starts overlay, element, container, clean capture, or DOM inspection.',
    purpose: 'Injects the isolated Shadow DOM overlay and inspection helpers on demand.',
    fallback: 'Viewport-only capture remains available when script injection is blocked.',
  },
  {
    name: 'storage',
    label: 'Local Storage',
    kind: 'required',
    requestContext: 'Extension preferences, recent actions, and recovery metadata.',
    purpose: 'Stores lightweight settings in chrome.storage.local (blobs stay in IndexedDB).',
    fallback: 'Session falls back to in-memory defaults with a non-blocking warning.',
  },
  {
    name: 'downloads',
    label: 'Downloads',
    kind: 'required',
    requestContext: 'User exports PNG/JPEG/WebP/PDF/ZIP or selects quick download.',
    purpose: 'Saves exported files and .psnap backups locally with sanitized filenames.',
    fallback: 'Extension tabs fall back to standard anchor blob downloads.',
  },
  {
    name: 'offscreen',
    label: 'Offscreen Processing',
    kind: 'required',
    requestContext: 'Background cropping, stitching, sanitization, diffing, or thumbnailing.',
    purpose: 'Provides Canvas2D/OffscreenCanvas in MV3 where service workers lack DOM APIs.',
    fallback: 'Active extension pages can perform processing in their own worker/canvas context.',
  },
  {
    name: 'clipboardWrite',
    label: 'Clipboard Write',
    kind: 'required',
    requestContext: 'User copies an image, capture, or CSS snippet.',
    purpose: 'Copies rendered PNG images and CSS values directly to the system clipboard.',
    fallback: 'Offers download or Save to Library when clipboard write is unavailable.',
  },
  {
    name: 'debugger',
    label: 'Viewport Emulation (Debugger)',
    kind: 'required',
    userGated: true,
    requestContext:
      'Declared statically (Chrome MV3 forbids debugger in optional_permissions); attached only on explicit user action when CDP Viewport Emulation is enabled.',
    purpose:
      'Uses Chrome DevTools Protocol temporarily for true device-metric rendering while showing Chrome’s native debugging infobar.',
    fallback:
      'If disabled in Options or if the infobar is cancelled, falls back to standard non-emulated capture with an honest resolution warning.',
  },
] as const;

export const REQUIRED_PERMISSIONS: readonly ManifestPermissionName[] = PERMISSION_METADATA.filter(
  (p) => p.kind === 'required',
).map((p) => p.name);

export const OPTIONAL_PERMISSIONS: readonly ManifestPermissionName[] = PERMISSION_METADATA.filter(
  (p) => p.kind === 'optional',
).map((p) => p.name);

export function getPermissionMetadata(name: ManifestPermissionName): PermissionMetadata {
  const found = PERMISSION_METADATA.find((p) => p.name === name);
  if (!found) {
    throw new Error(`Unknown permission metadata requested: ${name}`);
  }
  return found;
}
