import { describe, expect, it } from 'vitest';
import { STARTER_BRAND_KITS, brandKitSchema } from '@/domain/brand-kits';
import {
  BUILT_IN_PRESETS,
  computeAspectRatioLabel,
  createCustomPreset,
  filterPresetsByCategory,
  getFavoritePresets,
  getRecentPresets,
  searchPresets,
  sortPresets,
} from '@/domain/presets';
import {
  addStep,
  captureRecipeSchema,
  extractFilenameTokens,
  interpolateFilenamePattern,
  removeStep,
  reorderSteps,
  stepSessionSchema,
} from '@/domain/recipes';

describe('domain/presets', () => {
  it('includes all 25 built-in presets across 4 categories matching PRODUCT_SPEC §5', () => {
    expect(BUILT_IN_PRESETS).toHaveLength(25);
    expect(filterPresetsByCategory(BUILT_IN_PRESETS, 'desktop')).toHaveLength(7);
    expect(filterPresetsByCategory(BUILT_IN_PRESETS, 'mobile-tablet')).toHaveLength(6);
    expect(filterPresetsByCategory(BUILT_IN_PRESETS, 'social')).toHaveLength(6);
    expect(filterPresetsByCategory(BUILT_IN_PRESETS, 'creative')).toHaveLength(6);
  });

  it('supports search, favorites, custom preset creation, and sorting', () => {
    const mobile = searchPresets(BUILT_IN_PRESETS, '390');
    expect(mobile.some((p) => p.width === 390 && p.height === 844)).toBe(true);

    const custom = createCustomPreset({
      name: 'Ultrawide Review',
      category: 'desktop',
      width: 2560,
      height: 1080,
      defaultScaleFactor: 2,
      favorite: true,
      order: 999,
    });
    const list = [custom, ...BUILT_IN_PRESETS];
    expect(getFavoritePresets(list).some((p) => p.id === custom.id)).toBe(true);
    expect(sortPresets(list).at(-1)?.id).toBe(custom.id);
    expect(searchPresets(list, '')).toHaveLength(list.length);
    expect(filterPresetsByCategory(list, 'all')).toHaveLength(list.length);
    expect(computeAspectRatioLabel(1920, 1080)).toBe('16:9');
    expect(getRecentPresets([{ ...custom, lastUsedAt: 500 }, ...BUILT_IN_PRESETS], 3)[0]?.id).toBe(
      custom.id,
    );
  });
});

describe('domain/brand-kits', () => {
  it('ships 3 valid starter brand kits with zero forced watermarks', () => {
    expect(STARTER_BRAND_KITS).toHaveLength(3);
    for (const kit of STARTER_BRAND_KITS) {
      expect(brandKitSchema.safeParse(kit).success).toBe(true);
      expect(kit.watermark?.enabled ?? false).toBe(false);
    }
  });
});

describe('domain/recipes & step-builder', () => {
  it('validates declarative CaptureRecipe and rejects arbitrary JS/unknown fields', () => {
    const ok = captureRecipeSchema.safeParse({
      schemaVersion: 1,
      id: 'recipe-1',
      name: 'Clean Landing Shot',
      capture: { mode: 'full-page', delayMs: 0, scaleFactor: 2 },
      pageAdjustments: { hiddenSelectors: ['.cookie-banner'], freezeAnimations: true },
      composition: {},
      export: { format: 'png', filenamePattern: '{domain}-{date}-{mode}' },
      createdAt: 1000,
      updatedAt: 1000,
    });
    expect(ok.success).toBe(true);

    const withScript = captureRecipeSchema.safeParse({
      schemaVersion: 1,
      id: 'recipe-bad',
      name: 'Evil Recipe',
      capture: { mode: 'viewport', delayMs: 0, scaleFactor: 1 },
      pageAdjustments: { hiddenSelectors: [], freezeAnimations: false, script: 'alert(1)' },
      composition: {},
      export: { format: 'png', filenamePattern: '{domain}' },
      createdAt: 1000,
      updatedAt: 1000,
    });
    expect(withScript.success).toBe(false);
  });

  it('extracts and interpolates filename tokens safely', () => {
    const pattern = '{domain}-{date}-{width}x{height}-{mode}';
    expect(extractFilenameTokens(pattern)).toEqual(['domain', 'date', 'width', 'height', 'mode']);

    const out = interpolateFilenamePattern(pattern, {
      domain: 'example.com/evil',
      date: '2026-12-24',
      width: 1440,
      height: 900,
      mode: 'full-page',
    });
    expect(out).not.toContain('/');
    expect(out).toContain('1440x900');
  });

  it('adds, reorders, and removes Step Builder items with contiguous numbering', () => {
    const now = Date.now();
    const initial = stepSessionSchema.parse({
      id: 'sess-1',
      title: 'Onboarding Guide',
      steps: [],
      exportFormat: 'markdown',
      createdAt: now,
      updatedAt: now,
    });
    const makeStep = (id: string, title: string, caption: string) => ({
      id,
      order: 0,
      title,
      caption,
      assetId: `a-${id}`,
      annotationsCount: 0,
      createdAt: now,
      updatedAt: now,
    });
    const s1 = addStep(initial, makeStep('step-1', 'Step A', 'First'));
    const s2 = addStep(s1, makeStep('step-2', 'Step B', 'Second'));
    const s3 = addStep(s2, makeStep('step-3', 'Step C', 'Third'));

    expect(s3.steps.map((s) => s.order)).toEqual([0, 1, 2]);

    const moved = reorderSteps(s3, 2, 0);
    expect(moved.steps.map((s) => s.title)).toEqual(['Step C', 'Step A', 'Step B']);
    expect(moved.steps.map((s) => s.order)).toEqual([0, 1, 2]);

    const removed = removeStep(moved, moved.steps[1]!.id);
    expect(removed.steps.map((s) => s.title)).toEqual(['Step C', 'Step B']);
    expect(removed.steps.map((s) => s.order)).toEqual([0, 1]);
  });
});
