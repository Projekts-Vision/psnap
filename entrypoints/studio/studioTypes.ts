export type LeftPanelTab = 'layers' | 'assets' | 'history';

export type StudioDrawerId =
  'privacy' | 'devlens' | 'compare' | 'showcase' | 'steps' | 'brand-kits' | null;

export type ExportFormatOption = 'png' | 'jpeg' | 'webp' | 'pdf' | 'clipboard' | 'psnap';

export type AutosaveState = 'saved' | 'saving' | 'unsaved' | 'error';

export interface StudioAssetItem {
  id: string;
  name: string;
  url: string;
  width: number;
  height: number;
  mimeType: string;
  sanitized?: boolean;
}

export interface TextureOption {
  id: string;
  name: string;
  theme: 'dark' | 'light';
  file: string;
  width: number;
  height: number;
}

export interface CaptureContextMeta {
  sourceTabId?: number;
  sourceUrl?: string;
  devicePixelRatio: number;
  scrollX: number;
  scrollY: number;
  isDocumentSpace?: boolean;
}

export const STEP_SESSION_STORAGE_KEY = 'psnap.stepSession.v1';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
