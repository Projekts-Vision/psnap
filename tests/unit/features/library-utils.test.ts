import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  filterAndSortItems,
  formatBytes,
  groupItemsByDomain,
} from '@/features/library/libraryFilters';
import { ThumbnailObjectUrlCache } from '@/features/library/thumbnailCache';
import { computeColumns, computeVirtualRange } from '@/features/library/virtualizer';

describe('Library utilities — filters, virtualizer, and thumbnail cache', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('filters by query, domain, tags, mode, favorites and sorts deterministically', () => {
    const now = Date.now();
    const items = [
      {
        id: '1',
        name: 'Pricing Hero',
        domain: 'example.com',
        tags: ['hero', 'marketing'],
        mode: 'viewport',
        favorite: true,
        byteSize: 4000,
        createdAt: now - 10_000,
      },
      {
        id: '2',
        name: 'Billing Table',
        domain: 'app.acme.test',
        tags: ['dashboard'],
        mode: 'container',
        favorite: false,
        byteSize: 12000,
        createdAt: now - 5_000,
      },
    ];

    expect(
      filterAndSortItems(items, {
        query: 'pricing',
        domain: null,
        tags: [],
        mode: null,
        dateRange: 'all',
        sort: 'newest',
      }).map((i) => i.id),
    ).toEqual(['1']);

    expect(
      filterAndSortItems(items, {
        query: '',
        domain: null,
        tags: ['dashboard'],
        mode: 'container',
        dateRange: 'all',
        sort: 'size',
      }).map((i) => i.id),
    ).toEqual(['2']);

    expect(
      filterAndSortItems(items, {
        query: '',
        domain: null,
        tags: [],
        mode: null,
        dateRange: 'all',
        sort: 'size',
        favoritesOnly: true,
      }).map((i) => i.id),
    ).toEqual(['1']);

    const groups = groupItemsByDomain(items);
    expect(groups.map((g) => g.domain)).toEqual(['app.acme.test', 'example.com']);
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.0 MB');
  });

  it('virtualizes 100+ items with bounded visible window', () => {
    expect(computeColumns(1000, 'grid', 232, 14)).toBeGreaterThanOrEqual(3);
    expect(computeColumns(1000, 'list', 232, 6)).toBe(1);

    const range = computeVirtualRange({
      itemCount: 500,
      containerWidth: 1000,
      viewportHeight: 600,
      scrollTop: 0,
      viewMode: 'grid',
    });
    expect(range.startIndex).toBe(0);
    expect(range.endIndex).toBeLessThan(100);
    expect(range.totalHeight).toBeGreaterThan(1000);

    const empty = computeVirtualRange({
      itemCount: 0,
      containerWidth: 1000,
      viewportHeight: 600,
      scrollTop: 0,
      viewMode: 'grid',
    });
    expect(empty.totalHeight).toBe(0);
    expect(empty.endIndex).toBe(0);
  });

  it('evicts LRU thumbnails and revokes ObjectURLs on eviction and dispose', async () => {
    let seq = 0;
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const createSpy = vi.fn(() => `blob:thumb-${++seq}`);
    const revokeSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createSpy,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeSpy,
    });
    try {
      const cache = new ThumbnailObjectUrlCache(2);
      const loader = async () => new Blob(['x'], { type: 'image/png' });

      const u1 = await cache.load('a', loader);
      await cache.load('b', loader);
      // Touch 'a' so 'b' becomes LRU
      expect(cache.get('a')).toBe(u1);
      await cache.load('c', loader);

      expect(createSpy).toHaveBeenCalledTimes(3);
      expect(revokeSpy).toHaveBeenCalledWith('blob:thumb-2');
      expect(cache.size).toBe(2);

      cache.dispose();
      expect(revokeSpy).toHaveBeenCalledTimes(3);
      expect(cache.size).toBe(0);
    } finally {
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: origCreate,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: origRevoke,
      });
    }
  });
});
