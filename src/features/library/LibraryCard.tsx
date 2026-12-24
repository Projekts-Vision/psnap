import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileImage,
  FolderOpen,
  Layers,
  Star,
  Trash2,
} from '@/ui/icons';
import { Badge, IconButton, cn } from '@/ui/primitives';
import { formatShortDate } from './libraryFilters';
import type { ThumbnailBlobLoader, ThumbnailObjectUrlCache } from './thumbnailCache';

export interface LibraryCardItem {
  id: string;
  itemType: 'capture' | 'project';
  name: string;
  subtitle?: string;
  typeLabel: string;
  mode?: string;
  width?: number;
  height?: number;
  createdAt: number;
  updatedAt?: number;
  favorite: boolean;
  tags: string[];
  thumbnailAssetId?: string;
  byteSize?: number;
  domain?: string;
}

export interface LibraryCardProps {
  item: LibraryCardItem;
  viewMode: 'grid' | 'list';
  selected: boolean;
  thumbnailCache: ThumbnailObjectUrlCache;
  loadThumbnailBlob: ThumbnailBlobLoader;
  onToggleSelect: (id: string) => void;
  onToggleFavorite: (item: LibraryCardItem) => void;
  onOpen: (item: LibraryCardItem) => void;
  onCopyImage?: (item: LibraryCardItem) => void;
  onExport: (item: LibraryCardItem) => void;
  onDuplicate: (item: LibraryCardItem) => void;
  onDelete: (item: LibraryCardItem) => void;
}

function useAsyncThumbnail(
  assetId: string | undefined,
  cache: ThumbnailObjectUrlCache,
  loader: ThumbnailBlobLoader,
): string | null {
  const [url, setUrl] = useState<string | null>(() => (assetId ? cache.get(assetId) : null));

  useEffect(() => {
    if (!assetId) {
      setUrl(null);
      return;
    }
    const immediate = cache.get(assetId);
    if (immediate) {
      setUrl(immediate);
      return;
    }
    let active = true;
    void cache.load(assetId, loader).then((loaded) => {
      if (active) setUrl(loaded);
    });
    return () => {
      active = false;
    };
  }, [assetId, cache, loader]);

  return url;
}

export function LibraryCard({
  item,
  viewMode,
  selected,
  thumbnailCache,
  loadThumbnailBlob,
  onToggleSelect,
  onToggleFavorite,
  onOpen,
  onCopyImage,
  onExport,
  onDuplicate,
  onDelete,
}: LibraryCardProps) {
  const thumbUrl = useAsyncThumbnail(item.thumbnailAssetId, thumbnailCache, loadThumbnailBlob);
  const dimsText = item.width && item.height ? `${item.width} × ${item.height}` : '—';
  const dateText = formatShortDate(item.updatedAt ?? item.createdAt);

  if (viewMode === 'list') {
    return (
      <article
        className={cn(
          'flex h-[68px] items-center gap-3 rounded-[var(--radius-md)] border px-3',
          'transition-[border-color,background-color] duration-[var(--motion-fast)]',
          selected
            ? 'border-[var(--accent-primary)] bg-[var(--accent-subtle)]'
            : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] hover:border-[var(--border-default)] hover:bg-[var(--surface-elevated)]',
        )}
      >
        <button
          type="button"
          role="checkbox"
          aria-checked={selected}
          aria-label={`Select ${item.name}`}
          onClick={() => onToggleSelect(item.id)}
          className={cn(
            'flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border cursor-pointer',
            selected
              ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--accent-contrast)]'
              : 'border-[var(--border-strong)] bg-transparent',
          )}
        >
          {selected && <Check className="h-3 w-3" strokeWidth={2.5} />}
        </button>

        <button
          type="button"
          onClick={() => onOpen(item)}
          className="relative h-11 w-16 shrink-0 overflow-hidden rounded-[var(--radius-xs)] border border-[var(--border-subtle)] bg-[var(--surface-app)] cursor-pointer"
          aria-label={`Open ${item.name} in Studio`}
        >
          {thumbUrl ? (
            <img
              src={thumbUrl}
              alt={item.name}
              loading="lazy"
              className="h-full w-full object-cover"
            />
          ) : (
            <span className="flex h-full w-full items-center justify-center text-[var(--text-muted)]">
              {item.itemType === 'project' ? (
                <FolderOpen className="h-4 w-4" strokeWidth={1.75} />
              ) : (
                <FileImage className="h-4 w-4" strokeWidth={1.75} />
              )}
            </span>
          )}
        </button>

        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => onOpen(item)}
            className="block max-w-full truncate text-left text-sm font-medium text-[var(--text-primary)] hover:underline cursor-pointer"
          >
            {item.name}
          </button>
          <div className="mt-0.5 flex items-center gap-2 text-xs text-[var(--text-muted)]">
            {item.domain && <span className="truncate">{item.domain}</span>}
            {item.tags.slice(0, 2).map((tag) => (
              <span key={tag} className="truncate text-[var(--text-secondary)]">
                #{tag}
              </span>
            ))}
          </div>
        </div>

        <Badge variant={item.itemType === 'project' ? 'accent' : 'neutral'}>{item.typeLabel}</Badge>
        <span className="hidden w-24 text-right text-xs tabular-nums text-[var(--text-secondary)] sm:block">
          {dimsText}
        </span>
        <span className="hidden w-16 text-right text-xs text-[var(--text-muted)] md:block">
          {dateText}
        </span>

        <div className="flex shrink-0 items-center gap-0.5">
          <IconButton
            size="sm"
            label={item.favorite ? `Unfavorite ${item.name}` : `Favorite ${item.name}`}
            pressed={item.favorite}
            icon={
              <Star
                className="h-3.5 w-3.5"
                strokeWidth={1.75}
                fill={item.favorite ? 'currentColor' : 'none'}
              />
            }
            onClick={() => onToggleFavorite(item)}
          />
          {onCopyImage && item.itemType === 'capture' && (
            <IconButton
              size="sm"
              label={`Copy ${item.name} PNG to clipboard`}
              icon={<Copy className="h-3.5 w-3.5" strokeWidth={1.75} />}
              onClick={() => onCopyImage(item)}
            />
          )}
          <IconButton
            size="sm"
            label={`Open ${item.name} in Studio`}
            icon={<ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />}
            onClick={() => onOpen(item)}
          />
          <IconButton
            size="sm"
            label={`Export ${item.name}`}
            icon={<Download className="h-3.5 w-3.5" strokeWidth={1.75} />}
            onClick={() => onExport(item)}
          />
          <IconButton
            size="sm"
            label={`Duplicate ${item.name}`}
            icon={<Layers className="h-3.5 w-3.5" strokeWidth={1.75} />}
            onClick={() => onDuplicate(item)}
          />
          <IconButton
            size="sm"
            variant="danger"
            label={`Delete ${item.name}`}
            icon={<Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
            onClick={() => onDelete(item)}
          />
        </div>
      </article>
    );
  }

  return (
    <article
      className={cn(
        'group flex h-[228px] flex-col overflow-hidden rounded-[var(--radius-md)] border',
        'transition-[border-color,background-color] duration-[var(--motion-fast)]',
        selected
          ? 'border-[var(--accent-primary)] bg-[var(--accent-subtle)]'
          : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] hover:border-[var(--border-default)] hover:bg-[var(--surface-elevated)]',
      )}
    >
      <div className="relative h-[132px] w-full shrink-0 overflow-hidden bg-[var(--surface-app)]">
        <button
          type="button"
          onClick={() => onOpen(item)}
          className="h-full w-full cursor-pointer"
          aria-label={`Open ${item.name} in Studio`}
        >
          {thumbUrl ? (
            <img
              src={thumbUrl}
              alt={item.name}
              loading="lazy"
              className="h-full w-full object-cover object-top"
            />
          ) : (
            <span className="flex h-full w-full items-center justify-center text-[var(--text-muted)]">
              {item.itemType === 'project' ? (
                <FolderOpen className="h-7 w-7" strokeWidth={1.5} />
              ) : (
                <FileImage className="h-7 w-7" strokeWidth={1.5} />
              )}
            </span>
          )}
        </button>

        <button
          type="button"
          role="checkbox"
          aria-checked={selected}
          aria-label={`Select ${item.name}`}
          onClick={() => onToggleSelect(item.id)}
          className={cn(
            'absolute left-2 top-2 flex h-5 w-5 items-center justify-center rounded-[5px] border cursor-pointer',
            'transition-opacity duration-[var(--motion-fast)]',
            selected
              ? 'opacity-100 border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--accent-contrast)]'
              : 'opacity-80 group-hover:opacity-100 border-[var(--border-strong)] bg-[var(--surface-app)]/85 text-transparent',
          )}
        >
          {selected && <Check className="h-3 w-3" strokeWidth={2.5} />}
        </button>

        <div className="absolute right-1.5 top-1.5 flex items-center gap-1">
          <IconButton
            size="sm"
            variant="secondary"
            className="h-6 w-6 bg-[var(--surface-app)]/85"
            label={item.favorite ? `Unfavorite ${item.name}` : `Favorite ${item.name}`}
            pressed={item.favorite}
            icon={
              <Star
                className="h-3 w-3"
                strokeWidth={1.75}
                fill={item.favorite ? 'currentColor' : 'none'}
              />
            }
            onClick={() => onToggleFavorite(item)}
          />
        </div>
      </div>

      <div className="flex flex-1 flex-col justify-between p-2.5">
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onOpen(item)}
              className="truncate text-left text-xs font-medium text-[var(--text-primary)] hover:underline cursor-pointer"
            >
              {item.name}
            </button>
            <Badge
              variant={item.itemType === 'project' ? 'accent' : 'neutral'}
              className="px-1.5 py-0 text-[10px]"
            >
              {item.typeLabel}
            </Badge>
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
            <span className="truncate tabular-nums">{dimsText}</span>
            <span className="shrink-0">{dateText}</span>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-1.5">
          <span className="truncate text-[11px] text-[var(--text-muted)]">
            {item.domain ?? (item.tags[0] ? `#${item.tags[0]}` : 'Local')}
          </span>
          <div className="flex shrink-0 items-center gap-0.5 opacity-85 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
            {onCopyImage && item.itemType === 'capture' && (
              <IconButton
                size="sm"
                className="h-6 w-6"
                label={`Copy ${item.name} PNG to clipboard`}
                icon={<Copy className="h-3 w-3" strokeWidth={1.75} />}
                onClick={() => onCopyImage(item)}
              />
            )}
            <IconButton
              size="sm"
              className="h-6 w-6"
              label={`Open ${item.name} in Studio`}
              icon={<ExternalLink className="h-3 w-3" strokeWidth={1.75} />}
              onClick={() => onOpen(item)}
            />
            <IconButton
              size="sm"
              className="h-6 w-6"
              label={`Export ${item.name}`}
              icon={<Download className="h-3 w-3" strokeWidth={1.75} />}
              onClick={() => onExport(item)}
            />
            <IconButton
              size="sm"
              className="h-6 w-6"
              label={`Duplicate ${item.name}`}
              icon={<Layers className="h-3 w-3" strokeWidth={1.75} />}
              onClick={() => onDuplicate(item)}
            />
            <IconButton
              size="sm"
              variant="danger"
              className="h-6 w-6"
              label={`Delete ${item.name}`}
              icon={<Trash2 className="h-3 w-3" strokeWidth={1.75} />}
              onClick={() => onDelete(item)}
            />
          </div>
        </div>
      </div>
    </article>
  );
}
