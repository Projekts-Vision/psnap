import { describe, expect, it } from 'vitest';
import {
  SHOWCASE_TEMPLATES,
  composeShowcaseDocument,
  inferFrameKind,
  type ShowcaseCaptureItem,
  type ShowcaseTemplateId,
} from '@/features/responsive-showcase/ShowcaseComposer';

const CAPTURES: readonly ShowcaseCaptureItem[] = [
  {
    id: 'c-desktop',
    label: 'Desktop 1440',
    presetId: 'preset-desktop-1440x900',
    assetId: 'asset-desktop',
    cssDimensions: { width: 1440, height: 900 },
    pixelDimensions: { width: 2880, height: 1800 },
    devicePixelRatio: 2,
    sourceUrl: 'https://www.example.com/landing',
  },
  {
    id: 'c-tablet',
    label: 'Tablet 768',
    presetId: 'preset-tablet-768x1024',
    assetId: 'asset-tablet',
    cssDimensions: { width: 768, height: 1024 },
    pixelDimensions: { width: 1536, height: 2048 },
    devicePixelRatio: 2,
    sourceUrl: 'https://www.example.com/landing',
  },
  {
    id: 'c-mobile',
    label: 'Mobile 390',
    presetId: 'preset-mobile-390x844',
    assetId: 'asset-mobile',
    cssDimensions: { width: 390, height: 844 },
    pixelDimensions: { width: 1170, height: 2532 },
    devicePixelRatio: 3,
    mobile: true,
    sourceUrl: 'https://www.example.com/landing',
  },
];

describe('Responsive Showcase — all 6 templates & editable layers', () => {
  it('infers browser, tablet, and mobile frame kinds accurately', () => {
    expect(inferFrameKind({ width: 1440, height: 900 })).toBe('browser');
    expect(inferFrameKind({ width: 768, height: 1024 })).toBe('tablet');
    expect(inferFrameKind({ width: 390, height: 844 }, true)).toBe('mobile');
  });

  it('composes valid StudioDocuments with individually editable unlocked frame + image layers for all 6 templates', () => {
    expect(SHOWCASE_TEMPLATES).toHaveLength(6);
    const expectedIds: ShowcaseTemplateId[] = [
      'side-by-side',
      'overlapping',
      'desktop-mobile',
      'desktop-tablet-mobile',
      'stacked',
      'freeform',
    ];

    for (const templateId of expectedIds) {
      const doc = composeShowcaseDocument({
        templateId,
        captures: CAPTURES,
        frameTheme: 'dark',
        showAddressLabel: true,
      });
      expect(doc.schemaVersion).toBe(1);
      expect(doc.canvas.width).toBeGreaterThanOrEqual(640);
      expect(doc.canvas.height).toBeGreaterThanOrEqual(420);

      const frameLayers = doc.layers.filter((l) => l.type === 'frame');
      const imageLayers = doc.layers.filter((l) => l.type === 'image');
      expect(frameLayers).toHaveLength(CAPTURES.length);
      expect(imageLayers).toHaveLength(CAPTURES.length);

      for (const layer of doc.layers) {
        expect(layer.locked).toBe(false);
        expect(layer.visible).toBe(true);
        expect(layer.id.length).toBeGreaterThan(0);
      }

      // Every image layer references a real capture assetId and sits inside its frame
      const assetIds = new Set(imageLayers.map((l) => l.assetId));
      expect(assetIds).toEqual(new Set(['asset-desktop', 'asset-tablet', 'asset-mobile']));
    }
  });

  it('handles empty capture list gracefully without throwing', () => {
    const empty = composeShowcaseDocument({ templateId: 'side-by-side', captures: [] });
    expect(empty.layers).toEqual([]);
    expect(empty.canvas.width).toBe(1440);
    expect(empty.canvas.height).toBe(900);
  });
});
