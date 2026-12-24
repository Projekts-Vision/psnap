import { useEffect, useMemo, useRef, useState } from 'react';
import { LibraryCard, type LibraryCardItem } from './LibraryCard';
import type { ThumbnailBlobLoader, ThumbnailObjectUrlCache } from './thumbnailCache';
import { computeVirtualRange } from './virtualizer';

export interface VirtualizedCollectionProps {
  items: readonly LibraryCardItem[];
  viewMode: 'grid' | 'list';
  resetKey?: string | number;
  selectedIds: ReadonlySet<string>;
  thumbnailCache: ThumbnailObjectUrlCache;
  loadThumbnailBlob: ThumbnailBlobLoader;
  onToggleSelect: (id: string) => void;
  onToggleFavorite: (item: LibraryCardItem) => void;
  onOpen: (item: LibraryCardItem) => void;
  onCopyImage?: (item: LibraryCardItem) => void;
  onExport: (item: LibraryCardItem) => void;
  onDuplicate: (item: LibraryCardItem) => void;
  onDelete: (item: LibraryCardItem) => void;
  ariaLabel: string;
}

export function VirtualizedCollection({
  items,
  viewMode,
  resetKey,
  selectedIds,
  thumbnailCache,
  loadThumbnailBlob,
  onToggleSelect,
  onToggleFavorite,
  onOpen,
  onCopyImage,
  onExport,
  onDuplicate,
  onDelete,
  ariaLabel,
}: VirtualizedCollectionProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [size, setSize] = useState({ width: 960, height: 640 });

  useEffect(() => {
    setScrollTop(0);
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [resetKey, viewMode, items.length]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const update = () => {
      setSize({
        width: el.clientWidth || 960,
        height: el.clientHeight || 640,
      });
    };
    update();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }

    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const range = useMemo(
    () =>
      computeVirtualRange({
        itemCount: items.length,
        containerWidth: size.width,
        viewportHeight: size.height,
        scrollTop,
        viewMode,
      }),
    [items.length, size.width, size.height, scrollTop, viewMode],
  );

  const visibleSlice = useMemo(
    () => items.slice(range.startIndex, range.endIndex),
    [items, range.startIndex, range.endIndex],
  );

  return (
    <div
      ref={scrollRef}
      role="region"
      aria-label={ariaLabel}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      className="min-h-[360px] flex-1 overflow-y-auto pr-1"
    >
      <div className="relative w-full" style={{ height: range.totalHeight }}>
        <div
          className={viewMode === 'grid' ? 'grid' : 'flex flex-col'}
          style={{
            transform: `translateY(${range.offsetY}px)`,
            gap: `${range.gap}px`,
            gridTemplateColumns:
              viewMode === 'grid' ? `repeat(${range.columns}, minmax(0, 1fr))` : undefined,
          }}
        >
          {visibleSlice.map((item) => (
            <LibraryCard
              key={`${item.itemType}-${item.id}`}
              item={item}
              viewMode={viewMode}
              selected={selectedIds.has(item.id)}
              thumbnailCache={thumbnailCache}
              loadThumbnailBlob={loadThumbnailBlob}
              onToggleSelect={onToggleSelect}
              onToggleFavorite={onToggleFavorite}
              onOpen={onOpen}
              onCopyImage={onCopyImage}
              onExport={onExport}
              onDuplicate={onDuplicate}
              onDelete={onDelete}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
