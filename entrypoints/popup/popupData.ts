import type { CaptureDestination, CaptureMode } from '@/domain/capture';

export interface CaptureModeMeta {
  id: CaptureMode;
  label: string;
  description: string;
  actionLabel: string;
  shortcut?: string;
}

export const POPUP_CAPTURE_MODES: readonly CaptureModeMeta[] = [
  {
    id: 'viewport',
    label: 'Visible',
    description: 'Current screen',
    actionLabel: 'Capture Visible Viewport',
    shortcut: 'Alt+Shift+V',
  },
  {
    id: 'full-page',
    label: 'Full page',
    description: 'Entire scroll',
    actionLabel: 'Capture Full Page',
    shortcut: 'Alt+Shift+F',
  },
  {
    id: 'region',
    label: 'Region',
    description: 'Drag area',
    actionLabel: 'Select Region to Capture',
    shortcut: 'Alt+Shift+Q',
  },
  {
    id: 'element',
    label: 'Element',
    description: 'Pick component',
    actionLabel: 'Pick Element to Capture',
  },
  {
    id: 'container',
    label: 'Container',
    description: 'Scrollable box',
    actionLabel: 'Pick Scrollable Container',
  },
  {
    id: 'responsive',
    label: 'Responsive',
    description: 'Multi-device',
    actionLabel: 'Open Responsive Capture',
  },
] as const;

export const INTERACTIVE_CAPTURE_MODES = new Set<CaptureMode>([
  'region',
  'element',
  'container',
  'multi-region',
]);

export const DELAY_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: 'None' },
  { value: 3000, label: '3 sec' },
  { value: 5000, label: '5 sec' },
  { value: 10000, label: '10 sec' },
];

export const DESTINATION_OPTIONS: ReadonlyArray<{ value: CaptureDestination; label: string }> = [
  { value: 'preview', label: 'Quick Preview' },
  { value: 'studio', label: 'Open in Studio' },
  { value: 'clipboard', label: 'Copy Only' },
  { value: 'download', label: 'Download PNG' },
  { value: 'library', label: 'Save to Library' },
];

export function describeCaptureOutcome(destination: CaptureDestination, autoCopy: boolean): string {
  if (destination === 'clipboard') return 'Copies straight to your clipboard';
  if (destination === 'preview') {
    return autoCopy ? 'Copies to clipboard & opens Quick Preview' : 'Opens in-page Quick Preview';
  }
  if (destination === 'studio') {
    return autoCopy ? 'Copies to clipboard & opens Studio' : 'Opens directly in Studio editor';
  }
  if (destination === 'download') {
    return autoCopy ? 'Copies to clipboard & downloads PNG' : 'Downloads full-resolution PNG';
  }
  return autoCopy ? 'Copies to clipboard & saves to Library' : 'Saves quietly to local Library';
}

export function openExtensionPage(path: string): void {
  const url =
    typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL(path) : path;
  if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
    chrome.tabs.create({ url }).catch(() => {
      window.open(url, '_blank', 'noopener');
    });
    return;
  }
  window.open(url, '_blank', 'noopener');
}
