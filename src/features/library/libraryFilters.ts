export type LibraryTab =
  'assets' | 'projects' | 'favorites' | 'collections' | 'presets' | 'brand-kits' | 'recipes';

export type DateRangeFilter = 'all' | 'today' | '7d' | '30d';
export type LibrarySortOrder = 'newest' | 'oldest' | 'name' | 'size';
export type LibraryViewMode = 'grid' | 'list';

export interface LibraryFilterState {
  tab: LibraryTab;
  query: string;
  domain: string | null;
  tags: string[];
  mode: string | null;
  dateRange: DateRangeFilter;
  sort: LibrarySortOrder;
  viewMode: LibraryViewMode;
  groupByDomain: boolean;
  selectedCollectionId: string | null;
}

export const DEFAULT_LIBRARY_FILTERS: LibraryFilterState = {
  tab: 'assets',
  query: '',
  domain: null,
  tags: [],
  mode: null,
  dateRange: 'all',
  sort: 'newest',
  viewMode: 'grid',
  groupByDomain: false,
  selectedCollectionId: null,
};

export interface FilterableItem {
  id: string;
  name: string;
  createdAt: number;
  updatedAt?: number;
  favorite?: boolean;
  domain?: string;
  tags?: string[];
  mode?: string;
  typeLabel?: string;
  byteSize?: number;
  width?: number;
  height?: number;
}

export function getDateCutoff(range: DateRangeFilter, now = Date.now()): number | null {
  if (range === 'all') return null;
  if (range === 'today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return start.getTime();
  }
  const days = range === '7d' ? 7 : 30;
  return now - days * 24 * 60 * 60 * 1000;
}

export function filterAndSortItems<T extends FilterableItem>(
  items: readonly T[],
  filters: Pick<LibraryFilterState, 'query' | 'domain' | 'tags' | 'mode' | 'dateRange' | 'sort'> & {
    favoritesOnly?: boolean;
  },
  now = Date.now(),
): T[] {
  const q = filters.query.trim().toLowerCase();
  const cutoff = getDateCutoff(filters.dateRange, now);

  const filtered = items.filter((item) => {
    if (filters.favoritesOnly && !item.favorite) return false;
    if (filters.domain && (item.domain ?? 'local') !== filters.domain) return false;
    const itemMode = item.mode ?? item.typeLabel;
    if (filters.mode && itemMode !== filters.mode) return false;
    if (cutoff !== null && (item.updatedAt ?? item.createdAt) < cutoff) return false;
    if (filters.tags.length > 0) {
      const itemTags = item.tags ?? [];
      const hasAll = filters.tags.every((tag) => itemTags.includes(tag));
      if (!hasAll) return false;
    }
    if (q.length > 0) {
      const haystack = [item.name, item.domain ?? '', itemMode ?? '', ...(item.tags ?? [])]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    switch (filters.sort) {
      case 'oldest':
        return a.createdAt - b.createdAt;
      case 'name':
        return a.name.localeCompare(b.name);
      case 'size':
        return (b.byteSize ?? 0) - (a.byteSize ?? 0);
      case 'newest':
      default:
        return (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt);
    }
  });
}

export interface DomainGroup<T> {
  domain: string;
  items: T[];
}

export function groupItemsByDomain<T extends FilterableItem>(
  items: readonly T[],
): DomainGroup<T>[] {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = item.domain && item.domain.trim().length > 0 ? item.domain : 'local';
    const bucket = map.get(key);
    if (bucket) {
      bucket.push(item);
    } else {
      map.set(key, [item]);
    }
  }
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([domain, groupItems]) => ({ domain, items: groupItems }));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function formatShortDate(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });
}
