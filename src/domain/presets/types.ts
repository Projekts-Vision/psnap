export const PRESET_SCHEMA_VERSION = 1;

export type PresetCategory = 'desktop' | 'mobile-tablet' | 'social' | 'creative' | 'custom';

export interface ViewportPreset {
  schemaVersion: number;
  id: string;
  name: string;
  category: PresetCategory;
  width: number;
  height: number;
  defaultScaleFactor: number;
  mobile?: boolean;
  description?: string;
  aspectRatioLabel: string;
  builtIn: boolean;
  favorite: boolean;
  lastUsedAt?: number;
  order: number;
  tags: string[];
}
