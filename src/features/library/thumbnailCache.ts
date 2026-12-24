export type ThumbnailBlobLoader = (assetId: string) => Promise<Blob | null>;

interface CacheEntry {
  url: string;
  lastUsed: number;
}

export class ThumbnailObjectUrlCache {
  private readonly maxEntries: number;
  private readonly entries = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<string | null>>();
  private readonly versions = new Map<string, number>();
  private tick = 0;

  constructor(maxEntries = 180) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  get size(): number {
    return this.entries.size;
  }

  get(assetId: string): string | null {
    const entry = this.entries.get(assetId);
    if (!entry) return null;
    entry.lastUsed = ++this.tick;
    return entry.url;
  }

  async load(assetId: string, loader: ThumbnailBlobLoader): Promise<string | null> {
    const cached = this.get(assetId);
    if (cached) return cached;

    const pending = this.inFlight.get(assetId);
    if (pending) return pending;

    const requestVersion = (this.versions.get(assetId) ?? 0) + 1;
    this.versions.set(assetId, requestVersion);

    const promise = loader(assetId)
      .then((blob) => {
        if (!blob) return null;
        if (this.versions.get(assetId) !== requestVersion) {
          return null;
        }
        const url = URL.createObjectURL(blob);
        this.setEntry(assetId, url);
        return url;
      })
      .catch(() => null)
      .finally(() => {
        if (this.inFlight.get(assetId) === promise) {
          this.inFlight.delete(assetId);
        }
      });

    this.inFlight.set(assetId, promise);
    return promise;
  }

  invalidate(assetId: string): void {
    this.versions.set(assetId, (this.versions.get(assetId) ?? 0) + 1);
    const existing = this.entries.get(assetId);
    if (existing) {
      this.entries.delete(assetId);
      URL.revokeObjectURL(existing.url);
    }
  }

  clear(): void {
    for (const [id, version] of this.versions) {
      this.versions.set(id, version + 1);
    }
    for (const entry of this.entries.values()) {
      URL.revokeObjectURL(entry.url);
    }
    this.entries.clear();
    this.inFlight.clear();
  }

  /** Revokes active URLs cleanly without permanently disabling reuse across React StrictMode remounts. */
  dispose(): void {
    this.clear();
  }

  private setEntry(assetId: string, url: string): void {
    const previous = this.entries.get(assetId);
    if (previous) {
      URL.revokeObjectURL(previous.url);
    }
    this.entries.set(assetId, { url, lastUsed: ++this.tick });
    this.evictIfNeeded();
  }

  private evictIfNeeded(): void {
    while (this.entries.size > this.maxEntries) {
      let oldestKey: string | null = null;
      let oldestTick = Number.POSITIVE_INFINITY;
      for (const [key, entry] of this.entries) {
        if (entry.lastUsed < oldestTick) {
          oldestTick = entry.lastUsed;
          oldestKey = key;
        }
      }
      if (oldestKey === null) break;
      const evicted = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (evicted) {
        URL.revokeObjectURL(evicted.url);
      }
    }
  }
}
