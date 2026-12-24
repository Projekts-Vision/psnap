import { STARTER_BRAND_KITS, brandKitSchema, type BrandKit } from '@/domain/brand-kits';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared/errors';
import { createId } from '@/shared/utilities';
import { assertValid } from '@/shared/validation';
import { getDatabase, type PSnapDatabase } from '@/storage/database';

function cloneBrandKit(kit: BrandKit): BrandKit {
  return {
    ...kit,
    colors: { ...kit.colors },
    gradients: kit.gradients.map((g) => ({ ...g, stops: g.stops.map((s) => ({ ...s })) })),
    logos: kit.logos.map((l) => ({ ...l })),
    fonts: { ...kit.fonts },
    backgrounds: kit.backgrounds.map((b) => ({ ...b })),
    frameStyle: { ...kit.frameStyle },
    annotationStyle: { ...kit.annotationStyle },
    ...(kit.watermark ? { watermark: { ...kit.watermark } } : {}),
    canvasPresetIds: [...kit.canvasPresetIds],
  };
}

export class BrandKitRepository {
  constructor(private readonly db: PSnapDatabase = getDatabase()) {}

  /** Idempotently inserts the 3 starter brand kits without overwriting user modifications. */
  async seedStarters(): Promise<number> {
    if ((await this.db.brandKits.count()) >= STARTER_BRAND_KITS.length) {
      return 0;
    }
    let inserted = 0;
    await this.db.transaction('rw', this.db.brandKits, async () => {
      const existingIds = new Set(await this.db.brandKits.toCollection().primaryKeys());
      const missing = STARTER_BRAND_KITS.filter((kit) => !existingIds.has(kit.id));
      if (missing.length > 0) {
        await this.db.brandKits.bulkPut(missing.map(cloneBrandKit));
        inserted = missing.length;
      }
    });
    return inserted;
  }

  async getBrandKit(id: string): Promise<BrandKit | undefined> {
    return this.db.brandKits.get(id);
  }

  async listBrandKits(): Promise<BrandKit[]> {
    const kits = await this.db.brandKits.orderBy('name').toArray();
    return kits;
  }

  async saveBrandKit(kit: BrandKit): Promise<BrandKit> {
    const validated = assertValid(brandKitSchema, kit, PSNAP_ERROR_CODES.VALIDATION_FAILED);
    await this.db.brandKits.put(cloneBrandKit(validated));
    return validated;
  }

  async duplicateBrandKit(id: string, newName?: string): Promise<BrandKit> {
    const existing = await this.db.brandKits.get(id);
    if (!existing) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.NOT_FOUND,
        message: `Brand kit "${id}" not found.`,
        recoverable: false,
      });
    }
    const now = Date.now();
    const copy: BrandKit = {
      ...cloneBrandKit(existing),
      id: createId('brand-kit'),
      name: newName?.trim() || `${existing.name} Copy`,
      builtIn: false,
      createdAt: now,
      updatedAt: now,
    };
    const validated = assertValid(brandKitSchema, copy, PSNAP_ERROR_CODES.VALIDATION_FAILED);
    await this.db.brandKits.put(validated);
    return validated;
  }

  async deleteBrandKit(id: string, options: { allowBuiltIn?: boolean } = {}): Promise<boolean> {
    return this.db.transaction('rw', this.db.brandKits, async () => {
      const existing = await this.db.brandKits.get(id);
      if (!existing) return false;
      if (existing.builtIn && !options.allowBuiltIn) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.STORAGE_FAILED,
          message: `Starter brand kit "${existing.name}" cannot be deleted.`,
          recoverable: false,
        });
      }
      await this.db.brandKits.delete(id);
      return true;
    });
  }
}
