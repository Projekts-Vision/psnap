import {
  collectionItemRecordSchema,
  collectionRecordSchema,
  type CollectionItemRecord,
  type CollectionRecord,
} from '@/domain/assets';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared/errors';
import { assertValid } from '@/shared/validation';
import { getDatabase, type PSnapDatabase } from '@/storage/database';

export class CollectionRepository {
  constructor(private readonly db: PSnapDatabase = getDatabase()) {}

  async createCollection(record: CollectionRecord): Promise<CollectionRecord> {
    const validated = assertValid(
      collectionRecordSchema,
      record,
      PSNAP_ERROR_CODES.VALIDATION_FAILED,
    );
    await this.db.collections.put(validated);
    return validated;
  }

  async updateCollection(
    id: string,
    patch: Partial<Pick<CollectionRecord, 'name' | 'description' | 'color'>>,
  ): Promise<CollectionRecord> {
    return this.db.transaction('rw', this.db.collections, async () => {
      const existing = await this.db.collections.get(id);
      if (!existing) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.NOT_FOUND,
          message: `Collection "${id}" not found.`,
          recoverable: false,
        });
      }
      const validated = assertValid(
        collectionRecordSchema,
        { ...existing, ...patch, updatedAt: Date.now() },
        PSNAP_ERROR_CODES.VALIDATION_FAILED,
      );
      await this.db.collections.put(validated);
      return validated;
    });
  }

  async getCollection(id: string): Promise<CollectionRecord | undefined> {
    return this.db.collections.get(id);
  }

  async listCollections(): Promise<CollectionRecord[]> {
    return this.db.collections.orderBy('name').toArray();
  }

  async deleteCollection(id: string): Promise<boolean> {
    const existing = await this.db.collections.get(id);
    if (!existing) return false;
    await this.db.transaction('rw', this.db.collections, this.db.collectionItems, async () => {
      await this.db.collectionItems.where('collectionId').equals(id).delete();
      await this.db.collections.delete(id);
    });
    return true;
  }

  async addItem(item: CollectionItemRecord): Promise<CollectionItemRecord> {
    const validated = assertValid(
      collectionItemRecordSchema,
      item,
      PSNAP_ERROR_CODES.VALIDATION_FAILED,
    );
    return this.db.transaction('rw', this.db.collections, this.db.collectionItems, async () => {
      const collectionExists = await this.db.collections.get(validated.collectionId);
      if (!collectionExists) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.NOT_FOUND,
          message: `Collection "${validated.collectionId}" not found.`,
          recoverable: false,
        });
      }
      await this.db.collectionItems.put(validated);
      await this.db.collections.update(validated.collectionId, { updatedAt: Date.now() });
      return validated;
    });
  }

  async removeItem(collectionId: string, itemId: string): Promise<boolean> {
    return this.db.transaction('rw', this.db.collections, this.db.collectionItems, async () => {
      const key: [string, string] = [collectionId, itemId];
      const existing = await this.db.collectionItems.get(key);
      if (!existing) return false;
      await this.db.collectionItems.delete(key);
      await this.db.collections.update(collectionId, { updatedAt: Date.now() });
      return true;
    });
  }

  async listItems(collectionId: string): Promise<CollectionItemRecord[]> {
    const items = await this.db.collectionItems
      .where('collectionId')
      .equals(collectionId)
      .toArray();
    return items.sort((a, b) => a.order - b.order || a.addedAt - b.addedAt);
  }

  async listCollectionsForItem(itemId: string): Promise<CollectionRecord[]> {
    const links = await this.db.collectionItems.where('itemId').equals(itemId).toArray();
    const ids = Array.from(new Set(links.map((link) => link.collectionId)));
    if (ids.length === 0) return [];
    const collections = await this.db.collections.bulkGet(ids);
    return collections.filter((item): item is CollectionRecord => Boolean(item));
  }

  async reorderItems(collectionId: string, orderedItemIds: readonly string[]): Promise<void> {
    await this.db.transaction('rw', this.db.collectionItems, this.db.collections, async () => {
      const existing = await this.db.collectionItems
        .where('collectionId')
        .equals(collectionId)
        .toArray();
      const byId = new Map(existing.map((entry) => [entry.itemId, entry]));
      const updated: CollectionItemRecord[] = [];
      let order = 0;

      for (const itemId of orderedItemIds) {
        const entry = byId.get(itemId);
        if (!entry) continue;
        updated.push({ ...entry, order });
        order += 1;
        byId.delete(itemId);
      }

      for (const remaining of byId.values()) {
        updated.push({ ...remaining, order });
        order += 1;
      }

      if (updated.length > 0) {
        await this.db.collectionItems.bulkPut(updated);
      }
      await this.db.collections.update(collectionId, { updatedAt: Date.now() });
    });
  }
}
