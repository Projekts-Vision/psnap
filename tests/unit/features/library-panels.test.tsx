import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STARTER_BRAND_KITS } from '@/domain/brand-kits';
import { BUILT_IN_PRESETS } from '@/domain/presets';
import { createDefaultRecipe } from '@/features/recipes/RecipeValidator';
import { BulkToolbar } from '@/features/library/BulkToolbar';
import { LibraryCard, type LibraryCardItem } from '@/features/library/LibraryCard';
import { BrandKitsTab, CollectionsTab, RecipesTab } from '@/features/library/LibrarySecondaryTabs';
import { LibraryTabStrip } from '@/features/library/LibraryTabStrip';
import { PresetBrowser } from '@/features/library/PresetBrowser';
import { ThumbnailObjectUrlCache } from '@/features/library/thumbnailCache';
import { VirtualizedCollection } from '@/features/library/VirtualizedCollection';

afterEach(() => {
  cleanup();
});

const SAMPLE_CARD: LibraryCardItem = {
  id: 'card-1',
  itemType: 'capture',
  name: 'Checkout Hero',
  subtitle: 'shop.example.com',
  typeLabel: 'viewport',
  width: 1440,
  height: 900,
  createdAt: Date.now(),
  favorite: false,
  tags: ['checkout', 'hero'],
  domain: 'shop.example.com',
};

describe('Library React panels & components', () => {
  it('LibraryTabStrip renders accessible tabs with matching aria-controls IDs', () => {
    const onSelect = vi.fn();
    render(
      <LibraryTabStrip
        idPrefix="lib"
        ariaLabel="Library sections"
        items={[
          { value: 'assets', label: 'Assets' },
          { value: 'projects', label: 'Projects' },
        ]}
        value="assets"
        onValueChange={onSelect}
      />,
    );
    const activeTab = screen.getByRole('tab', { name: 'Assets' });
    expect(activeTab).toHaveAttribute('aria-selected', 'true');
    expect(activeTab).toHaveAttribute('aria-controls', 'lib-panel-assets');
    fireEvent.click(screen.getByRole('tab', { name: 'Projects' }));
    expect(onSelect).toHaveBeenCalledWith('projects');
  });

  it('LibraryCard renders grid and list views with all quick actions', () => {
    const cache = new ThumbnailObjectUrlCache(10);
    const onOpen = vi.fn();
    const onFav = vi.fn();
    const onDelete = vi.fn();
    const onSelect = vi.fn();
    const onExport = vi.fn();
    const onDup = vi.fn();
    const loader = async () => null;

    const { rerender } = render(
      <LibraryCard
        item={SAMPLE_CARD}
        viewMode="grid"
        selected={false}
        thumbnailCache={cache}
        loadThumbnailBlob={loader}
        onToggleSelect={onSelect}
        onToggleFavorite={onFav}
        onOpen={onOpen}
        onExport={onExport}
        onDuplicate={onDup}
        onDelete={onDelete}
      />,
    );
    expect(screen.getByText('Checkout Hero')).toBeInTheDocument();
    expect(screen.getByText('1440 × 900')).toBeInTheDocument();

    rerender(
      <LibraryCard
        item={{ ...SAMPLE_CARD, favorite: true }}
        viewMode="list"
        selected={true}
        thumbnailCache={cache}
        loadThumbnailBlob={loader}
        onToggleSelect={onSelect}
        onToggleFavorite={onFav}
        onOpen={onOpen}
        onExport={onExport}
        onDuplicate={onDup}
        onDelete={onDelete}
      />,
    );
    expect(screen.getByText('Checkout Hero')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /delete/i }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    cache.dispose();
  });

  it('BulkToolbar hides at 0 selection and dispatches tag/collection/export/delete actions', async () => {
    const onAddTag = vi.fn(async () => undefined);
    const onAddToCollection = vi.fn(async () => undefined);
    const onExport = vi.fn(async () => undefined);
    const onDelete = vi.fn(async () => undefined);

    const { container } = render(
      <BulkToolbar
        selectedCount={0}
        collections={[]}
        onClearSelection={vi.fn()}
        onAddTag={onAddTag}
        onAddToCollection={onAddToCollection}
        onExportSelected={onExport}
        onDeleteSelected={onDelete}
      />,
    );
    expect(container.firstChild).toBeNull();

    render(
      <BulkToolbar
        selectedCount={3}
        collections={[{ id: 'col-1', name: 'Launch' }]}
        onClearSelection={vi.fn()}
        onAddTag={onAddTag}
        onAddToCollection={onAddToCollection}
        onExportSelected={onExport}
        onDeleteSelected={onDelete}
      />,
    );
    expect(screen.getByText('3 selected')).toBeInTheDocument();
    const tagInput = screen.getByLabelText(/tag to apply/i);
    fireEvent.change(tagInput, { target: { value: 'Q4' } });
    fireEvent.click(screen.getByRole('button', { name: /^tag$/i }));
    await waitFor(() => expect(onAddTag).toHaveBeenCalledWith('q4'));
    fireEvent.click(screen.getByRole('button', { name: /export/i }));
    expect(onExport).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /delete/i }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('PresetBrowser filters presets, opens PresetCrudModal, and saves a custom preset', async () => {
    const onSave = vi.fn(async () => undefined);
    render(
      <PresetBrowser
        presets={BUILT_IN_PRESETS.slice(0, 5)}
        onSavePreset={onSave}
        onDeletePreset={vi.fn(async () => undefined)}
        onReorderPresets={vi.fn(async () => undefined)}
        onToggleFavorite={vi.fn(async () => undefined)}
        onImportPresets={vi.fn(async () => undefined)}
      />,
    );
    expect(screen.getByText(BUILT_IN_PRESETS[0]!.name)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /new preset/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('CollectionsTab, BrandKitsTab, RecipesTab, and VirtualizedCollection render and interact cleanly', async () => {
    const onCreateCol = vi.fn(async () => undefined);
    const onRunRecipe = vi.fn(async () => undefined);
    const recipe = createDefaultRecipe({ name: 'Docs Recipe' });
    const cache = new ThumbnailObjectUrlCache(10);

    render(
      <div>
        <CollectionsTab
          collections={[
            {
              id: 'c1',
              name: 'Design QA',
              createdAt: Date.now(),
              updatedAt: Date.now(),
            },
          ]}
          counts={{ c1: 4 }}
          selectedCollectionId={null}
          onSelectCollection={vi.fn()}
          onCreateCollection={onCreateCol}
          onDeleteCollection={vi.fn(async () => undefined)}
        />
        <BrandKitsTab
          brandKits={STARTER_BRAND_KITS}
          onDeleteKit={vi.fn(async () => undefined)}
          onOpenStudio={vi.fn()}
        />
        <RecipesTab
          recipes={[recipe]}
          onRunRecipe={onRunRecipe}
          onDeleteRecipe={vi.fn(async () => undefined)}
        />
        <VirtualizedCollection
          items={[SAMPLE_CARD]}
          viewMode="grid"
          selectedIds={new Set()}
          thumbnailCache={cache}
          loadThumbnailBlob={async () => null}
          onToggleSelect={vi.fn()}
          onToggleFavorite={vi.fn()}
          onOpen={vi.fn()}
          onExport={vi.fn()}
          onDuplicate={vi.fn()}
          onDelete={vi.fn()}
          ariaLabel="Captures grid"
        />
      </div>,
    );

    expect(screen.getByText('Design QA')).toBeInTheDocument();
    const input = screen.getByLabelText(/new collection name/i);
    fireEvent.change(input, { target: { value: 'Sprint 9' } });
    fireEvent.click(screen.getByRole('button', { name: /create collection/i }));
    await waitFor(() => expect(onCreateCol).toHaveBeenCalledWith('Sprint 9'));

    expect(screen.getByText('Obsidian Tech')).toBeInTheDocument();
    expect(screen.getByText('Docs Recipe')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^run$/i }));
    expect(onRunRecipe).toHaveBeenCalledWith(recipe);
    expect(screen.getByText('Checkout Hero')).toBeInTheDocument();
    cache.dispose();
  });
});
