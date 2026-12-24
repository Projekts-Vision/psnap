import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { STARTER_BRAND_KITS } from '@/domain/brand-kits';
import type { CaptureMode } from '@/domain/capture';
import { BUILT_IN_PRESETS } from '@/domain/presets';
import {
  SUPPORTED_FILENAME_TOKENS,
  type CaptureRecipe,
  type ExportImageFormat,
  type FilenameTokenValues,
} from '@/domain/recipes';
import {
  AlertCircle,
  Copy,
  Download,
  Edit3,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
  Workflow,
  X,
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
  Slider,
  Switch,
  Textarea,
  type SelectOption,
} from '@/ui/primitives';
import {
  RECIPE_PIPELINE_STAGES,
  type RecipeRunOutcome,
  type RecipeRunProgress,
} from './RecipeRunner';
import {
  MAX_RECIPE_SELECTORS,
  createDefaultRecipe,
  duplicateRecipe,
  parseCaptureRecipeJson,
  previewRecipeFilename,
  sanitizeSelectorList,
  serializeCaptureRecipe,
  validateCaptureRecipe,
} from './RecipeValidator';

export interface RecipesNamedOption {
  id: string;
  label: string;
}

export interface RecipesPanelProps {
  recipes: readonly CaptureRecipe[];
  onSaveRecipe: (recipe: CaptureRecipe) => Promise<void> | void;
  onDeleteRecipe: (recipeId: string) => Promise<void> | void;
  onRunRecipe: (recipe: CaptureRecipe) => Promise<void> | void;
  onCancelRun?: () => void;
  isRunning?: boolean;
  runningRecipeId?: string | null;
  runProgress?: RecipeRunProgress | null;
  runError?: string | null;
  lastRunResult?: RecipeRunOutcome | null;
  availablePresets?: readonly RecipesNamedOption[];
  availableBrandKits?: readonly RecipesNamedOption[];
  availableTemplates?: readonly RecipesNamedOption[];
  previewContext?: FilenameTokenValues;
  compact?: boolean;
  className?: string;
}

const CAPTURE_MODE_OPTIONS: readonly SelectOption<CaptureMode>[] = [
  { value: 'viewport', label: 'Visible viewport' },
  { value: 'full-page', label: 'Full page' },
  { value: 'region', label: 'Area region' },
  { value: 'element', label: 'Element' },
  { value: 'container', label: 'Scrollable container' },
  { value: 'custom-viewport', label: 'Custom viewport' },
  { value: 'multi-region', label: 'Multi-region' },
  { value: 'responsive', label: 'Responsive set' },
];

const EXPORT_FORMAT_OPTIONS: readonly SelectOption<ExportImageFormat>[] = [
  { value: 'png', label: 'PNG (lossless)' },
  { value: 'jpeg', label: 'JPEG' },
  { value: 'webp', label: 'WebP' },
];

const SCALE_FACTOR_OPTIONS: readonly SelectOption[] = [
  { value: '1', label: '1x' },
  { value: '2', label: '2x' },
  { value: '3', label: '3x' },
  { value: '4', label: '4x' },
];

const DEFAULT_TEMPLATES: readonly RecipesNamedOption[] = [
  { id: 'side-by-side', label: 'Side by side' },
  { id: 'overlapping', label: 'Overlapping stack' },
  { id: 'desktop-mobile', label: 'Desktop + Mobile' },
  { id: 'desktop-tablet-mobile', label: 'Desktop + Tablet + Mobile' },
  { id: 'stacked', label: 'Vertical stack' },
  { id: 'freeform', label: 'Freeform canvas' },
];

function downloadJsonFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface RecipeEditorState {
  draft: CaptureRecipe;
  selectorsText: string;
  errors: string[];
  isNew: boolean;
}

export function RecipesPanel({
  recipes,
  onSaveRecipe,
  onDeleteRecipe,
  onRunRecipe,
  onCancelRun,
  isRunning = false,
  runningRecipeId = null,
  runProgress = null,
  runError = null,
  lastRunResult = null,
  availablePresets,
  availableBrandKits,
  availableTemplates,
  previewContext,
  compact = false,
  className,
}: RecipesPanelProps) {
  const [query, setQuery] = useState('');
  const [editor, setEditor] = useState<RecipeEditorState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CaptureRecipe | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'error' | 'success'; message: string } | null>(
    null,
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  const presetOptions = useMemo<SelectOption[]>(() => {
    const items =
      availablePresets ??
      BUILT_IN_PRESETS.map((preset) => ({
        id: preset.id,
        label: `${preset.name} (${preset.width}x${preset.height})`,
      }));
    return [
      { value: '', label: 'None (active tab / default)' },
      ...items.map((p) => ({ value: p.id, label: p.label })),
    ];
  }, [availablePresets]);

  const brandKitOptions = useMemo<SelectOption[]>(() => {
    const items =
      availableBrandKits ??
      STARTER_BRAND_KITS.map((kit) => ({
        id: kit.id,
        label: kit.name,
      }));
    return [{ value: '', label: 'None' }, ...items.map((k) => ({ value: k.id, label: k.label }))];
  }, [availableBrandKits]);

  const templateOptions = useMemo<SelectOption[]>(() => {
    const items = availableTemplates ?? DEFAULT_TEMPLATES;
    return [{ value: '', label: 'None' }, ...items.map((t) => ({ value: t.id, label: t.label }))];
  }, [availableTemplates]);

  const filteredRecipes = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return recipes;
    return recipes.filter(
      (recipe) =>
        recipe.name.toLowerCase().includes(trimmed) ||
        (recipe.description ?? '').toLowerCase().includes(trimmed) ||
        recipe.capture.mode.toLowerCase().includes(trimmed),
    );
  }, [recipes, query]);

  const liveFilenamePreview = useMemo(
    () => (editor ? previewRecipeFilename(editor.draft, previewContext) : ''),
    [editor, previewContext],
  );

  const openCreate = (): void => {
    setFeedback(null);
    setEditor({
      draft: createDefaultRecipe({ name: 'Product Capture Recipe' }),
      selectorsText: '',
      errors: [],
      isNew: true,
    });
  };

  const openEdit = (recipe: CaptureRecipe): void => {
    setFeedback(null);
    setEditor({
      draft: {
        ...recipe,
        capture: { ...recipe.capture },
        pageAdjustments: {
          ...recipe.pageAdjustments,
          hiddenSelectors: [...recipe.pageAdjustments.hiddenSelectors],
        },
        composition: { ...recipe.composition },
        export: { ...recipe.export },
      },
      selectorsText: recipe.pageAdjustments.hiddenSelectors.join('\n'),
      errors: [],
      isNew: false,
    });
  };

  const handleDuplicate = async (recipe: CaptureRecipe): Promise<void> => {
    const copy = duplicateRecipe(recipe);
    try {
      await onSaveRecipe(copy);
      setFeedback({ tone: 'success', message: `Duplicated "${recipe.name}".` });
    } catch (err) {
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Failed to duplicate recipe.',
      });
    }
  };

  const handleExportJson = (recipe: CaptureRecipe): void => {
    try {
      const json = serializeCaptureRecipe(recipe);
      const safeName = `${recipe.id}.recipe.json`;
      downloadJsonFile(safeName, json);
      setFeedback({ tone: 'success', message: `Exported "${recipe.name}".` });
    } catch (err) {
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Failed to export recipe JSON.',
      });
    }
  };

  const handleImportChange = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const result = parseCaptureRecipeJson(text);
      if (!result.ok) {
        setFeedback({ tone: 'error', message: `Import rejected: ${result.errors.join(' ')}` });
        return;
      }
      await onSaveRecipe({ ...result.recipe, updatedAt: Date.now() });
      setFeedback({ tone: 'success', message: `Imported "${result.recipe.name}".` });
    } catch (err) {
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Failed to import recipe file.',
      });
    }
  };

  const handleSaveEditor = async (): Promise<void> => {
    if (!editor) return;
    const rawLines = editor.selectorsText.split(/\r?\n/);
    const selectorCheck = sanitizeSelectorList(rawLines);
    const candidate: CaptureRecipe = {
      ...editor.draft,
      pageAdjustments: {
        ...editor.draft.pageAdjustments,
        hiddenSelectors: selectorCheck.selectors,
      },
      updatedAt: Date.now(),
    };
    const validation = validateCaptureRecipe(candidate);
    const allErrors = [...selectorCheck.errors, ...(validation.ok ? [] : validation.errors)];
    if (allErrors.length > 0 || !validation.ok) {
      setEditor({ ...editor, errors: allErrors });
      return;
    }
    try {
      await onSaveRecipe(validation.recipe);
      setEditor(null);
      setFeedback({
        tone: 'success',
        message: editor.isNew
          ? `Created "${validation.recipe.name}".`
          : `Saved "${validation.recipe.name}".`,
      });
    } catch (err) {
      setEditor({
        ...editor,
        errors: [err instanceof Error ? err.message : 'Failed to save recipe.'],
      });
    }
  };

  const handleConfirmDelete = async (): Promise<void> => {
    if (!deleteTarget) return;
    try {
      await onDeleteRecipe(deleteTarget.id);
      setFeedback({ tone: 'success', message: `Deleted "${deleteTarget.name}".` });
    } catch (err) {
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Failed to delete recipe.',
      });
    } finally {
      setDeleteTarget(null);
    }
  };

  const insertToken = (token: string): void => {
    if (!editor) return;
    setEditor({
      ...editor,
      draft: {
        ...editor.draft,
        export: {
          ...editor.draft.export,
          filenamePattern: `${editor.draft.export.filenamePattern}{${token}}`,
        },
      },
    });
  };

  return (
    <section
      aria-label="Capture Recipes"
      className={`flex h-full flex-col ${compact ? 'gap-2.5' : 'gap-3'} text-[var(--text-primary)] ${className ?? ''}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {!compact && (
            <>
              <Workflow className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
              <h2 className="text-sm font-semibold">Capture Recipes</h2>
            </>
          )}
          <Badge variant="neutral">
            {recipes.length} {compact ? (recipes.length === 1 ? 'recipe' : 'recipes') : ''}
          </Badge>
        </div>
        <div className="flex items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={(event) => void handleImportChange(event)}
            className="sr-only"
            aria-label="Import recipe JSON file"
          />
          <Button
            size="sm"
            variant="secondary"
            leftIcon={<Upload className="h-3.5 w-3.5" />}
            onClick={() => fileInputRef.current?.click()}
          >
            Import
          </Button>
          <Button
            size="sm"
            variant="primary"
            leftIcon={<Plus className="h-3.5 w-3.5" />}
            onClick={openCreate}
          >
            New Recipe
          </Button>
        </div>
      </div>

      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
        Declarative, user-initiated workflows only. No arbitrary scripts are executed, and page
        changes are restored automatically after every run.
      </p>

      {(isRunning || runProgress) && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-[var(--radius-md)] border border-[var(--accent-border)] bg-[var(--accent-subtle)] p-3"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="truncate text-xs font-medium text-[var(--text-primary)]">
              {runProgress?.message ?? 'Running recipe…'}
            </span>
            {isRunning && onCancelRun && (
              <Button size="sm" variant="danger" onClick={onCancelRun}>
                Cancel
              </Button>
            )}
          </div>
          <ProgressBar
            label="Recipe progress"
            value={runProgress?.percent ?? 0}
            max={100}
            showPercent
          />
          <div className="mt-2 flex flex-wrap gap-1">
            {RECIPE_PIPELINE_STAGES.map((stage, idx) => {
              const activeIdx = runProgress?.stageIndex ?? -1;
              const variant =
                idx < activeIdx
                  ? 'success'
                  : idx === activeIdx
                    ? runProgress?.status === 'failed'
                      ? 'error'
                      : 'accent'
                    : 'neutral';
              return (
                <Badge key={stage.id} variant={variant}>
                  {stage.label}
                </Badge>
              );
            })}
          </div>
        </div>
      )}

      {runError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--status-error)]/40 bg-[var(--status-error-subtle)] px-3 py-2 text-xs text-[var(--status-error)]"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{runError}</span>
        </div>
      )}

      {lastRunResult && !isRunning && (
        <div className="rounded-[var(--radius-md)] border border-[var(--status-success)]/30 bg-[var(--status-success-subtle)] px-3 py-2 text-xs text-[var(--text-primary)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">Last run exported {lastRunResult.filename}</span>
            <Badge variant="success">{lastRunResult.durationMs} ms</Badge>
          </div>
          {lastRunResult.cleanupErrors.length > 0 && (
            <p className="mt-1 text-[var(--status-warning)]">
              Cleanup warnings: {lastRunResult.cleanupErrors.join(' ')}
            </p>
          )}
        </div>
      )}

      {feedback && (
        <div
          role={feedback.tone === 'error' ? 'alert' : 'status'}
          className={`flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border px-3 py-1.5 text-xs ${
            feedback.tone === 'error'
              ? 'border-[var(--status-error)]/40 bg-[var(--status-error-subtle)] text-[var(--status-error)]'
              : 'border-[var(--status-success)]/30 bg-[var(--status-success-subtle)] text-[var(--status-success)]'
          }`}
        >
          <span className="truncate">{feedback.message}</span>
          <IconButton
            label="Dismiss notification"
            size="sm"
            icon={<X className="h-3.5 w-3.5" />}
            onClick={() => setFeedback(null)}
          />
        </div>
      )}

      <Input
        aria-label="Search recipes"
        placeholder="Search recipes by name or mode…"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        leftSlot={<Search className="h-3.5 w-3.5" />}
      />

      {filteredRecipes.length === 0 ? (
        <EmptyState
          icon={<Workflow className="h-5 w-5" />}
          title={recipes.length === 0 ? 'No capture recipes yet' : 'No matching recipes'}
          description={
            recipes.length === 0
              ? 'Save repeatable capture workflows with clean selectors, viewport presets, Brand Kits, and filename patterns.'
              : 'Try a different search term or create a new recipe.'
          }
          action={
            <Button
              size="sm"
              variant="primary"
              leftIcon={<Plus className="h-3.5 w-3.5" />}
              onClick={openCreate}
            >
              Create recipe
            </Button>
          }
        />
      ) : (
        <ul
          className="flex flex-1 flex-col gap-2 overflow-y-auto pr-0.5"
          aria-label="Saved recipes"
        >
          {filteredRecipes.map((recipe) => {
            const filenamePreview = previewRecipeFilename(recipe, previewContext);
            const active = isRunning && runningRecipeId === recipe.id;
            return (
              <li
                key={recipe.id}
                className="rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-panel)] p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                        {recipe.name}
                      </span>
                      <Badge variant="accent">{recipe.capture.mode}</Badge>
                      <Badge variant="neutral">{recipe.export.format.toUpperCase()}</Badge>
                    </div>
                    {recipe.description && (
                      <p className="mt-1 line-clamp-2 text-xs text-[var(--text-secondary)]">
                        {recipe.description}
                      </p>
                    )}
                    <p className="mt-1.5 truncate font-mono text-[11px] text-[var(--text-muted)]">
                      {filenamePreview}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="primary"
                    loading={active}
                    disabled={isRunning && !active}
                    leftIcon={<Play className="h-3.5 w-3.5" />}
                    onClick={() => void onRunRecipe(recipe)}
                  >
                    Run
                  </Button>
                </div>

                <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <span>{recipe.capture.scaleFactor}x</span>
                    {recipe.pageAdjustments.hiddenSelectors.length > 0 && (
                      <span>{recipe.pageAdjustments.hiddenSelectors.length} selectors</span>
                    )}
                    {recipe.pageAdjustments.freezeAnimations && <span>Freeze motion</span>}
                  </div>
                  <div className="flex items-center gap-0.5">
                    <IconButton
                      size="sm"
                      label={`Edit ${recipe.name}`}
                      icon={<Edit3 className="h-3.5 w-3.5" />}
                      onClick={() => openEdit(recipe)}
                    />
                    <IconButton
                      size="sm"
                      label={`Duplicate ${recipe.name}`}
                      icon={<Copy className="h-3.5 w-3.5" />}
                      onClick={() => void handleDuplicate(recipe)}
                    />
                    <IconButton
                      size="sm"
                      label={`Export ${recipe.name} JSON`}
                      icon={<Download className="h-3.5 w-3.5" />}
                      onClick={() => handleExportJson(recipe)}
                    />
                    <IconButton
                      size="sm"
                      variant="danger"
                      label={`Delete ${recipe.name}`}
                      icon={<Trash2 className="h-3.5 w-3.5" />}
                      onClick={() => setDeleteTarget(recipe)}
                    />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Dialog
        open={editor !== null}
        onClose={() => setEditor(null)}
        title={editor?.isNew ? 'New Capture Recipe' : 'Edit Capture Recipe'}
        description="Configure declarative capture, cleanup, composition, and export settings."
        size="lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditor(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void handleSaveEditor()}>
              Save Recipe
            </Button>
          </>
        }
      >
        {editor && (
          <div className="flex flex-col gap-4">
            {editor.errors.length > 0 && (
              <div
                role="alert"
                className="rounded-[var(--radius-sm)] border border-[var(--status-error)]/40 bg-[var(--status-error-subtle)] p-3 text-xs text-[var(--status-error)]"
              >
                <ul className="list-disc space-y-1 pl-4">
                  {editor.errors.map((err, idx) => (
                    <li key={`${err}-${idx}`}>{err}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                label="Recipe name"
                value={editor.draft.name}
                maxLength={100}
                onChange={(event) =>
                  setEditor({
                    ...editor,
                    draft: { ...editor.draft, name: event.target.value },
                  })
                }
              />
              <Input
                label="Description"
                value={editor.draft.description ?? ''}
                maxLength={300}
                placeholder="Optional note"
                onChange={(event) =>
                  setEditor({
                    ...editor,
                    draft: {
                      ...editor.draft,
                      description: event.target.value || undefined,
                    },
                  })
                }
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Select
                label="Capture mode"
                options={CAPTURE_MODE_OPTIONS}
                value={editor.draft.capture.mode}
                onChange={(event) =>
                  setEditor({
                    ...editor,
                    draft: {
                      ...editor.draft,
                      capture: {
                        ...editor.draft.capture,
                        mode: event.target.value as CaptureMode,
                      },
                    },
                  })
                }
              />
              <Select
                label="Viewport preset"
                options={presetOptions}
                value={editor.draft.capture.viewportPresetId ?? ''}
                onChange={(event) =>
                  setEditor({
                    ...editor,
                    draft: {
                      ...editor.draft,
                      capture: {
                        ...editor.draft.capture,
                        viewportPresetId: event.target.value || undefined,
                      },
                    },
                  })
                }
              />
              <Input
                label="Delay (ms)"
                type="number"
                min={0}
                max={60000}
                step={250}
                tabularNums
                value={String(editor.draft.capture.delayMs)}
                onChange={(event) =>
                  setEditor({
                    ...editor,
                    draft: {
                      ...editor.draft,
                      capture: {
                        ...editor.draft.capture,
                        delayMs: Math.max(0, Math.min(60000, Number(event.target.value) || 0)),
                      },
                    },
                  })
                }
              />
              <Select
                label="Scale factor"
                options={SCALE_FACTOR_OPTIONS}
                value={String(editor.draft.capture.scaleFactor)}
                onChange={(event) =>
                  setEditor({
                    ...editor,
                    draft: {
                      ...editor.draft,
                      capture: {
                        ...editor.draft.capture,
                        scaleFactor: Number(event.target.value) || 2,
                      },
                    },
                  })
                }
              />
            </div>

            <div className="space-y-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-app)]/50 p-3">
              <Textarea
                label={`Temporary hidden CSS selectors (one per line, max ${MAX_RECIPE_SELECTORS})`}
                placeholder={'.cookie-banner\n#chat-widget'}
                rows={3}
                value={editor.selectorsText}
                onChange={(event) => setEditor({ ...editor, selectorsText: event.target.value })}
              />
              <Switch
                label="Freeze CSS animations during capture"
                description="Restored automatically after capture completes or cancels."
                checked={editor.draft.pageAdjustments.freezeAnimations}
                onCheckedChange={(checked) =>
                  setEditor({
                    ...editor,
                    draft: {
                      ...editor.draft,
                      pageAdjustments: {
                        ...editor.draft.pageAdjustments,
                        freezeAnimations: checked,
                      },
                    },
                  })
                }
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Select
                label="Composition template"
                options={templateOptions}
                value={editor.draft.composition.templateId ?? ''}
                onChange={(event) =>
                  setEditor({
                    ...editor,
                    draft: {
                      ...editor.draft,
                      composition: {
                        ...editor.draft.composition,
                        templateId: event.target.value || undefined,
                      },
                    },
                  })
                }
              />
              <Select
                label="Brand Kit"
                options={brandKitOptions}
                value={editor.draft.composition.brandKitId ?? ''}
                onChange={(event) =>
                  setEditor({
                    ...editor,
                    draft: {
                      ...editor.draft,
                      composition: {
                        ...editor.draft.composition,
                        brandKitId: event.target.value || undefined,
                      },
                    },
                  })
                }
              />
              <Select
                label="Canvas preset"
                options={presetOptions}
                value={editor.draft.composition.canvasPresetId ?? ''}
                onChange={(event) =>
                  setEditor({
                    ...editor,
                    draft: {
                      ...editor.draft,
                      composition: {
                        ...editor.draft.composition,
                        canvasPresetId: event.target.value || undefined,
                      },
                    },
                  })
                }
              />
            </div>

            <div className="space-y-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-app)]/50 p-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Select
                  label="Export format"
                  options={EXPORT_FORMAT_OPTIONS}
                  value={editor.draft.export.format}
                  onChange={(event) => {
                    const format = event.target.value as ExportImageFormat;
                    setEditor({
                      ...editor,
                      draft: {
                        ...editor.draft,
                        export: {
                          ...editor.draft.export,
                          format,
                          quality:
                            format === 'png' ? undefined : (editor.draft.export.quality ?? 0.92),
                        },
                      },
                    });
                  }}
                />
                {editor.draft.export.format !== 'png' && (
                  <Slider
                    label="Quality"
                    min={0.1}
                    max={1}
                    step={0.02}
                    value={editor.draft.export.quality ?? 0.92}
                    formatValue={(val) => `${Math.round(val * 100)}%`}
                    onValueChange={(quality) =>
                      setEditor({
                        ...editor,
                        draft: {
                          ...editor.draft,
                          export: { ...editor.draft.export, quality },
                        },
                      })
                    }
                  />
                )}
              </div>

              <Input
                label="Filename pattern"
                value={editor.draft.export.filenamePattern}
                maxLength={160}
                helperText={`Preview: ${liveFilenamePreview}`}
                onChange={(event) =>
                  setEditor({
                    ...editor,
                    draft: {
                      ...editor.draft,
                      export: {
                        ...editor.draft.export,
                        filenamePattern: event.target.value,
                      },
                    },
                  })
                }
              />
              <div className="flex flex-wrap gap-1">
                {SUPPORTED_FILENAME_TOKENS.map((token) => (
                  <button
                    key={token}
                    type="button"
                    onClick={() => insertToken(token)}
                    className="cursor-pointer rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-elevated)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--text-primary)]"
                  >
                    {`{${token}}`}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </Dialog>

      <Dialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Delete recipe?"
        description={
          deleteTarget
            ? `Remove "${deleteTarget.name}" permanently. Existing captures in your Library are not affected.`
            : undefined
        }
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void handleConfirmDelete()}>
              Delete
            </Button>
          </>
        }
      >
        <p className="text-xs text-[var(--text-secondary)]">This action cannot be undone.</p>
      </Dialog>
    </section>
  );
}
