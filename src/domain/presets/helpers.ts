import { createId } from '@/shared/utilities';
import { computeAspectRatioLabel } from './built-in';
import { PRESET_SCHEMA_VERSION, type PresetCategory, type ViewportPreset } from './types';

export function filterPresetsByCategory(
  presets: readonly ViewportPreset[],
  category: PresetCategory | 'all',
): ViewportPreset[] {
  if (category === 'all') {
    return [...presets];
  }
  return presets.filter((preset) => preset.category === category);
}

export function searchPresets(
  presets: readonly ViewportPreset[],
  query: string,
  category: PresetCategory | 'all' = 'all',
): ViewportPreset[] {
  const scoped = filterPresetsByCategory(presets, category);
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) {
    return sortPresets(scoped);
  }
  return sortPresets(
    scoped.filter((preset) => {
      const dims = `${preset.width}x${preset.height}`;
      const haystack = [
        preset.name,
        preset.category,
        preset.description ?? '',
        preset.aspectRatioLabel,
        dims,
        ...preset.tags,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle);
    }),
  );
}

export function sortPresets(presets: readonly ViewportPreset[]): ViewportPreset[] {
  return [...presets].sort((a, b) => {
    if (a.order !== b.order) {
      return a.order - b.order;
    }
    return a.name.localeCompare(b.name);
  });
}

export function getFavoritePresets(presets: readonly ViewportPreset[]): ViewportPreset[] {
  return sortPresets(presets.filter((preset) => preset.favorite));
}

export function getRecentPresets(presets: readonly ViewportPreset[], limit = 6): ViewportPreset[] {
  return [...presets]
    .filter((preset) => typeof preset.lastUsedAt === 'number')
    .sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0))
    .slice(0, Math.max(0, limit));
}

export interface CreateCustomPresetInput {
  id?: string;
  name: string;
  width: number;
  height: number;
  defaultScaleFactor?: number;
  category?: PresetCategory;
  mobile?: boolean;
  description?: string;
  favorite?: boolean;
  order?: number;
  tags?: string[];
}

export function createCustomPreset(input: CreateCustomPresetInput): ViewportPreset {
  return {
    schemaVersion: PRESET_SCHEMA_VERSION,
    id: input.id ?? createId('preset'),
    name: input.name.trim(),
    category: input.category ?? 'custom',
    width: Math.max(1, Math.round(input.width)),
    height: Math.max(1, Math.round(input.height)),
    defaultScaleFactor: input.defaultScaleFactor ?? 1,
    mobile: input.mobile,
    description: input.description,
    aspectRatioLabel: computeAspectRatioLabel(input.width, input.height),
    builtIn: false,
    favorite: input.favorite ?? false,
    order: input.order ?? 1000,
    tags: input.tags ?? ['custom'],
  };
}
