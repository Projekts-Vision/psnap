import { describe, expect, it } from 'vitest';
import { STARTER_BRAND_KITS } from '@/domain/brand-kits';
import { createStudioDocument } from '@/domain/documents';
import {
  applyBrandKitToDocument,
  cloneBrandKit,
  createEmptyBrandKit,
  parseBrandKitImportJson,
  resolveBrandAssetUrl,
  serializeBrandKitJson,
} from '@/features/brand-kits/BrandKitApplier';

describe('Brand Kits — CRUD & zero forced watermark', () => {
  it('ships 3 starter kits with watermark disabled by default', () => {
    expect(STARTER_BRAND_KITS).toHaveLength(3);
    for (const kit of STARTER_BRAND_KITS) {
      expect(kit.watermark?.enabled).toBe(false);
    }
  });

  it('creates custom Brand Kits with zero forced watermark and round-trips through JSON validation', () => {
    const custom = createEmptyBrandKit({ name: 'Acme Docs' });
    expect(custom.watermark?.enabled).toBe(false);
    expect(custom.builtIn).toBe(false);

    const json = serializeBrandKitJson(custom);
    const parsed = parseBrandKitImportJson(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.kit.name).toBe('Acme Docs');
      expect(parsed.kit.watermark?.enabled).toBe(false);
    }

    expect(parseBrandKitImportJson('{bad-json').ok).toBe(false);
    expect(parseBrandKitImportJson('{"name":"incomplete"}').ok).toBe(false);
  });

  it('applies Brand Kits non-destructively without injecting watermarks unless explicitly enabled', () => {
    const doc = createStudioDocument({
      name: 'Launch Shot',
      width: 1280,
      height: 720,
      layers: [
        {
          id: 'cap-1',
          type: 'image',
          name: 'Main Capture',
          visible: true,
          locked: false,
          opacity: 1,
          transform: { x: 40, y: 40, width: 1200, height: 640, rotation: 0, scaleX: 1, scaleY: 1 },
          assetId: 'asset-main',
          fit: 'contain',
        },
      ],
    });

    const kit = createEmptyBrandKit({ name: 'Clean Kit' });
    const applied = applyBrandKitToDocument(doc, kit);
    expect(applied.revision).toBe(doc.revision + 1);
    expect(applied.layers.some((l) => l.type === 'image' && l.assetId === 'asset-main')).toBe(true);
    expect(applied.layers.some((l) => l.metadata?.role === 'watermark')).toBe(false);
    expect(applied.layers.some((l) => l.metadata?.role === 'logo')).toBe(false);

    // Explicitly enabling watermark adds exactly one managed watermark layer and re-applying is idempotent
    const wmKit = {
      ...kit,
      watermark: {
        enabled: true,
        text: 'Draft Review',
        position: 'bottom-right' as const,
        opacity: 0.4,
      },
    };
    const once = applyBrandKitToDocument(applied, wmKit);
    const twice = applyBrandKitToDocument(once, wmKit);
    expect(once.layers.filter((l) => l.metadata?.role === 'watermark')).toHaveLength(1);
    expect(twice.layers.filter((l) => l.metadata?.role === 'watermark')).toHaveLength(1);
  });

  it('clones brand kits with unique IDs and maps .svg starter marks to .png rasters', () => {
    const starter = STARTER_BRAND_KITS[0];
    expect(starter).toBeDefined();
    if (!starter) return;
    const copy = cloneBrandKit(starter, { name: 'Client A' });
    expect(copy.id).not.toBe(starter.id);
    expect(copy.builtIn).toBe(false);
    expect(copy.name).toBe('Client A');
    expect(resolveBrandAssetUrl('public/brand-kits/obsidian-tech-mark.svg')).toBe(
      '/brand-kits/obsidian-tech-mark.png',
    );
  });
});
