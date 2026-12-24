import { useCallback, useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { CommandAction } from '@/application/commands/registry';
import type { BrandKit } from '@/domain/brand-kits';
import type { ViewportPreset } from '@/domain/presets';
import type { CaptureRecipe } from '@/domain/recipes';
import { BrandKitsPanel } from '@/features/brand-kits';
import {
  BulkToolbar,
  CollectionsTab,
  DEFAULT_LIBRARY_FILTERS,
  LibraryCard,
  LibraryTabStrip,
  PresetBrowser,
  ThumbnailObjectUrlCache,
  VirtualizedCollection,
  filterAndSortItems,
  formatBytes,
  groupItemsByDomain,
  type LibraryCardItem,
  type LibraryFilterState,
  type LibraryTab,
} from '@/features/library';
import { RecipesPanel } from '@/features/recipes';
import { sendMessage } from '@/messaging/transport';
import { checkRestrictedUrl } from '@/platform/chrome';
import { createId } from '@/shared/utilities';
import {
  exportWorkspaceArchive,
  importArchive,
  inspectSharedAssets,
  runGarbageCollection,
  type SharedAssetImpact,
} from '@/storage/maintenance';
import { CommandCenter } from '@/ui/components';
import { useTheme } from '@/ui/hooks';
import {
  AlertTriangle,
  Archive,
  Command,
  FileImage,
  Grid3x3,
  HardDrive,
  List,
  PSnapMark,
  Search,
  Settings,
  Trash2,
  Upload,
} from '@/ui/icons';
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  IconButton,
  Input,
  ProgressBar,
  Select,
  cn,
} from '@/ui/primitives';
import {
  brandKitsRepo,
  captureToCardItem,
  capturesRepo,
  collectionsRepo,
  copyLibraryItemPng,
  createPreferencesStore,
  downloadBytes,
  exportLibraryItem,
  loadLibrarySnapshot,
  loadThumbnailBlobForAsset,
  openExtensionPage,
  openStudioItem,
  presetsRepo,
  projectToCardItem,
  projectsRepo,
  recipesRepo,
  assetsRepo,
  type LibrarySnapshot,
} from './libraryData';

const TABS: ReadonlyArray<{ value: LibraryTab; label: string }> = [
  { value: 'assets', label: 'Assets' },
  { value: 'projects', label: 'Projects' },
  { value: 'favorites', label: 'Favorites' },
  { value: 'collections', label: 'Collections' },
  { value: 'presets', label: 'Presets' },
  { value: 'brand-kits', label: 'Brand Kits' },
  { value: 'recipes', label: 'Recipes' },
];

const VALID_TABS = new Set<LibraryTab>(TABS.map((t) => t.value));

function readInitialFilters(): LibraryFilterState {
  if (typeof window === 'undefined') return DEFAULT_LIBRARY_FILTERS;
  const params = new URLSearchParams(window.location.search);
  const rawTab = params.get('tab') as LibraryTab | null;
  const rawQuery = params.get('q') ?? '';
  return {
    ...DEFAULT_LIBRARY_FILTERS,
    tab: rawTab && VALID_TABS.has(rawTab) ? rawTab : DEFAULT_LIBRARY_FILTERS.tab,
    query: rawQuery,
  };
}

export function LibraryApp() {
  useTheme();
  const tabIdPrefix = useId();
  const prefsStore = useMemo(() => createPreferencesStore(), []);
  const thumbnailCache = useMemo(() => new ThumbnailObjectUrlCache(180), []);
  const importInputRef = useRef<HTMLInputElement>(null);

  const [snapshot, setSnapshot] = useState<LibrarySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [filters, setFilters] = useState<LibraryFilterState>(readInitialFilters);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [commandOpen, setCommandOpen] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState<{
    items: LibraryCardItem[];
    impacts: SharedAssetImpact[];
  } | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const next = await loadLibrarySnapshot(prefsStore);
      setSnapshot(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load local Library database.');
    } finally {
      setLoading(false);
    }
  }, [prefsStore]);

  useEffect(() => {
    void refresh();
    const onFocus = () => {
      void refresh();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      thumbnailCache.dispose();
    };
  }, [refresh, thumbnailCache]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const showToast = useCallback((tone: 'success' | 'error', text: string) => {
    setToast({ tone, text });
  }, []);

  const rawItems = useMemo<LibraryCardItem[]>(() => {
    if (!snapshot) return [];
    const sizes = snapshot.assetByteSizes;
    if (filters.tab === 'projects') {
      return snapshot.projects.map((p) => projectToCardItem(p, sizes));
    }
    if (filters.tab === 'favorites') {
      return [
        ...snapshot.captures.filter((c) => c.favorite).map((c) => captureToCardItem(c, sizes)),
        ...snapshot.projects.filter((p) => p.favorite).map((p) => projectToCardItem(p, sizes)),
      ];
    }
    const base = snapshot.captures.map((c) => captureToCardItem(c, sizes));
    if (filters.selectedCollectionId) {
      const allowed = new Set(snapshot.collectionMembership[filters.selectedCollectionId] ?? []);
      return [...base, ...snapshot.projects.map((p) => projectToCardItem(p, sizes))].filter(
        (item) => allowed.has(item.id),
      );
    }
    return base;
  }, [snapshot, filters.tab, filters.selectedCollectionId]);

  const filteredItems = useMemo(
    () =>
      filterAndSortItems(rawItems, {
        query: filters.query,
        domain: filters.domain,
        tags: filters.tags,
        mode: filters.mode,
        dateRange: filters.dateRange,
        sort: filters.sort,
        favoritesOnly: filters.tab === 'favorites',
      }),
    [rawItems, filters],
  );

  const groupedItems = useMemo(
    () => (filters.groupByDomain ? groupItemsByDomain(filteredItems) : []),
    [filteredItems, filters.groupByDomain],
  );

  const availableDomains = useMemo(
    () =>
      Array.from(
        new Set(rawItems.map((i) => i.domain).filter((d): d is string => Boolean(d))),
      ).sort(),
    [rawItems],
  );
  const availableModes = useMemo(
    () => Array.from(new Set(rawItems.map((i) => i.typeLabel))).sort(),
    [rawItems],
  );
  const availableTags = useMemo(
    () =>
      Array.from(new Set(rawItems.flatMap((i) => i.tags)))
        .sort()
        .slice(0, 14),
    [rawItems],
  );

  const handleToggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const requestDelete = useCallback(
    async (items: LibraryCardItem[]) => {
      if (!snapshot || items.length === 0) return;
      const assetIds = new Set<string>();
      for (const item of items) {
        if (item.itemType === 'capture') {
          const cap = snapshot.captures.find((c) => c.id === item.id);
          if (cap) assetIds.add(cap.primaryAssetId);
        } else {
          const proj = snapshot.projects.find((p) => p.id === item.id);
          proj?.assetIds.forEach((id) => assetIds.add(id));
        }
      }
      const impacts = await inspectSharedAssets(undefined, [...assetIds]);
      setDeleteDialog({ items, impacts });
    },
    [snapshot],
  );

  const confirmDelete = useCallback(async () => {
    if (!deleteDialog || !snapshot) return;
    try {
      const deletedIds = new Set(deleteDialog.items.map((i) => i.id));
      const candidateAssetIds = new Set<string>();
      for (const item of deleteDialog.items) {
        if (item.itemType === 'project') {
          const proj = snapshot.projects.find((p) => p.id === item.id);
          proj?.assetIds.forEach((id) => candidateAssetIds.add(id));
          await projectsRepo.deleteProject(item.id);
        } else {
          const cap = snapshot.captures.find((c) => c.id === item.id);
          if (cap) {
            candidateAssetIds.add(cap.primaryAssetId);
            cap.assetIds.forEach((id) => candidateAssetIds.add(id));
          }
          await capturesRepo.deleteCapture(item.id);
        }
      }

      const stillUsed = new Set<string>();
      for (const cap of snapshot.captures) {
        if (deletedIds.has(cap.id)) continue;
        stillUsed.add(cap.primaryAssetId);
        cap.assetIds.forEach((id) => stillUsed.add(id));
      }
      for (const proj of snapshot.projects) {
        if (deletedIds.has(proj.id)) continue;
        proj.assetIds.forEach((id) => stillUsed.add(id));
      }

      for (const assetId of candidateAssetIds) {
        if (!stillUsed.has(assetId)) {
          await assetsRepo.deleteAsset(assetId).catch(() => false);
          thumbnailCache.invalidate(assetId);
        }
      }

      setSelectedIds(new Set());
      setDeleteDialog(null);
      await refresh();
      showToast('success', `Deleted ${deleteDialog.items.length} item(s).`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to delete selected items.');
    }
  }, [deleteDialog, refresh, showToast, snapshot, thumbnailCache]);

  const handleToggleFavorite = useCallback(
    async (item: LibraryCardItem) => {
      try {
        if (item.itemType === 'project') {
          await projectsRepo.setFavorite(item.id, !item.favorite);
        } else {
          await capturesRepo.setFavorite(item.id, !item.favorite);
        }
        await refresh();
      } catch (err) {
        showToast(
          'error',
          err instanceof Error ? err.message : 'Could not update favorite status.',
        );
      }
    },
    [refresh, showToast],
  );

  const handleDuplicate = useCallback(
    async (item: LibraryCardItem) => {
      if (!snapshot) return;
      try {
        const now = Date.now();
        if (item.itemType === 'project') {
          const found = await projectsRepo.getProjectWithDocument(item.id);
          if (!found) return;
          const nextDocId = createId('doc');
          const clonedDoc = found.document
            ? {
                ...found.document,
                id: nextDocId,
                name: `${found.project.name} Copy`,
                createdAt: now,
                updatedAt: now,
                revision: 1,
              }
            : undefined;
          await projectsRepo.createProject(
            {
              ...found.project,
              id: createId('proj'),
              documentId: nextDocId,
              name: `${found.project.name} Copy`,
              favorite: false,
              createdAt: now,
              updatedAt: now,
              revision: 1,
            },
            clonedDoc,
          );
        } else {
          const found = snapshot.captures.find((c) => c.id === item.id);
          if (!found) return;
          await capturesRepo.saveCapture({
            ...found,
            id: createId('cap'),
            title: `${found.title} Copy`,
            favorite: false,
            createdAt: now,
            updatedAt: now,
          });
        }
        await refresh();
        showToast('success', `Duplicated "${item.name}".`);
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'Could not duplicate item.');
      }
    },
    [snapshot, refresh, showToast],
  );

  const handleBackupWorkspace = async () => {
    try {
      const bytes = await exportWorkspaceArchive(undefined);
      const stamp = new Date().toISOString().slice(0, 10);
      downloadBytes(bytes, `psnap-workspace-${stamp}.psnap`, 'application/zip');
      showToast('success', 'Workspace backup exported.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Workspace backup failed.');
    }
  };

  const handleImportArchive = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const res = await importArchive(undefined, bytes);
      await refresh();
      const warnSuffix = res.warnings.length > 0 ? ` (${res.warnings.length} warning(s))` : '';
      showToast(
        'success',
        `Imported ${res.kind}: ${res.importedCounts.projects} projects, ${res.importedCounts.captures} captures${warnSuffix}.`,
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Invalid or unsafe .psnap archive.');
    }
  };

  const handleCleanupCache = async () => {
    try {
      const result = await runGarbageCollection(undefined, {
        cleanOrphanTempAssets: true,
        pruneUnreferencedImages: true,
      });
      await refresh();
      showToast(
        'success',
        `Cleaned ${result.deletedThumbnailIds.length} thumbnails and ${result.deletedTempAssetIds.length} temp/orphan assets (${formatBytes(result.reclaimedBytes)}).`,
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Cache cleanup failed.');
    }
  };

  const handleCommandExecute = (cmd: CommandAction) => {
    if (cmd.id === 'settings.open' || cmd.id === 'settings.shortcuts') {
      openExtensionPage('options.html', true);
    } else if (cmd.id === 'nav.studio') {
      openExtensionPage('studio.html', true);
    } else if (cmd.id === 'nav.library') {
      setFilters((prev) => ({ ...prev, tab: 'assets' }));
    } else if (cmd.id === 'recipes.run') {
      setFilters((prev) => ({ ...prev, tab: 'recipes' }));
    } else if (cmd.id === 'tools.privacy-shield') {
      openExtensionPage('studio.html?panel=privacy', true);
    } else if (cmd.id === 'tools.developer-lens') {
      openExtensionPage('studio.html?panel=devlens', true);
    } else if (cmd.id === 'capture.responsive') {
      openExtensionPage('studio.html?panel=showcase', true);
    } else if (cmd.id.startsWith('capture.') || cmd.id === 'tools.clean-capture') {
      showToast('success', 'Open the P-Snap popup on a website tab to start this capture action.');
    }
  };

  const resolveRecipeTargetTabId = async (): Promise<number | null> => {
    const params = new URLSearchParams(window.location.search);
    const paramTabId = Number(params.get('sourceTabId'));
    if (Number.isInteger(paramTabId) && paramTabId >= 0) {
      return paramTabId;
    }

    const storageArea = chrome.storage?.session ?? chrome.storage?.local;
    if (storageArea?.get) {
      try {
        const stored = await storageArea.get('psnap_last_active_tab');
        const entry = stored['psnap_last_active_tab'] as { tabId?: unknown } | undefined;
        if (typeof entry?.tabId === 'number' && Number.isInteger(entry.tabId) && entry.tabId >= 0) {
          return entry.tabId;
        }
      } catch {
        // Fall through to tab query.
      }
    }

    const currentTab = chrome.tabs?.getCurrent
      ? await chrome.tabs.getCurrent().catch(() => undefined)
      : undefined;
    const currentTabId = currentTab?.id;

    const tabs = await chrome.tabs.query({ windowType: 'normal' });
    const sorted = [...tabs]
      .filter((tab) => typeof tab.id === 'number' && tab.id !== currentTabId)
      .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));

    const visibleCapturable = sorted.find(
      (tab) => typeof tab.url === 'string' && !checkRestrictedUrl(tab.url).restricted,
    );
    if (typeof visibleCapturable?.id === 'number') {
      return visibleCapturable.id;
    }

    // Under MV3 activeTab-only, Chrome masks tab.url as undefined on non-extension tabs.
    const nonExtension = sorted.find(
      (tab) => !tab.url || !tab.url.startsWith('chrome-extension://'),
    );
    return typeof nonExtension?.id === 'number' ? nonExtension.id : null;
  };

  const handleRunRecipe = async (recipe: CaptureRecipe): Promise<void> => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage || !chrome.tabs?.query) {
      showToast('error', 'Recipe execution requires an active Chrome extension context.');
      return;
    }
    try {
      const targetTabId = await resolveRecipeTargetTabId();
      if (targetTabId === null) {
        showToast('error', 'Open a website tab first to run a recipe.');
        return;
      }
      const result = await sendMessage<
        { recipeId: string; tabId: number },
        { jobId: string; status: string }
      >('recipe:run', {
        recipeId: recipe.id,
        tabId: targetTabId,
      });
      showToast('success', `Recipe "${recipe.name}" started (${result.status}).`);
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : 'Could not run recipe on an open webpage tab.',
      );
    }
  };

  const handleCopyImage = useCallback(
    async (item: LibraryCardItem) => {
      try {
        await copyLibraryItemPng(item);
        showToast('success', `Copied "${item.name}" PNG to clipboard.`);
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'Could not copy PNG to clipboard.');
      }
    },
    [showToast],
  );

  const tabItemsWithCounts = useMemo(
    () =>
      TABS.map((tab) => {
        if (!snapshot) return tab;
        const counts: Record<LibraryTab, number> = {
          assets: snapshot.captures.length,
          projects: snapshot.projects.length,
          favorites:
            snapshot.captures.filter((c) => c.favorite).length +
            snapshot.projects.filter((p) => p.favorite).length,
          collections: snapshot.collections.length,
          presets: snapshot.presets.length,
          'brand-kits': snapshot.brandKits.length,
          recipes: snapshot.recipes.length,
        };
        return { ...tab, count: counts[tab.value] };
      }),
    [snapshot],
  );

  const storagePct = snapshot ? Math.min(100, Math.round(snapshot.storage.percentUsed)) : 0;
  const storageTone =
    snapshot?.storage.warningLevel === 'exceeded' || snapshot?.storage.warningLevel === 'critical'
      ? 'error'
      : snapshot?.storage.warningLevel === 'warning'
        ? 'warning'
        : 'accent';

  const isCollectionTab =
    filters.tab === 'assets' || filters.tab === 'projects' || filters.tab === 'favorites';

  const selectedItems = filteredItems.filter((item) => selectedIds.has(item.id));
  const sharedCount = deleteDialog?.impacts.filter((i) => i.referenceCount > 1).length ?? 0;

  return (
    <div className="flex min-h-screen flex-col bg-[var(--surface-app)] text-[var(--text-primary)]">
      <header className="sticky top-0 z-[var(--z-sticky)] border-b border-[var(--border-subtle)] bg-[var(--surface-panel)]/95 px-5 py-3 backdrop-blur-xs">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <PSnapMark size={24} variant="badge" />
            <h1 className="text-base font-semibold tracking-tight">Library</h1>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => openExtensionPage('studio.html', true)}
            >
              Studio
            </Button>
          </div>

          <div className="flex min-w-[200px] flex-1 max-w-md items-center gap-2">
            <Input
              aria-label="Search library"
              placeholder="Search captures, projects, domains, tags..."
              value={filters.query}
              onChange={(e) => setFilters((prev) => ({ ...prev, query: e.target.value }))}
              leftSlot={<Search className="h-4 w-4" strokeWidth={1.75} />}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={importInputRef}
              type="file"
              accept=".psnap,application/zip"
              onChange={handleImportArchive}
              className="hidden"
              aria-hidden="true"
            />
            <Button
              size="sm"
              variant="secondary"
              leftIcon={<Command className="h-3.5 w-3.5" strokeWidth={1.75} />}
              onClick={() => setCommandOpen(true)}
            >
              Commands
            </Button>
            <Button
              size="sm"
              variant="secondary"
              leftIcon={<Upload className="h-3.5 w-3.5" strokeWidth={1.75} />}
              onClick={() => importInputRef.current?.click()}
            >
              Import .psnap
            </Button>
            <Button
              size="sm"
              variant="primary"
              leftIcon={<Archive className="h-3.5 w-3.5" strokeWidth={1.75} />}
              onClick={() => void handleBackupWorkspace()}
            >
              Backup Workspace
            </Button>
            <IconButton
              size="sm"
              variant="secondary"
              label="Open Settings"
              icon={<Settings className="h-4 w-4" strokeWidth={1.75} />}
              onClick={() => openExtensionPage('options.html', true)}
            />
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="overflow-x-auto">
            <LibraryTabStrip
              idPrefix={tabIdPrefix}
              items={tabItemsWithCounts}
              value={filters.tab}
              onValueChange={(tab) => {
                setSelectedIds(new Set());
                setFilters((prev) => ({
                  ...prev,
                  tab,
                  domain: tab !== prev.tab ? null : prev.domain,
                  mode: tab !== prev.tab ? null : prev.mode,
                  tags: tab !== prev.tab ? [] : prev.tags,
                  selectedCollectionId: tab === 'assets' ? prev.selectedCollectionId : null,
                }));
              }}
              ariaLabel="Library sections"
            />
          </div>

          {snapshot && (
            <div className="flex items-center gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 py-1.5">
              <HardDrive className="h-4 w-4 shrink-0 text-[var(--text-muted)]" strokeWidth={1.75} />
              <div className="w-36">
                <ProgressBar
                  label="Storage usage"
                  value={storagePct}
                  max={100}
                  tone={storageTone}
                  hideLabel
                />
              </div>
              <span className="text-xs tabular-nums text-[var(--text-secondary)]">
                {formatBytes(snapshot.storage.internalBytes)} /{' '}
                {formatBytes(snapshot.storage.budgetBytes)}
              </span>
              <IconButton
                size="sm"
                label="Clean orphan cache"
                icon={<Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
                onClick={() => void handleCleanupCache()}
              />
            </div>
          )}
        </div>

        {toast && (
          <div
            role={toast.tone === 'error' ? 'alert' : 'status'}
            className={cn(
              'flex items-center justify-between rounded-[var(--radius-sm)] border px-3 py-2 text-xs',
              toast.tone === 'error'
                ? 'border-[var(--status-error)]/40 bg-[var(--status-error-subtle)] text-[var(--status-error)]'
                : 'border-[var(--status-success)]/40 bg-[var(--status-success-subtle)] text-[var(--status-success)]',
            )}
          >
            <span>{toast.text}</span>
            <Button size="sm" variant="ghost" onClick={() => setToast(null)}>
              Dismiss
            </Button>
          </div>
        )}

        <div
          id={`${tabIdPrefix}-panel-${filters.tab}`}
          role="tabpanel"
          aria-labelledby={`${tabIdPrefix}-tab-${filters.tab}`}
          className="flex flex-1 flex-col gap-4"
        >
          {error ? (
            <EmptyState
              icon={
                <AlertTriangle className="h-5 w-5 text-[var(--status-error)]" strokeWidth={1.75} />
              }
              title="Could not load Library"
              description={error}
              action={
                <Button size="sm" variant="primary" onClick={() => void refresh()}>
                  Retry
                </Button>
              }
            />
          ) : loading ? (
            <div className="py-16 text-center text-sm text-[var(--text-muted)]">
              Loading local workspace...
            </div>
          ) : isCollectionTab ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="w-36">
                    <Select
                      aria-label="Filter by domain"
                      value={filters.domain ?? ''}
                      onChange={(e) =>
                        setFilters((prev) => ({ ...prev, domain: e.target.value || null }))
                      }
                      options={[
                        { value: '', label: 'All domains' },
                        ...availableDomains.map((d) => ({ value: d, label: d })),
                      ]}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="w-32">
                    <Select
                      aria-label="Filter by type"
                      value={filters.mode ?? ''}
                      onChange={(e) =>
                        setFilters((prev) => ({ ...prev, mode: e.target.value || null }))
                      }
                      options={[
                        { value: '', label: 'All types' },
                        ...availableModes.map((m) => ({ value: m, label: m })),
                      ]}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="w-32">
                    <Select
                      aria-label="Filter by date range"
                      value={filters.dateRange}
                      onChange={(e) =>
                        setFilters((prev) => ({
                          ...prev,
                          dateRange: e.target.value as LibraryFilterState['dateRange'],
                        }))
                      }
                      options={[
                        { value: 'all', label: 'Any time' },
                        { value: 'today', label: 'Today' },
                        { value: '7d', label: 'Last 7 days' },
                        { value: '30d', label: 'Last 30 days' },
                      ]}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="w-32">
                    <Select
                      aria-label="Sort order"
                      value={filters.sort}
                      onChange={(e) =>
                        setFilters((prev) => ({
                          ...prev,
                          sort: e.target.value as LibraryFilterState['sort'],
                        }))
                      }
                      options={[
                        { value: 'newest', label: 'Newest' },
                        { value: 'oldest', label: 'Oldest' },
                        { value: 'name', label: 'Name' },
                        { value: 'size', label: 'Size' },
                      ]}
                      className="h-8 text-xs"
                    />
                  </div>
                  <Button
                    size="sm"
                    variant={filters.groupByDomain ? 'primary' : 'secondary'}
                    onClick={() =>
                      setFilters((prev) => ({ ...prev, groupByDomain: !prev.groupByDomain }))
                    }
                  >
                    Group by domain
                  </Button>
                </div>

                <div className="flex items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-0.5">
                  <IconButton
                    size="sm"
                    label="Grid view"
                    pressed={filters.viewMode === 'grid'}
                    icon={<Grid3x3 className="h-3.5 w-3.5" strokeWidth={1.75} />}
                    onClick={() => setFilters((prev) => ({ ...prev, viewMode: 'grid' }))}
                  />
                  <IconButton
                    size="sm"
                    label="List view"
                    pressed={filters.viewMode === 'list'}
                    icon={<List className="h-3.5 w-3.5" strokeWidth={1.75} />}
                    onClick={() => setFilters((prev) => ({ ...prev, viewMode: 'list' }))}
                  />
                </div>
              </div>

              {availableTags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5" aria-label="Tag filters">
                  {availableTags.map((tag) => {
                    const active = filters.tags.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setFilters((prev) => ({
                            ...prev,
                            tags: active ? prev.tags.filter((t) => t !== tag) : [...prev.tags, tag],
                          }))
                        }
                        className="cursor-pointer"
                      >
                        <Badge variant={active ? 'accent' : 'neutral'}>#{tag}</Badge>
                      </button>
                    );
                  })}
                </div>
              )}

              {filters.selectedCollectionId && snapshot && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3 py-2 text-xs">
                  <span className="font-medium text-[var(--text-primary)]">
                    Filtered by collection:{' '}
                    {snapshot.collections.find((c) => c.id === filters.selectedCollectionId)
                      ?.name ?? filters.selectedCollectionId}
                  </span>
                  <div className="flex items-center gap-2">
                    {selectedItems.length > 0 && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          const colId = filters.selectedCollectionId;
                          if (!colId) return;
                          void (async () => {
                            try {
                              for (const item of selectedItems) {
                                await collectionsRepo.removeItem(colId, item.id);
                              }
                              setSelectedIds(new Set());
                              await refresh();
                              showToast(
                                'success',
                                `Removed ${selectedItems.length} item(s) from collection.`,
                              );
                            } catch (err) {
                              showToast(
                                'error',
                                err instanceof Error
                                  ? err.message
                                  : 'Could not remove items from collection.',
                              );
                            }
                          })();
                        }}
                      >
                        Remove selected ({selectedItems.length})
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setFilters((prev) => ({ ...prev, selectedCollectionId: null }))
                      }
                    >
                      Clear
                    </Button>
                  </div>
                </div>
              )}

              <BulkToolbar
                selectedCount={selectedItems.length}
                collections={snapshot?.collections ?? []}
                onClearSelection={() => setSelectedIds(new Set())}
                onAddTag={async (tag) => {
                  try {
                    for (const item of selectedItems) {
                      if (item.itemType === 'project') {
                        await projectsRepo.updateTags(item.id, [...item.tags, tag]);
                      } else {
                        await capturesRepo.updateTags(item.id, [...item.tags, tag]);
                      }
                    }
                    await refresh();
                    showToast('success', `Tagged ${selectedItems.length} item(s) with #${tag}.`);
                  } catch (err) {
                    showToast('error', err instanceof Error ? err.message : 'Bulk tagging failed.');
                  }
                }}
                onAddToCollection={async (collectionId) => {
                  try {
                    const now = Date.now();
                    for (const item of selectedItems) {
                      await collectionsRepo.addItem({
                        collectionId,
                        itemId: item.id,
                        itemType: item.itemType,
                        order: 0,
                        addedAt: now,
                      });
                    }
                    await refresh();
                    showToast('success', `Added ${selectedItems.length} item(s) to collection.`);
                  } catch (err) {
                    showToast(
                      'error',
                      err instanceof Error ? err.message : 'Could not add items to collection.',
                    );
                  }
                }}
                onExportSelected={async () => {
                  try {
                    for (const item of selectedItems) {
                      await exportLibraryItem(item);
                    }
                    showToast('success', `Exported ${selectedItems.length} item(s).`);
                  } catch (err) {
                    showToast('error', err instanceof Error ? err.message : 'Export failed.');
                  }
                }}
                onDeleteSelected={() => requestDelete(selectedItems)}
              />

              {filteredItems.length === 0 ? (
                <EmptyState
                  icon={<FileImage className="h-5 w-5" strokeWidth={1.75} />}
                  title="Nothing here yet"
                  description="Capture a page from the P-Snap popup, open Studio to create a project, or import a .psnap archive."
                  action={
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => openExtensionPage('studio.html')}
                    >
                      Open Studio
                    </Button>
                  }
                />
              ) : filters.groupByDomain ? (
                <div className="flex flex-col gap-5">
                  {groupedItems.map((group) => (
                    <section key={group.domain} className="flex flex-col gap-2.5">
                      <div className="flex items-center gap-2">
                        <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                          {group.domain}
                        </h2>
                        <Badge variant="neutral">{group.items.length}</Badge>
                      </div>
                      <div
                        className={
                          filters.viewMode === 'grid'
                            ? 'grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
                            : 'flex flex-col gap-1.5'
                        }
                      >
                        {group.items.map((item) => (
                          <LibraryCard
                            key={`${item.itemType}-${item.id}`}
                            item={item}
                            viewMode={filters.viewMode}
                            selected={selectedIds.has(item.id)}
                            thumbnailCache={thumbnailCache}
                            loadThumbnailBlob={loadThumbnailBlobForAsset}
                            onToggleSelect={handleToggleSelect}
                            onToggleFavorite={(target) => void handleToggleFavorite(target)}
                            onOpen={openStudioItem}
                            onCopyImage={(target) => void handleCopyImage(target)}
                            onExport={(target) =>
                              void exportLibraryItem(target).catch((err) =>
                                showToast(
                                  'error',
                                  err instanceof Error ? err.message : 'Export failed.',
                                ),
                              )
                            }
                            onDuplicate={(target) => void handleDuplicate(target)}
                            onDelete={(target) => void requestDelete([target])}
                          />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              ) : (
                <VirtualizedCollection
                  ariaLabel={`${filters.tab} items`}
                  resetKey={`${filters.tab}-${filters.selectedCollectionId ?? ''}-${filters.domain ?? ''}-${filters.mode ?? ''}-${filters.sort}`}
                  items={filteredItems}
                  viewMode={filters.viewMode}
                  selectedIds={selectedIds}
                  thumbnailCache={thumbnailCache}
                  loadThumbnailBlob={loadThumbnailBlobForAsset}
                  onToggleSelect={handleToggleSelect}
                  onToggleFavorite={(target) => void handleToggleFavorite(target)}
                  onOpen={openStudioItem}
                  onCopyImage={(target) => void handleCopyImage(target)}
                  onExport={(target) =>
                    void exportLibraryItem(target).catch((err) =>
                      showToast('error', err instanceof Error ? err.message : 'Export failed.'),
                    )
                  }
                  onDuplicate={(target) => void handleDuplicate(target)}
                  onDelete={(target) => void requestDelete([target])}
                />
              )}
            </>
          ) : filters.tab === 'collections' && snapshot ? (
            <CollectionsTab
              collections={snapshot.collections}
              counts={snapshot.collectionCounts}
              selectedCollectionId={filters.selectedCollectionId}
              onSelectCollection={(id) =>
                setFilters((prev) => ({
                  ...prev,
                  selectedCollectionId: id,
                  tab: id ? 'assets' : prev.tab,
                }))
              }
              onCreateCollection={async (name) => {
                try {
                  const now = Date.now();
                  await collectionsRepo.createCollection({
                    id: createId('col'),
                    name,
                    createdAt: now,
                    updatedAt: now,
                  });
                  await refresh();
                } catch (err) {
                  showToast(
                    'error',
                    err instanceof Error ? err.message : 'Could not create collection.',
                  );
                }
              }}
              onRenameCollection={async (id, name) => {
                try {
                  await collectionsRepo.updateCollection(id, { name });
                  await refresh();
                } catch (err) {
                  showToast(
                    'error',
                    err instanceof Error ? err.message : 'Could not rename collection.',
                  );
                }
              }}
              onDeleteCollection={async (id) => {
                try {
                  await collectionsRepo.deleteCollection(id);
                  setFilters((prev) =>
                    prev.selectedCollectionId === id
                      ? { ...prev, selectedCollectionId: null }
                      : prev,
                  );
                  await refresh();
                } catch (err) {
                  showToast(
                    'error',
                    err instanceof Error ? err.message : 'Could not delete collection.',
                  );
                }
              }}
            />
          ) : filters.tab === 'presets' && snapshot ? (
            <PresetBrowser
              presets={snapshot.presets}
              onSavePreset={async (preset: ViewportPreset) => {
                try {
                  await presetsRepo.savePreset(preset);
                  await refresh();
                } catch (err) {
                  showToast('error', err instanceof Error ? err.message : 'Could not save preset.');
                }
              }}
              onDeletePreset={async (id) => {
                try {
                  await presetsRepo.deletePreset(id);
                  await refresh();
                } catch (err) {
                  showToast(
                    'error',
                    err instanceof Error ? err.message : 'Could not delete preset.',
                  );
                }
              }}
              onReorderPresets={async (ordered) => {
                try {
                  for (const preset of ordered) {
                    await presetsRepo.savePreset(preset);
                  }
                  await refresh();
                } catch (err) {
                  showToast(
                    'error',
                    err instanceof Error ? err.message : 'Could not reorder presets.',
                  );
                }
              }}
              onToggleFavorite={async (preset) => {
                try {
                  await presetsRepo.setFavorite(preset.id, !preset.favorite);
                  await refresh();
                } catch (err) {
                  showToast(
                    'error',
                    err instanceof Error ? err.message : 'Could not update favorite preset.',
                  );
                }
              }}
              onImportPresets={async (imported) => {
                try {
                  for (const preset of imported) {
                    await presetsRepo.savePreset(preset);
                  }
                  await refresh();
                } catch (err) {
                  showToast(
                    'error',
                    err instanceof Error ? err.message : 'Could not import presets.',
                  );
                }
              }}
              onUsePreset={(preset) =>
                openExtensionPage(`studio.html?presetId=${encodeURIComponent(preset.id)}`, true)
              }
            />
          ) : filters.tab === 'brand-kits' && snapshot ? (
            <BrandKitsPanel
              kits={snapshot.brandKits}
              onChangeKits={(nextKits: BrandKit[]) => {
                void (async () => {
                  try {
                    const nextIds = new Set(nextKits.map((k) => k.id));
                    for (const existing of snapshot.brandKits) {
                      if (!nextIds.has(existing.id) && !existing.builtIn) {
                        await brandKitsRepo.deleteBrandKit(existing.id);
                      }
                    }
                    for (const kit of nextKits) {
                      await brandKitsRepo.saveBrandKit(kit);
                    }
                    await refresh();
                  } catch (err) {
                    showToast(
                      'error',
                      err instanceof Error ? err.message : 'Could not save brand kit changes.',
                    );
                  }
                })();
              }}
              onApplyToStudio={(kit) =>
                openExtensionPage(
                  `studio.html?brandKitId=${encodeURIComponent(kit.id)}&panel=brand-kits`,
                  true,
                )
              }
            />
          ) : filters.tab === 'recipes' && snapshot ? (
            <RecipesPanel
              recipes={snapshot.recipes}
              availablePresets={snapshot.presets.map((p) => ({ id: p.id, label: p.name }))}
              availableBrandKits={snapshot.brandKits.map((k) => ({ id: k.id, label: k.name }))}
              onSaveRecipe={async (recipe) => {
                try {
                  await recipesRepo.saveRecipe(recipe);
                  await refresh();
                  showToast('success', `Saved recipe "${recipe.name}".`);
                } catch (err) {
                  showToast('error', err instanceof Error ? err.message : 'Could not save recipe.');
                }
              }}
              onDeleteRecipe={async (id) => {
                try {
                  await recipesRepo.deleteRecipe(id);
                  await refresh();
                  showToast('success', 'Deleted recipe.');
                } catch (err) {
                  showToast(
                    'error',
                    err instanceof Error ? err.message : 'Could not delete recipe.',
                  );
                }
              }}
              onRunRecipe={handleRunRecipe}
            />
          ) : null}
        </div>
      </main>

      <Dialog
        open={Boolean(deleteDialog)}
        onClose={() => setDeleteDialog(null)}
        title={`Delete ${deleteDialog?.items.length ?? 0} item(s)?`}
        description="This removes selected entries from your local Library."
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteDialog(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void confirmDelete()}>
              Delete permanently
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2 text-xs text-[var(--text-secondary)]">
          {sharedCount > 0 && (
            <div className="rounded-[var(--radius-sm)] border border-[var(--status-warning)]/40 bg-[var(--status-warning-subtle)] p-2.5 text-[var(--status-warning)]">
              Warning: {sharedCount} underlying asset(s) are shared across multiple projects or
              captures. Original shared asset blobs are preserved unless unreferenced.
            </div>
          )}
          <p>
            Deleting entries does not erase unreferenced source backups you have exported as{' '}
            <code className="font-[var(--font-mono)]">.psnap</code> files.
          </p>
        </div>
      </Dialog>

      <CommandCenter
        open={commandOpen}
        onClose={() => setCommandOpen(false)}
        context={{
          surface: 'library',
          hasActiveSelection: selectedIds.size > 0,
          isRestrictedPage: false,
        }}
        onExecute={handleCommandExecute}
      />
    </div>
  );
}
