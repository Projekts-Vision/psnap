import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addLayer,
  collectAssetIds,
  createStudioDocument,
  getLayerById,
  transformLayerWithChildren,
  updateLayer,
  type ImageLayer,
  type LayerTransform,
  type RedactionLayer,
  type StudioCanvas,
  type StudioDocument,
  type StudioLayer,
} from '@/domain/documents';
import type { BrandKit } from '@/domain/brand-kits';
import { BUILT_IN_PRESETS, type ViewportPreset } from '@/domain/presets';
import type { CaptureRequest } from '@/domain/capture';
import { sendMessage } from '@/messaging/transport';
import type { MessagePayloadMap, MessageResponseMap } from '@/messaging/contracts';
import {
  applyBrandKitToDocument,
  resolveBrandAssetUrl,
  type UploadedBrandLogo,
} from '@/features/brand-kits';
import { composeShowcaseDocument, type ShowcaseLaunchConfig } from '@/features/responsive-showcase';
import {
  createEmptyStepSession,
  exportStepGuide,
  StepSessionController,
  type StepAssetInput,
  type StepBuilderExportRequest,
  type StepExportProgress,
} from '@/features/step-builder';
import {
  mapFindingsToCandidates,
  runPermanentSanitization,
  type CustomPrivacyPattern,
  type ImageLayerGeometry,
  type PrivacyCandidate,
  type SanitizationVerificationReport,
  type SharedAssetChecker,
  type SharedAssetReference,
} from '@/features/privacy-shield';
import { snapshotToStyleMetrics, type ElementStyleMetrics } from '@/features/developer-lens';
import type { BeforeAfterExportPayload, ComparisonMediaInput } from '@/features/comparisons';
import type { CommandAction } from '@/application/commands/registry';
import {
  InteractiveCanvasController,
  hitTestDocument,
  hitTestMarquee,
  renderDocument,
  computeSnap,
} from '@/editor/renderer';
import { HistoryManager, createSanitizationNotice, type HistorySnapshot } from '@/editor/history';
import {
  executeAlign,
  executeDelete,
  executeDistribute,
  executeDuplicate,
  executeGroup,
  executeNudge,
  executeRenameLayer,
  executeReorderLayer,
  executeToggleLock,
  executeToggleVisible,
  executeTransform,
  executeUngroup,
  executeUpdateCanvas,
  executeUpdateLayer,
} from '@/editor/commands';
import {
  applyResizeDelta,
  computeRotationDegrees,
  createImageLayer,
  createLayerForTool,
  getToolDefinition,
  type StudioToolId,
} from '@/editor/tools';
import { exportDocumentTiled } from '@/export/renderers';
import { writePngToClipboard } from '@/export/encoders/ImageEncoders';
import { encodePdfBlob } from '@/export/encoders/PdfEncoder';
import { exportProjectArchive } from '@/storage/maintenance/PSnapArchive';
import { inspectSharedAsset } from '@/storage/maintenance/SharedAssetGuard';
import { ProjectRepository } from '@/storage/repositories/ProjectRepository';
import { AssetRepository } from '@/storage/repositories/AssetRepository';
import { CaptureRepository } from '@/storage/repositories/CaptureRepository';
import { ThumbnailRepository } from '@/storage/repositories/ThumbnailRepository';
import { BrandKitRepository } from '@/storage/repositories/BrandKitRepository';
import { PresetRepository } from '@/storage/repositories/PresetRepository';
import {
  DEFAULT_PREFERENCES,
  PreferencesStore,
  type Preferences,
} from '@/storage/repositories/PreferencesStore';
import { createId } from '@/shared/utilities';
import { CommandCenter } from '@/ui/components';
import { Camera, FolderOpen, PSnapMark, Upload } from '@/ui/icons';
import { Button } from '@/ui/primitives';
import { ResizableSplitPane } from '@/ui/layouts';
import { ToastProvider, useKeyboardShortcuts, useTheme, useToast } from '@/ui/hooks';
import { StudioTopBar } from './StudioTopBar';
import { StudioToolRail } from './StudioToolRail';
import { StudioLeftPanel } from './StudioLeftPanel';
import { StudioInspector } from './StudioInspector';
import { StudioStatusBar } from './StudioStatusBar';
import { StudioDrawers } from './StudioDrawers';
import { ExportDialog, type ExportRequestPayload } from './ExportDialog';
import {
  addFrameWrappingSelection,
  buildDocumentForCaptures,
  TOOL_SHORTCUT_MAP,
} from './studioCanvasActions';
import {
  createChromeStepStorage,
  downloadBlob,
  encodeRgbaToPngBlob,
  extractRgbaFromSource,
  findCapturableWebTab,
  loadImageElement,
  persistAssetWithThumbnail,
} from './studioStorageHelpers';
import type {
  AutosaveState,
  CaptureContextMeta,
  ExportFormatOption,
  LeftPanelTab,
  StudioAssetItem,
  StudioDrawerId,
  TextureOption,
} from './studioTypes';

const INITIAL_DOC = (): StudioDocument =>
  createStudioDocument({
    name: 'Untitled Composition',
    width: 1440,
    height: 900,
    background: {
      type: 'linear-gradient',
      angleDeg: 135,
      stops: [
        { offset: 0, color: '#0c0c11' },
        { offset: 1, color: '#211938' },
      ],
    },
  });

interface ActiveDrag {
  kind: 'move' | 'resize' | 'rotate' | 'marquee' | 'create';
  layerId?: string;
  handle?: string;
  startWorld: { x: number; y: number };
  initialTransform?: LayerTransform;
  initialTransforms?: Map<string, LayerTransform>;
  points?: Array<{ x: number; y: number }>;
  beforeDoc: StudioDocument;
}

function getEnabledPrivacyCategories(
  detectors: Preferences['privacyDetectors'],
): Array<'email' | 'phone' | 'card' | 'ipv4' | 'ipv6' | 'form-field' | 'custom'> {
  const out: Array<'email' | 'phone' | 'card' | 'ipv4' | 'ipv6' | 'form-field' | 'custom'> = [
    'custom',
  ];
  if (detectors.email) out.push('email');
  if (detectors.phone) out.push('phone');
  if (detectors.card) out.push('card');
  if (detectors.ip) out.push('ipv4', 'ipv6');
  if (detectors.formField) out.push('form-field');
  return out;
}

function StudioShell(): React.ReactElement {
  const { resolvedTheme } = useTheme();
  const toast = useToast();

  const historyRef = useRef<HistoryManager>(new HistoryManager({ maxDepth: 100 }));
  const stepStorageRef = useRef(createChromeStepStorage());
  const stepCtrlRef = useRef<StepSessionController>(
    new StepSessionController(
      createEmptyStepSession({ title: 'Untitled Guide' }),
      stepStorageRef.current,
    ),
  );
  const canvasElRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<InteractiveCanvasController | null>(null);
  const dragRef = useRef<ActiveDrag | null>(null);
  const assetRegistryRef = useRef<Record<string, CanvasImageSource>>({});
  const textureRegistryRef = useRef<Record<string, CanvasImageSource>>({});
  const managedUrlsRef = useRef<Set<string>>(new Set());
  const loadedProjectIdRef = useRef<string | null>(null);
  const saveInFlightRef = useRef<Promise<void> | null>(null);
  const pendingSaveDocRef = useRef<StudioDocument | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const stepExportAbortRef = useRef<AbortController | null>(null);
  const autosaveTimerRef = useRef<number | null>(null);

  const [doc, setDoc] = useState<StudioDocument>(INITIAL_DOC);
  const docRef = useRef<StudioDocument>(doc);
  docRef.current = doc;

  const [prefs, setPrefs] = useState<Preferences>({ ...DEFAULT_PREFERENCES });
  const [historySnap, setHistorySnap] = useState<HistorySnapshot>(() =>
    historyRef.current.getSnapshot(),
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeTool, setActiveTool] = useState<StudioToolId>('select');
  const [leftTab, setLeftTab] = useState<LeftPanelTab>('layers');
  const [leftSize, setLeftSize] = useState(256);
  const [rightSize, setRightSize] = useState(272);
  const [distractionFree, setDistractionFree] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [activeDrawer, setActiveDrawer] = useState<StudioDrawerId>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [recentCommandIds, setRecentCommandIds] = useState<string[]>([]);
  const [autosaveState, setAutosaveState] = useState<AutosaveState>('saved');
  const [assets, setAssets] = useState<StudioAssetItem[]>([]);
  const [textures, setTextures] = useState<TextureOption[]>([]);
  const [presets, setPresets] = useState<readonly ViewportPreset[]>(BUILT_IN_PRESETS);
  const [brandKits, setBrandKits] = useState<BrandKit[]>([]);
  const [activeBrandKitId, setActiveBrandKitId] = useState<string | null>(null);
  const [captureMeta, setCaptureMeta] = useState<CaptureContextMeta>({
    devicePixelRatio: 1,
    scrollX: 0,
    scrollY: 0,
  });

  // Privacy Shield & Dev Lens state
  const [privacyCandidates, setPrivacyCandidates] = useState<PrivacyCandidate[]>([]);
  const [customPatterns, setCustomPatterns] = useState<CustomPrivacyPattern[]>([]);
  const [isScanningPrivacy, setIsScanningPrivacy] = useState(false);
  const [devLensMetrics, setDevLensMetrics] = useState<ElementStyleMetrics | null>(null);
  const [isInspectingDevLens, setIsInspectingDevLens] = useState(false);

  // Before & After comparison selection state
  const [compareBeforeId, setCompareBeforeId] = useState<string | null>(null);
  const [compareAfterId, setCompareAfterId] = useState<string | null>(null);

  // Showcase state
  const [showcaseStatus, setShowcaseStatus] = useState<
    'idle' | 'capturing' | 'composing' | 'error'
  >('idle');
  const [showcaseProgress, setShowcaseProgress] = useState(0);
  const [showcaseError, setShowcaseError] = useState<string | null>(null);

  // Step Builder state
  const [stepSession, setStepSession] = useState(() => stepCtrlRef.current.getSession());
  const [stepThumbnails, setStepThumbnails] = useState<Record<string, string>>({});
  const [isCapturingStep, setIsCapturingStep] = useState(false);
  const [isExportingStep, setIsExportingStep] = useState(false);
  const [stepExportProgress, setStepExportProgress] = useState<StepExportProgress | null>(null);
  const [stepExportError, setStepExportError] = useState<string | null>(null);
  const [stepExportSuccess, setStepExportSuccess] = useState<string | null>(null);

  // Export dialog state
  const [exportOpen, setExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<ExportFormatOption>('png');
  const [exporting, setExporting] = useState(false);
  const [copyingPng, setCopyingPng] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportError, setExportError] = useState<string | null>(null);
  const emptyUploadRef = useRef<HTMLInputElement | null>(null);

  const trackUrl = useCallback((url: string): string => {
    managedUrlsRef.current.add(url);
    return url;
  }, []);

  const releaseUrl = useCallback((url: string): void => {
    if (managedUrlsRef.current.delete(url)) {
      URL.revokeObjectURL(url);
    }
  }, []);

  // Revoke ALL managed ObjectURLs strictly on unmount (never on assets array changes!).
  useEffect(() => {
    const urls = managedUrlsRef.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
      if (autosaveTimerRef.current !== null) window.clearTimeout(autosaveTimerRef.current);
      exportAbortRef.current?.abort();
      stepExportAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const unsubHist = historyRef.current.subscribe(setHistorySnap);
    const unsubSteps = stepCtrlRef.current.subscribe((next) => {
      setStepSession(next);
      void stepCtrlRef.current.persist();
    });
    return () => {
      unsubHist();
      unsubSteps();
    };
  }, []);

  // Serialized debounced autosave preserving Library metadata & deriving real assetIds.
  const flushSave = useCallback(
    async (target: StudioDocument): Promise<void> => {
      pendingSaveDocRef.current = target;
      if (saveInFlightRef.current) return;

      const run = async (): Promise<void> => {
        while (pendingSaveDocRef.current) {
          const nextDoc = pendingSaveDocRef.current;
          pendingSaveDocRef.current = null;
          setAutosaveState('saving');
          try {
            const projectId = loadedProjectIdRef.current ?? nextDoc.id;
            loadedProjectIdRef.current = projectId;
            const repo = new ProjectRepository();
            await repo.saveProject(
              {
                id: projectId,
                name: nextDoc.name,
                documentId: nextDoc.id,
                assetIds: collectAssetIds(nextDoc),
                tags: [],
                favorite: false,
                brandKitId: activeBrandKitId ?? undefined,
                createdAt: nextDoc.createdAt,
                updatedAt: nextDoc.updatedAt,
                revision: nextDoc.revision,
              },
              nextDoc,
              { preserveExistingMetadata: true },
            );
            setAutosaveState('saved');
            const params = new URLSearchParams(window.location.search);
            if (params.get('projectId') !== projectId) {
              const nextParams = new URLSearchParams();
              nextParams.set('projectId', projectId);
              const activePanel = params.get('panel');
              if (activePanel) nextParams.set('panel', activePanel);
              window.history.replaceState(
                null,
                '',
                `${window.location.pathname}?${nextParams.toString()}`,
              );
            }
          } catch {
            setAutosaveState('error');
          }
        }
      };

      const promise = run();
      saveInFlightRef.current = promise;
      try {
        await promise;
      } finally {
        saveInFlightRef.current = null;
      }
    },
    [activeBrandKitId],
  );

  const scheduleAutosave = useCallback(
    (nextDoc: StudioDocument): void => {
      setAutosaveState('unsaved');
      if (autosaveTimerRef.current !== null) window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = window.setTimeout(() => {
        autosaveTimerRef.current = null;
        void flushSave(nextDoc);
      }, 900);
    },
    [flushSave],
  );

  const commitDoc = useCallback(
    (nextDoc: StudioDocument, nextSelected?: string[]): void => {
      const idSet = new Set(nextDoc.layers.map((l) => l.id));
      setDoc(nextDoc);
      if (nextSelected !== undefined) {
        setSelectedIds(nextSelected.filter((id) => idSet.has(id)));
      } else {
        setSelectedIds((prev) => prev.filter((id) => idSet.has(id)));
      }
      scheduleAutosave(nextDoc);
    },
    [scheduleAutosave],
  );

  // Sync canonical PreferencesStore, Presets, Brand Kits & persisted Step session on mount.
  useEffect(() => {
    let active = true;
    const prefStore = new PreferencesStore();
    prefStore
      .get()
      .then((loaded) => {
        if (!active) return;
        setPrefs(loaded);
        setExportFormat(loaded.defaultExportFormat);
        setCustomPatterns(
          loaded.customPrivacyPatterns.map((pattern, idx) => ({
            id: `pref_pat_${idx}`,
            label: `Saved pattern ${idx + 1}`,
            pattern,
            enabled: true,
          })),
        );
      })
      .catch(() => undefined);

    const unsubPrefs = prefStore.subscribe((next) => {
      if (active) setPrefs(next);
    });

    new PresetRepository()
      .listPresets()
      .then((list) => {
        if (active && list.length > 0) setPresets(list);
      })
      .catch(() => undefined);

    const kitRepo = new BrandKitRepository();
    kitRepo
      .seedStarters()
      .then(() => kitRepo.listBrandKits())
      .then((kits) => {
        if (!active) return;
        setBrandKits(kits);
        setActiveBrandKitId((curr) => curr ?? kits[0]?.id ?? null);
      })
      .catch(() => undefined);

    stepStorageRef.current
      .load('default')
      .then(async (saved) => {
        if (!active || !saved) return;
        stepCtrlRef.current = new StepSessionController(saved, stepStorageRef.current);
        stepCtrlRef.current.subscribe((next) => {
          setStepSession(next);
          void stepCtrlRef.current.persist();
        });
        setStepSession(saved);
        const thumbRepo = new ThumbnailRepository();
        const urlMap: Record<string, string> = {};
        for (const step of saved.steps) {
          if (!step.thumbnailId) continue;
          const row = await thumbRepo.getThumbnailWithBlob(step.thumbnailId);
          if (row && active) urlMap[step.id] = trackUrl(URL.createObjectURL(row.blob));
        }
        if (active) setStepThumbnails(urlMap);
      })
      .catch(() => undefined);

    return () => {
      active = false;
      unsubPrefs();
    };
  }, [trackUrl]);

  // Load studio textures manifest from public/textures/textures.json
  useEffect(() => {
    let active = true;
    fetch('/textures/textures.json')
      .then((res) => (res.ok ? res.json() : []))
      .then(async (list: TextureOption[]) => {
        if (!active || !Array.isArray(list)) return;
        setTextures(list);
        for (const tex of list) {
          try {
            const img = await loadImageElement(tex.file);
            if (!active) return;
            textureRegistryRef.current[tex.id] = img;
          } catch {
            // Skip unreachable texture cleanly.
          }
        }
        controllerRef.current?.setAssets(assetRegistryRef.current, textureRegistryRef.current);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  // Hydrate URL query params: ?projectId=, ?captureId=, ?captureIds=, ?showcase=1, ?brandKitId=, ?panel=
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const sourceTabParam = params.get('sourceTabId');
    const sourceTabId = sourceTabParam ? Number(sourceTabParam) : undefined;
    if (sourceTabId !== undefined && Number.isFinite(sourceTabId)) {
      setCaptureMeta((prev) => ({ ...prev, sourceTabId }));
    }
    const panel = params.get('panel');
    if (
      panel === 'privacy' ||
      panel === 'devlens' ||
      panel === 'compare' ||
      panel === 'showcase' ||
      panel === 'steps' ||
      panel === 'brand-kits'
    ) {
      setActiveDrawer(panel);
    }

    const loadAssetIntoRegistry = async (
      assetId: string,
      displayName: string,
    ): Promise<StudioAssetItem | null> => {
      const assetRepo = new AssetRepository();
      const row = await assetRepo.getAssetWithBlob(assetId);
      if (!row) return null;
      const url = trackUrl(URL.createObjectURL(row.blob));
      try {
        const img = await loadImageElement(url);
        assetRegistryRef.current[row.id] = img;
        return {
          id: row.id,
          name: displayName,
          url,
          width: row.width || img.naturalWidth,
          height: row.height || img.naturalHeight,
          mimeType: row.mimeType,
          sanitized: row.sanitized,
        };
      } catch {
        releaseUrl(url);
        return null;
      }
    };

    const hydrate = async (): Promise<void> => {
      const projectId = params.get('projectId');
      const captureIdParam = params.get('captureId');
      const captureIdsParam = params.get('captureIds');
      const brandKitIdParam = params.get('brandKitId');
      const isShowcase = params.get('showcase') === '1';

      if (projectId) {
        const repo = new ProjectRepository();
        const found = await repo.getProjectWithDocument(projectId);
        if (!active || !found?.document) return;
        const loadedDoc = found.document;
        loadedProjectIdRef.current = found.project.id;

        const seen = new Set<string>();
        const loadedAssets: StudioAssetItem[] = [];
        for (const id of collectAssetIds(loadedDoc)) {
          if (seen.has(id)) continue;
          seen.add(id);
          const layer = loadedDoc.layers.find((l) => l.type === 'image' && l.assetId === id);
          const item = await loadAssetIntoRegistry(id, layer?.name ?? 'Asset');
          if (item) loadedAssets.push(item);
        }
        if (!active) return;
        setAssets(loadedAssets);
        setDoc(loadedDoc);
        setActiveBrandKitId(found.project.brandKitId ?? null);
        historyRef.current.clear();
        controllerRef.current?.setAssets(assetRegistryRef.current, textureRegistryRef.current);
        controllerRef.current?.setDocument(loadedDoc);
        controllerRef.current?.zoomToFit();
        return;
      }

      const captureIds = captureIdsParam
        ? captureIdsParam
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : captureIdParam
          ? [captureIdParam]
          : [];

      if (captureIds.length > 0) {
        const capRepo = new CaptureRepository();
        const resolvedCaps: Array<{
          id: string;
          title: string;
          assetId: string;
          width: number;
          height: number;
          sourceUrl?: string;
          devicePixelRatio: number;
        }> = [];
        const loadedAssets: StudioAssetItem[] = [];

        for (const cid of captureIds) {
          const cap = await capRepo.getCapture(cid);
          if (!cap) continue;
          const ids = cap.assetIds.length > 0 ? cap.assetIds : [cap.primaryAssetId];
          for (const aid of ids) {
            const item = await loadAssetIntoRegistry(aid, cap.title || cap.domain);
            if (!item) continue;
            loadedAssets.push(item);
            resolvedCaps.push({
              id: cap.id,
              title: cap.title || cap.domain,
              assetId: item.id,
              width: item.width,
              height: item.height,
              sourceUrl: cap.sourceUrl,
              devicePixelRatio: cap.devicePixelRatio,
            });
          }
        }
        if (!active || resolvedCaps.length === 0) return;

        let nextDoc: StudioDocument;
        let nextSel: string[] = [];
        if (isShowcase && resolvedCaps.length >= 2) {
          const composed = composeShowcaseDocument({
            templateId: resolvedCaps.length >= 3 ? 'desktop-tablet-mobile' : 'desktop-mobile',
            name: `${resolvedCaps[0]?.title ?? 'Showcase'} Responsive`,
            captures: resolvedCaps.map((cap, idx) => ({
              id: `${cap.id}_${idx}`,
              label: cap.title,
              assetId: cap.assetId,
              cssDimensions: {
                width: Math.round(cap.width / Math.max(1, cap.devicePixelRatio)),
                height: Math.round(cap.height / Math.max(1, cap.devicePixelRatio)),
              },
              pixelDimensions: { width: cap.width, height: cap.height },
              devicePixelRatio: cap.devicePixelRatio,
              sourceUrl: cap.sourceUrl,
            })),
          });
          nextDoc = composed;
        } else {
          const built = buildDocumentForCaptures(resolvedCaps, docRef.current);
          nextDoc = built.doc;
          nextSel = built.selectedIds;
        }

        const first = resolvedCaps[0];
        setCaptureMeta({
          sourceUrl: first?.sourceUrl,
          devicePixelRatio: first?.devicePixelRatio ?? 1,
          scrollX: 0,
          scrollY: 0,
        });
        setAssets(loadedAssets);
        setDoc(nextDoc);
        setSelectedIds(nextSel);
        loadedProjectIdRef.current = nextDoc.id;
        historyRef.current.clear();
        controllerRef.current?.setAssets(assetRegistryRef.current, textureRegistryRef.current);
        controllerRef.current?.setDocument(nextDoc);
        controllerRef.current?.zoomToFit();
        void flushSave(nextDoc);
      }

      if (brandKitIdParam) {
        const kit = await new BrandKitRepository().getBrandKit(brandKitIdParam);
        if (kit && active) {
          setActiveBrandKitId(kit.id);
          const next = applyBrandKitToDocument(docRef.current, kit);
          commitDoc(next);
        }
      }
    };

    hydrate().catch(() => {
      if (active) {
        toast.push({
          title: 'Could not load requested item',
          description: 'Starting with a blank Studio canvas.',
          tone: 'warning',
        });
      }
    });

    return () => {
      active = false;
    };
  }, [commitDoc, flushSave, releaseUrl, toast, trackUrl]);

  // Mount InteractiveCanvasController
  useEffect(() => {
    const canvas = canvasElRef.current;
    if (!canvas) return undefined;
    const controller = new InteractiveCanvasController(canvas, {
      document: docRef.current,
      assets: assetRegistryRef.current,
      textures: textureRegistryRef.current,
      showGuides: true,
      onViewportChange: (vp) => setZoom(vp.zoom),
    });
    controllerRef.current = controller;
    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
  }, []);

  // Sync doc, selection & pan mode into InteractiveCanvasController
  useEffect(() => {
    controllerRef.current?.setDocument(doc);
  }, [doc]);

  useEffect(() => {
    controllerRef.current?.setOverlayState({ selectedIds });
  }, [selectedIds]);

  useEffect(() => {
    controllerRef.current?.setPanMode(activeTool === 'hand');
  }, [activeTool]);

  // Keep canvas outer stage surround synced to --surface-app across theme switches
  useEffect(() => {
    const syncStageBackground = (): void => {
      const raw = window
        .getComputedStyle(document.documentElement)
        .getPropertyValue('--surface-app')
        .trim();
      if (raw) controllerRef.current?.setOverlayState({ backgroundColor: raw });
    };
    syncStageBackground();
    const observer = new MutationObserver(syncStageBackground);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => observer.disconnect();
  }, [resolvedTheme]);

  // Persists imported/dropped screenshots to Dexie AssetRepository + ThumbnailRepository.
  const importFiles = useCallback(
    async (files: FileList | File[]): Promise<void> => {
      const list = Array.from(files).filter((file) => file.type.startsWith('image/'));
      if (list.length === 0) return;

      let currentDoc = docRef.current;
      const newAssets: StudioAssetItem[] = [];
      const newLayerIds: string[] = [];
      let failedCount = 0;

      for (const file of list) {
        const url = trackUrl(URL.createObjectURL(file));
        try {
          const img = await loadImageElement(url);
          const persisted = await persistAssetWithThumbnail({
            blob: file,
            width: img.naturalWidth,
            height: img.naturalHeight,
            kind: 'image',
          });
          assetRegistryRef.current[persisted.assetId] = img;
          newAssets.push({
            id: persisted.assetId,
            name: file.name,
            url,
            width: img.naturalWidth,
            height: img.naturalHeight,
            mimeType: file.type || 'image/png',
          });
          const layer = createImageLayer({
            assetId: persisted.assetId,
            name: file.name.replace(/\.[^.]+$/, ''),
            width: img.naturalWidth,
            height: img.naturalHeight,
            canvasWidth: currentDoc.canvas.width,
            canvasHeight: currentDoc.canvas.height,
          });
          currentDoc = addLayer(currentDoc, layer);
          newLayerIds.push(layer.id);
        } catch {
          releaseUrl(url);
          failedCount += 1;
        }
      }

      if (newAssets.length > 0) {
        setAssets((prev) => [...newAssets, ...prev]);
        controllerRef.current?.setAssets(assetRegistryRef.current, textureRegistryRef.current);
        historyRef.current.recordTransition('Import screenshot', docRef.current, currentDoc);
        commitDoc(currentDoc, newLayerIds);
        toast.push({
          title: `Imported ${newAssets.length} image${newAssets.length === 1 ? '' : 's'}`,
          tone: 'success',
        });
      }
      if (failedCount > 0) {
        toast.push({
          title: `Failed to import ${failedCount} image${failedCount === 1 ? '' : 's'}`,
          description: 'Ensure the file is a valid PNG, JPEG, or WebP screenshot.',
          tone: 'error',
        });
      }
    },
    [commitDoc, releaseUrl, toast, trackUrl],
  );

  // Preserve monotonic revision/updatedAt across undo/redo so autosave never regresses.
  const handleUndo = useCallback((): void => {
    const prevDoc = docRef.current;
    const res = historyRef.current.undo(prevDoc);
    if (res) {
      commitDoc({
        ...res.doc,
        revision: prevDoc.revision + 1,
        updatedAt: Date.now(),
      });
      toast.push({ title: `Undid: ${res.entry.label}`, tone: 'info', durationMs: 1800 });
    }
  }, [commitDoc, toast]);

  const handleRedo = useCallback((): void => {
    const prevDoc = docRef.current;
    const res = historyRef.current.redo(prevDoc);
    if (res) {
      commitDoc({
        ...res.doc,
        revision: prevDoc.revision + 1,
        updatedAt: Date.now(),
      });
      toast.push({ title: `Redid: ${res.entry.label}`, tone: 'info', durationMs: 1800 });
    }
  }, [commitDoc, toast]);

  // Canvas pointer interactions (multi-select drag, group child propagation, live preview, cancel).
  const handleCanvasPointerDown = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    const controller = controllerRef.current;
    if (!controller || controller.isSpacePanning() || activeTool === 'hand') return;
    if (event.button !== 0) return;

    const world = controller.screenToWorld(event.clientX, event.clientY);
    event.currentTarget.setPointerCapture(event.pointerId);

    if (activeTool === 'select' || activeTool === 'crop') {
      const hit = hitTestDocument(world, docRef.current, {
        zoom: controller.getViewport().zoom,
        selectedIds,
      });

      if (hit.kind === 'handle') {
        const layer = getLayerById(docRef.current, hit.layerId);
        if (!layer || layer.locked) return;
        historyRef.current.beginTransaction(
          hit.handle === 'rotate' ? 'Rotate layer' : 'Resize layer',
          `${hit.handle}:${hit.layerId}`,
        );
        dragRef.current = {
          kind: hit.handle === 'rotate' ? 'rotate' : 'resize',
          layerId: hit.layerId,
          handle: hit.handle,
          startWorld: world,
          initialTransform: { ...layer.transform },
          beforeDoc: docRef.current,
        };
        return;
      }

      if (hit.kind === 'layer') {
        const targetId = hit.groupId ?? hit.layerId;
        const nextSelection =
          event.shiftKey || event.metaKey || event.ctrlKey
            ? selectedIds.includes(targetId)
              ? selectedIds.filter((id) => id !== targetId)
              : [...selectedIds, targetId]
            : selectedIds.includes(targetId)
              ? selectedIds
              : [targetId];
        setSelectedIds(nextSelection);
        const layer = getLayerById(docRef.current, targetId);
        if (!layer || layer.locked) return;

        const initialTransforms = new Map<string, LayerTransform>();
        for (const id of nextSelection) {
          const item = getLayerById(docRef.current, id);
          if (item && !item.locked) initialTransforms.set(id, { ...item.transform });
        }

        historyRef.current.beginTransaction('Move layer', `move:${targetId}`);
        dragRef.current = {
          kind: 'move',
          layerId: targetId,
          startWorld: world,
          initialTransform: { ...layer.transform },
          initialTransforms,
          beforeDoc: docRef.current,
        };
        return;
      }

      setSelectedIds([]);
      dragRef.current = { kind: 'marquee', startWorld: world, beforeDoc: docRef.current };
      return;
    }

    dragRef.current = {
      kind: 'create',
      startWorld: world,
      points: activeTool === 'freehand' ? [world] : undefined,
      beforeDoc: docRef.current,
    };
  };

  const handleCanvasPointerMove = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    const controller = controllerRef.current;
    const drag = dragRef.current;
    if (!controller || !drag) return;
    const world = controller.screenToWorld(event.clientX, event.clientY);

    if (drag.kind === 'move' && drag.layerId && drag.initialTransform) {
      const dx = world.x - drag.startWorld.x;
      const dy = world.y - drag.startWorld.y;
      const movingBox = {
        x: drag.initialTransform.x + dx,
        y: drag.initialTransform.y + dy,
        width: drag.initialTransform.width,
        height: drag.initialTransform.height,
      };
      const movingSet = new Set(drag.initialTransforms?.keys() ?? [drag.layerId]);
      const siblings = docRef.current.layers
        .filter((l) => !movingSet.has(l.id) && l.visible)
        .map((l) => ({
          x: l.transform.x,
          y: l.transform.y,
          width: l.transform.width * l.transform.scaleX,
          height: l.transform.height * l.transform.scaleY,
        }));
      const snap = computeSnap(movingBox, {
        canvasWidth: docRef.current.canvas.width,
        canvasHeight: docRef.current.canvas.height,
        siblingBounds: siblings,
      });
      controller.setOverlayState({ snapGuides: snap.guides });

      const snappedDx = snap.snappedX - drag.initialTransform.x;
      const snappedDy = snap.snappedY - drag.initialTransform.y;
      let nextDoc = drag.beforeDoc;
      for (const [id, init] of drag.initialTransforms ??
        new Map([[drag.layerId, drag.initialTransform]])) {
        const target = getLayerById(nextDoc, id);
        if (!target || target.locked) continue;
        const nextT = { ...init, x: init.x + snappedDx, y: init.y + snappedDy };
        nextDoc =
          target.type === 'group'
            ? transformLayerWithChildren(nextDoc, id, nextT)
            : updateLayer(nextDoc, id, (l) => ({ ...l, transform: nextT }));
      }
      setDoc(nextDoc);
      return;
    }

    if (drag.kind === 'resize' && drag.layerId && drag.initialTransform && drag.handle) {
      const nextTransform = applyResizeDelta(
        drag.initialTransform,
        drag.handle,
        world.x - drag.startWorld.x,
        world.y - drag.startWorld.y,
        event.shiftKey,
      );
      const target = getLayerById(drag.beforeDoc, drag.layerId);
      const nextDoc =
        target?.type === 'group'
          ? transformLayerWithChildren(drag.beforeDoc, drag.layerId, nextTransform)
          : updateLayer(drag.beforeDoc, drag.layerId, (l) => ({ ...l, transform: nextTransform }));
      setDoc(nextDoc);
      return;
    }

    if (drag.kind === 'rotate' && drag.layerId && drag.initialTransform) {
      const center = {
        x: drag.initialTransform.x + drag.initialTransform.width / 2,
        y: drag.initialTransform.y + drag.initialTransform.height / 2,
      };
      const rotation = computeRotationDegrees(center, world, event.shiftKey);
      const nextDoc = updateLayer(docRef.current, drag.layerId, (l) => ({
        ...l,
        transform: { ...l.transform, rotation },
      }));
      setDoc(nextDoc);
      return;
    }

    if (drag.kind === 'marquee' || drag.kind === 'create') {
      if (drag.points) drag.points.push(world);
      controller.setOverlayState({
        marqueeRect: {
          x: drag.startWorld.x,
          y: drag.startWorld.y,
          width: world.x - drag.startWorld.x,
          height: world.y - drag.startWorld.y,
        },
      });
    }
  };

  const handleCanvasPointerCancel = (): void => {
    const drag = dragRef.current;
    dragRef.current = null;
    controllerRef.current?.setOverlayState({ snapGuides: [], marqueeRect: null });
    if (drag && (drag.kind === 'move' || drag.kind === 'resize' || drag.kind === 'rotate')) {
      historyRef.current.abortTransaction();
      setDoc(drag.beforeDoc);
    }
  };

  const handleCanvasPointerUp = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    const controller = controllerRef.current;
    const drag = dragRef.current;
    dragRef.current = null;
    if (!controller || !drag) return;
    controller.setOverlayState({ snapGuides: [], marqueeRect: null });

    const world = controller.screenToWorld(event.clientX, event.clientY);

    if (drag.kind === 'move' || drag.kind === 'resize' || drag.kind === 'rotate') {
      historyRef.current.recordTransition(
        drag.kind === 'move'
          ? 'Move layer'
          : drag.kind === 'resize'
            ? 'Resize layer'
            : 'Rotate layer',
        drag.beforeDoc,
        docRef.current,
      );
      historyRef.current.commitTransaction();
      scheduleAutosave(docRef.current);
      return;
    }

    if (drag.kind === 'marquee') {
      const hits = hitTestMarquee(
        {
          x: drag.startWorld.x,
          y: drag.startWorld.y,
          width: world.x - drag.startWorld.x,
          height: world.y - drag.startWorld.y,
        },
        docRef.current,
      );
      setSelectedIds(hits);
      return;
    }

    if (drag.kind === 'create') {
      const created = createLayerForTool({
        tool: activeTool,
        doc: docRef.current,
        start: drag.startWorld,
        end: world,
        points: drag.points,
      });
      if (created) {
        const nextDoc = addLayer(docRef.current, created);
        historyRef.current.recordTransition(`Add ${created.name}`, docRef.current, nextDoc);
        commitDoc(nextDoc, [created.id]);
        if (activeTool !== 'freehand' && activeTool !== 'step') {
          setActiveTool('select');
        }
      }
    }
  };

  const activeTargetImageLayer = useMemo<ImageLayer | undefined>(() => {
    const selectedImg = doc.layers.find(
      (l): l is ImageLayer => l.type === 'image' && selectedIds.includes(l.id),
    );
    return selectedImg ?? doc.layers.find((l): l is ImageLayer => l.type === 'image');
  }, [doc.layers, selectedIds]);

  const manualRedactionLayers = useMemo<RedactionLayer[]>(
    () => doc.layers.filter((l): l is RedactionLayer => l.type === 'redaction'),
    [doc.layers],
  );

  const hasUnsanitizedRedactions = useMemo(
    () => manualRedactionLayers.some((l) => !l.sanitized),
    [manualRedactionLayers],
  );

  const activeBrandKit = useMemo(
    () => brandKits.find((k) => k.id === activeBrandKitId) ?? null,
    [activeBrandKitId, brandKits],
  );

  const defaultExportName = activeBrandKit?.filenamePattern
    ? activeBrandKit.filenamePattern.replace('{title}', doc.name)
    : doc.name;

  // Export handler (TiledExporter, PSnapArchive w/ sanitizedOnly, PDF w/ DPI, Clipboard Promise<Blob>).
  const handleRunExport = async (payload: ExportRequestPayload): Promise<void> => {
    setExportFormat(payload.format);
    setExporting(true);
    setExportProgress(5);
    setExportError(null);
    const abort = new AbortController();
    exportAbortRef.current = abort;

    try {
      if (payload.format === 'psnap') {
        const current = docRef.current;
        await flushSave(current);
        const projectId = loadedProjectIdRef.current ?? current.id;
        setExportProgress(45);
        const bytes = await exportProjectArchive(undefined, projectId, {
          sanitizedOnly: payload.sanitizedOnly,
        });
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        downloadBlob(new Blob([copy], { type: 'application/zip' }), `${payload.filename}.psnap`);
        setExportProgress(100);
        toast.push({ title: 'Exported .psnap project bundle', tone: 'success' });
        setExportOpen(false);
        return;
      }

      if (payload.format === 'clipboard') {
        // Pass Blob Promise synchronously to preserve ClipboardItem user-gesture activation.
        const blobPromise = exportDocumentTiled(docRef.current, assetRegistryRef.current, {
          scale: payload.scale,
          format: 'png',
          quality: payload.quality,
          filename: payload.filename,
          textures: textureRegistryRef.current,
          signal: abort.signal,
          onProgress: (p) => setExportProgress(Math.round(p.fraction * 90)),
        }).then((res) => res.encoded.blob);
        await writePngToClipboard(blobPromise);
        setExportProgress(100);
        toast.push({ title: 'Copied PNG to clipboard', tone: 'success' });
        setExportOpen(false);
        return;
      }

      const targetFormat = payload.format === 'pdf' ? 'jpeg' : payload.format;
      const tiled = await exportDocumentTiled(docRef.current, assetRegistryRef.current, {
        scale: payload.scale,
        format: targetFormat,
        quality: payload.quality,
        filename: payload.filename,
        textures: textureRegistryRef.current,
        signal: abort.signal,
        onProgress: (p) => setExportProgress(Math.round(p.fraction * 90)),
      });
      if (abort.signal.aborted) return;

      if (payload.format === 'pdf') {
        const bytes = new Uint8Array(await tiled.encoded.blob.arrayBuffer());
        const pdfBlob = encodePdfBlob(
          [{ format: 'jpeg', data: bytes, width: tiled.outputWidth, height: tiled.outputHeight }],
          { title: docRef.current.name, dpi: 96 * payload.scale },
        );
        downloadBlob(pdfBlob, `${payload.filename}.pdf`);
        setExportProgress(100);
        toast.push({ title: 'Exported offline PDF', tone: 'success' });
        setExportOpen(false);
        return;
      }

      downloadBlob(tiled.encoded.blob, tiled.encoded.filename);
      toast.push({
        title: `Exported ${tiled.encoded.filename}`,
        description: tiled.usedTiling
          ? `Rendered cleanly across ${tiled.tilesRendered} tiles.`
          : undefined,
        tone: 'success',
      });
      setExportProgress(100);
      setExportOpen(false);
    } catch (err) {
      if (!abort.signal.aborted) {
        setExportError(err instanceof Error ? err.message : 'Export failed.');
      }
    } finally {
      setExporting(false);
      exportAbortRef.current = null;
    }
  };

  const sharedAssetChecker = useMemo<SharedAssetChecker>(
    () => ({
      async getReferences(assetId: string): Promise<SharedAssetReference[]> {
        try {
          const impact = await inspectSharedAsset(undefined, assetId);
          return [
            ...impact.projects.map((p) => ({ kind: 'project' as const, id: p.id, name: p.label })),
            ...impact.captures.map((c) => ({ kind: 'capture' as const, id: c.id, name: c.label })),
            ...impact.brandKits.map((k) => ({
              kind: 'brand-kit' as const,
              id: k.id,
              name: k.label,
            })),
          ];
        } catch {
          return [];
        }
      },
    }),
    [],
  );

  // Privacy Shield live tab scan handler
  const handleScanPrivacy = useCallback(async (): Promise<void> => {
    setIsScanningPrivacy(true);
    try {
      const tab = await findCapturableWebTab(captureMeta.sourceTabId);
      if (!tab) {
        toast.push({
          title: 'No capturable webpage tab',
          description: 'Open a standard http:// or https:// tab to scan for PII.',
          tone: 'warning',
        });
        return;
      }
      const res = await sendMessage<
        MessagePayloadMap['privacy:scan'],
        MessageResponseMap['privacy:scan']
      >('privacy:scan', {
        tabId: tab.id,
        enabledCategories: getEnabledPrivacyCategories(prefs.privacyDetectors),
        customPatterns: customPatterns.filter((p) => p.enabled).map((p) => p.pattern),
        includeFormFields: prefs.privacyDetectors.formField,
      });
      const meta: CaptureContextMeta = {
        sourceTabId: tab.id,
        sourceUrl: tab.url,
        devicePixelRatio: res.devicePixelRatio ?? captureMeta.devicePixelRatio,
        scrollX: res.scrollX ?? 0,
        scrollY: res.scrollY ?? 0,
      };
      setCaptureMeta(meta);
      const candidates = mapFindingsToCandidates(res.findings, meta);
      setPrivacyCandidates(candidates);
      toast.push({
        title: `Privacy scan complete`,
        description: `Found ${candidates.length} candidate${candidates.length === 1 ? '' : 's'} for review.`,
        tone: 'info',
      });
    } catch (err) {
      toast.push({
        title: 'Privacy scan failed',
        description: err instanceof Error ? err.message : 'Unable to scan active tab.',
        tone: 'error',
      });
    } finally {
      setIsScanningPrivacy(false);
    }
  }, [
    captureMeta.devicePixelRatio,
    captureMeta.sourceTabId,
    customPatterns,
    prefs.privacyDetectors,
    toast,
  ]);

  // Developer Lens live element inspect handler
  const handleInspectDevLens = useCallback(async (): Promise<void> => {
    setIsInspectingDevLens(true);
    try {
      const tab = await findCapturableWebTab(captureMeta.sourceTabId);
      if (!tab) {
        toast.push({
          title: 'No capturable webpage tab',
          description: 'Open a standard http:// or https:// tab to inspect an element.',
          tone: 'warning',
        });
        return;
      }
      toast.push({
        title: 'Click any element on the target tab',
        description: 'Press Esc to cancel inspection.',
        tone: 'info',
        durationMs: 2600,
      });
      const res = await sendMessage<
        MessagePayloadMap['devlens:inspect'],
        MessageResponseMap['devlens:inspect']
      >('devlens:inspect', { tabId: tab.id, interactive: true });
      if (!res.snapshot) return;
      setDevLensMetrics(snapshotToStyleMetrics(res.snapshot));
      setCaptureMeta((prev) => ({
        ...prev,
        sourceTabId: tab.id,
        devicePixelRatio: res.snapshot?.devicePixelRatio ?? prev.devicePixelRatio,
        scrollX: res.snapshot?.scrollX ?? prev.scrollX,
        scrollY: res.snapshot?.scrollY ?? prev.scrollY,
      }));
    } catch (err) {
      toast.push({
        title: 'Element inspection failed',
        description: err instanceof Error ? err.message : 'Could not inspect element.',
        tone: 'error',
      });
    } finally {
      setIsInspectingDevLens(false);
    }
  }, [captureMeta.sourceTabId, toast]);

  // Comparison assets memoized cleanly
  const comparisonAssets = useMemo<ComparisonMediaInput[]>(
    () =>
      assets.map((a) => ({
        label: a.name,
        assetId: a.id,
        width: a.width,
        height: a.height,
        url: a.url,
      })),
    [assets],
  );

  const comparisonBefore = useMemo(
    () =>
      comparisonAssets.find((a) => a.assetId === compareBeforeId) ?? comparisonAssets[0] ?? null,
    [comparisonAssets, compareBeforeId],
  );

  const comparisonAfter = useMemo(
    () => comparisonAssets.find((a) => a.assetId === compareAfterId) ?? comparisonAssets[1] ?? null,
    [comparisonAssets, compareAfterId],
  );

  // Step Builder actions (live capture, current Studio canvas, real 4-format export)
  const addStepFromBlob = useCallback(
    async (params: {
      blob: Blob;
      width: number;
      height: number;
      title: string;
      captureId?: string;
    }) => {
      const persisted = await persistAssetWithThumbnail({
        blob: params.blob,
        width: params.width,
        height: params.height,
        kind: 'image',
      });
      const step = stepCtrlRef.current.addCapturedStep({
        title: params.title,
        captureId: params.captureId,
        assetId: persisted.assetId,
        thumbnailId: persisted.thumbnailId,
      });
      if (persisted.thumbnailBlob) {
        const thumbUrl = trackUrl(URL.createObjectURL(persisted.thumbnailBlob));
        setStepThumbnails((prev) => ({ ...prev, [step.id]: thumbUrl }));
      }
    },
    [trackUrl],
  );

  const handleCopyPng = useCallback(async (): Promise<void> => {
    setCopyingPng(true);
    try {
      const blobPromise = exportDocumentTiled(docRef.current, assetRegistryRef.current, {
        scale: prefs.exportScale,
        format: 'png',
        textures: textureRegistryRef.current,
      }).then((res) => res.encoded.blob);
      await writePngToClipboard(blobPromise);
      toast.push({ title: 'Copied PNG to clipboard', tone: 'success' });
    } catch (err) {
      toast.push({
        title: 'Copy failed',
        description: err instanceof Error ? err.message : 'Clipboard unavailable.',
        tone: 'error',
      });
    } finally {
      setCopyingPng(false);
    }
  }, [prefs.exportScale, toast]);

  const handleCaptureTabQuick = useCallback(async (): Promise<void> => {
    const tab = await findCapturableWebTab(captureMeta.sourceTabId);
    if (!tab) {
      toast.push({
        title: 'Open a website tab to capture',
        description: 'Focus a standard http:// or https:// webpage and try again.',
        tone: 'warning',
      });
      return;
    }
    try {
      await sendMessage('capture:start', {
        request: {
          id: createId('cap'),
          tabId: tab.id,
          mode: 'viewport',
          autoCopy: prefs.autoCopyToClipboard,
          destination: 'studio',
        },
      });
    } catch (err) {
      toast.push({
        title: 'Capture failed',
        description: err instanceof Error ? err.message : 'Unable to capture tab.',
        tone: 'error',
      });
    }
  }, [captureMeta.sourceTabId, prefs.autoCopyToClipboard, toast]);

  const handleCaptureNextStep = useCallback(async (): Promise<void> => {
    setIsCapturingStep(true);
    try {
      const tab = await findCapturableWebTab(captureMeta.sourceTabId);
      if (!tab) {
        toast.push({ title: 'Open a website tab to capture the next step', tone: 'warning' });
        return;
      }
      const req: CaptureRequest = {
        id: createId('cap'),
        tabId: tab.id,
        mode: 'viewport',
        autoCopy: prefs.autoCopyToClipboard,
        destination: 'library',
      };
      const res = await sendMessage<
        MessagePayloadMap['capture:start'],
        MessageResponseMap['capture:start']
      >('capture:start', { request: req });
      const cid = res.captureId ?? res.result?.captureId ?? req.id;
      const cap = await new CaptureRepository().getCapture(cid);
      if (cap) {
        const thumbRepo = new ThumbnailRepository();
        const thumb = cap.thumbnailId
          ? await thumbRepo.getThumbnailWithBlob(cap.thumbnailId)
          : undefined;
        const step = stepCtrlRef.current.addCapturedStep({
          title: cap.title || cap.domain || `Step ${stepSession.steps.length + 1}`,
          captureId: cap.id,
          assetId: cap.primaryAssetId,
          thumbnailId: cap.thumbnailId,
        });
        if (thumb) {
          const thumbUrl = trackUrl(URL.createObjectURL(thumb.blob));
          setStepThumbnails((prev) => ({ ...prev, [step.id]: thumbUrl }));
        }
        toast.push({ title: 'Added captured step', tone: 'success' });
      }
    } catch (err) {
      toast.push({
        title: 'Failed to capture step',
        description: err instanceof Error ? err.message : 'Capture error.',
        tone: 'error',
      });
    } finally {
      setIsCapturingStep(false);
    }
  }, [captureMeta.sourceTabId, stepSession.steps.length, toast, trackUrl]);

  const handleAddCurrentCanvasStep = useCallback(async (): Promise<void> => {
    try {
      const tiled = await exportDocumentTiled(docRef.current, assetRegistryRef.current, {
        scale: 1,
        format: 'png',
        textures: textureRegistryRef.current,
      });
      await addStepFromBlob({
        blob: tiled.encoded.blob,
        width: tiled.outputWidth,
        height: tiled.outputHeight,
        title: `${docRef.current.name} — Step ${stepSession.steps.length + 1}`,
      });
      toast.push({ title: 'Added Studio canvas as step', tone: 'success' });
    } catch (err) {
      toast.push({
        title: 'Could not add canvas step',
        description: err instanceof Error ? err.message : 'Export failed.',
        tone: 'error',
      });
    }
  }, [addStepFromBlob, stepSession.steps.length, toast]);

  const handleExportStepGuide = useCallback(
    async (req: StepBuilderExportRequest): Promise<void> => {
      setIsExportingStep(true);
      setStepExportError(null);
      setStepExportSuccess(null);
      setStepExportProgress({
        phase: 'Preparing steps',
        completed: 0,
        total: stepSession.steps.length,
        fraction: 0.05,
      });
      const abort = new AbortController();
      stepExportAbortRef.current = abort;

      try {
        const assetRepo = new AssetRepository();
        const stepAssets: StepAssetInput[] = [];
        for (const step of stepSession.steps) {
          const row = await assetRepo.getAssetWithBlob(step.assetId);
          if (!row) continue;
          stepAssets.push({
            stepId: step.id,
            assetId: row.id,
            width: row.width,
            height: row.height,
            blob: row.blob,
          });
        }
        const result = await exportStepGuide(stepSession, stepAssets, {
          kind: req.kind,
          imageFormat: req.imageFormat,
          layout: req.layout,
          signal: abort.signal,
          onProgress: setStepExportProgress,
          renderDocumentToCanvas: async (guideDoc, assetsMap) => {
            const registry: Record<string, CanvasImageSource> = {};
            const tempUrls: string[] = [];
            try {
              for (const [key, item] of assetsMap.entries()) {
                if (item.canvas) {
                  registry[key] = item.canvas as CanvasImageSource;
                } else if (item.blob) {
                  const u = URL.createObjectURL(item.blob);
                  tempUrls.push(u);
                  registry[key] = await loadImageElement(u);
                }
              }
              const canvas = document.createElement('canvas');
              canvas.width = guideDoc.canvas.width;
              canvas.height = guideDoc.canvas.height;
              const ctx = canvas.getContext('2d');
              if (!ctx) throw new Error('Canvas 2D context unavailable.');
              renderDocument(ctx, guideDoc, registry, {
                includeCheckerboard: false,
                includeGuides: false,
                includeCanvasShadow: false,
              });
              return canvas;
            } finally {
              for (const u of tempUrls) URL.revokeObjectURL(u);
            }
          },
        });
        downloadBlob(result.blob, result.filename);
        setStepExportSuccess(`Exported ${result.filename}`);
        toast.push({ title: `Exported ${result.filename}`, tone: 'success' });
      } catch (err) {
        if (!abort.signal.aborted) {
          setStepExportError(err instanceof Error ? err.message : 'Step export failed.');
        }
      } finally {
        setIsExportingStep(false);
        stepExportAbortRef.current = null;
      }
    },
    [stepSession, toast],
  );

  // Responsive Showcase live launch
  const handleLaunchShowcase = useCallback(
    async (config: ShowcaseLaunchConfig): Promise<void> => {
      setShowcaseStatus('capturing');
      setShowcaseProgress(15);
      setShowcaseError(null);
      try {
        const tab = await findCapturableWebTab(captureMeta.sourceTabId);
        if (!tab) {
          throw new Error(
            'Open a standard http:// or https:// tab before launching Responsive Showcase.',
          );
        }
        const request: CaptureRequest = {
          id: createId('cap'),
          tabId: tab.id,
          mode: 'responsive',
          fullPage: config.scope === 'full-page',
          deviceScaleFactor: config.deviceScaleFactor,
          autoCopy: prefs.autoCopyToClipboard,
          responsiveTargets: config.presets.map((p) => ({
            id: p.id,
            presetId: p.id,
            label: p.name,
            width: p.width,
            height: p.height,
            deviceScaleFactor: config.deviceScaleFactor,
            mobile: p.mobile,
          })),
          destination: 'studio',
        };
        await sendMessage('capture:start', { request });
        setShowcaseProgress(100);
        setShowcaseStatus('idle');
        toast.push({
          title: 'Responsive Showcase started',
          description: 'Capturing viewports in background — Studio will open with the composition.',
          tone: 'success',
        });
      } catch (err) {
        setShowcaseStatus('error');
        setShowcaseError(err instanceof Error ? err.message : 'Failed to start Showcase capture.');
      }
    },
    [captureMeta.sourceTabId, toast],
  );

  const handleCommandExecute = useCallback(
    (command: CommandAction): void => {
      setRecentCommandIds((prev) =>
        [command.id, ...prev.filter((id) => id !== command.id)].slice(0, 6),
      );
      switch (command.id) {
        case 'tools.privacy-shield':
          setActiveDrawer('privacy');
          break;
        case 'tools.developer-lens':
          setActiveDrawer('devlens');
          break;
        case 'capture.responsive':
          setActiveDrawer('showcase');
          break;
        case 'nav.library':
          window.location.href = 'library.html';
          break;
        case 'recipes.run':
          window.location.href = 'library.html?tab=recipes';
          break;
        case 'settings.open':
        case 'settings.shortcuts':
          window.location.href = 'options.html';
          break;
        case 'nav.studio':
          controllerRef.current?.zoomToFit();
          break;
        case 'capture.visible':
        case 'capture.full-page':
        case 'capture.region':
        case 'capture.element':
        case 'capture.container': {
          const mode = command.id
            .replace('capture.', '')
            .replace('visible', 'viewport') as CaptureRequest['mode'];
          void findCapturableWebTab(captureMeta.sourceTabId).then((tab) => {
            if (!tab) {
              toast.push({ title: 'Open a website tab to capture', tone: 'warning' });
              return;
            }
            return sendMessage('capture:start', {
              request: {
                id: createId('cap'),
                tabId: tab.id,
                mode,
                destination: 'studio',
                autoCopy: prefs.autoCopyToClipboard,
              },
            });
          });
          break;
        }
        case 'tools.clean-capture':
          toast.push({
            title: 'Clean Capture is enabled per capture from the Popup',
            tone: 'info',
          });
          break;
        default:
          break;
      }
    },
    [captureMeta.sourceTabId, prefs.autoCopyToClipboard, toast],
  );

  // Full Studio keyboard shortcuts (all 18 tools, Esc, Shift+Arrow 10px nudge, Ctrl+Shift+G ungroup)
  useKeyboardShortcuts([
    { combo: 'mod+k', handler: () => setCommandOpen((o) => !o), allowInInput: true },
    {
      combo: 'escape',
      handler: () => {
        if (dragRef.current) handleCanvasPointerCancel();
        else if (activeTool !== 'select') setActiveTool('select');
        else setSelectedIds([]);
      },
    },
    { combo: 'mod+z', handler: handleUndo },
    { combo: 'mod+shift+z', handler: handleRedo },
    {
      combo: 'mod+d',
      handler: () => {
        const res = executeDuplicate(docRef.current, historyRef.current, selectedIds);
        commitDoc(res.doc, res.selectedIds);
      },
      enabled: selectedIds.length > 0,
    },
    {
      combo: 'mod+g',
      handler: () => {
        const res = executeGroup(docRef.current, historyRef.current, selectedIds);
        commitDoc(res.doc, res.selectedIds);
      },
      enabled: selectedIds.length >= 2,
    },
    {
      combo: 'mod+shift+g',
      handler: () => {
        const groupId = selectedIds.find(
          (id) => getLayerById(docRef.current, id)?.type === 'group',
        );
        if (!groupId) return;
        const res = executeUngroup(docRef.current, historyRef.current, groupId);
        commitDoc(res.doc, res.selectedIds);
      },
      enabled: selectedIds.length > 0,
    },
    {
      combo: 'delete',
      handler: () => {
        const res = executeDelete(docRef.current, historyRef.current, selectedIds);
        commitDoc(res.doc, res.selectedIds);
      },
      enabled: selectedIds.length > 0,
    },
    {
      combo: 'backspace',
      handler: () => {
        const res = executeDelete(docRef.current, historyRef.current, selectedIds);
        commitDoc(res.doc, res.selectedIds);
      },
      enabled: selectedIds.length > 0,
    },
    { combo: 'mod+e', handler: () => setExportOpen(true) },
    { combo: 'mod+0', handler: () => controllerRef.current?.zoomToPercent(100) },
    { combo: 'shift+1', handler: () => controllerRef.current?.zoomToFit() },
    ...TOOL_SHORTCUT_MAP.map(({ combo, tool }) => ({
      combo,
      handler: () => setActiveTool(tool),
    })),
    {
      combo: 'shift+arrowleft',
      handler: () =>
        commitDoc(executeNudge(docRef.current, historyRef.current, selectedIds, -10, 0).doc),
      enabled: selectedIds.length > 0,
    },
    {
      combo: 'shift+arrowright',
      handler: () =>
        commitDoc(executeNudge(docRef.current, historyRef.current, selectedIds, 10, 0).doc),
      enabled: selectedIds.length > 0,
    },
    {
      combo: 'shift+arrowup',
      handler: () =>
        commitDoc(executeNudge(docRef.current, historyRef.current, selectedIds, 0, -10).doc),
      enabled: selectedIds.length > 0,
    },
    {
      combo: 'shift+arrowdown',
      handler: () =>
        commitDoc(executeNudge(docRef.current, historyRef.current, selectedIds, 0, 10).doc),
      enabled: selectedIds.length > 0,
    },
    {
      combo: 'arrowleft',
      handler: () =>
        commitDoc(executeNudge(docRef.current, historyRef.current, selectedIds, -1, 0).doc),
      enabled: selectedIds.length > 0,
    },
    {
      combo: 'arrowright',
      handler: () =>
        commitDoc(executeNudge(docRef.current, historyRef.current, selectedIds, 1, 0).doc),
      enabled: selectedIds.length > 0,
    },
    {
      combo: 'arrowup',
      handler: () =>
        commitDoc(executeNudge(docRef.current, historyRef.current, selectedIds, 0, -1).doc),
      enabled: selectedIds.length > 0,
    },
    {
      combo: 'arrowdown',
      handler: () =>
        commitDoc(executeNudge(docRef.current, historyRef.current, selectedIds, 0, 1).doc),
      enabled: selectedIds.length > 0,
    },
  ]);

  const selectedLayers = useMemo(
    () => doc.layers.filter((layer) => selectedIds.includes(layer.id)),
    [doc.layers, selectedIds],
  );

  const activeToolDef = getToolDefinition(activeTool);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--surface-app)] text-[var(--text-primary)]">
      <StudioTopBar
        projectName={doc.name}
        onProjectNameChange={(name) => {
          const next = {
            ...docRef.current,
            name,
            updatedAt: Date.now(),
            revision: docRef.current.revision + 1,
          };
          historyRef.current.recordTransition('Rename project', docRef.current, next);
          commitDoc(next);
        }}
        autosaveState={autosaveState}
        canUndo={historySnap.canUndo}
        canRedo={historySnap.canRedo}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onOpenCommandCenter={() => setCommandOpen(true)}
        activeDrawer={activeDrawer}
        onToggleDrawer={(drawer) => setActiveDrawer((curr) => (curr === drawer ? null : drawer))}
        onCopyPng={() => void handleCopyPng()}
        copyingPng={copyingPng}
        onOpenExport={() => setExportOpen(true)}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {!distractionFree && (
          <StudioToolRail activeTool={activeTool} onSelectTool={setActiveTool} />
        )}

        <ResizableSplitPane
          side="left"
          size={leftSize}
          minSize={210}
          maxSize={420}
          collapsed={distractionFree}
          onSizeChange={setLeftSize}
          ariaLabel="Layers and Assets panel"
          storageKey="psnap.studio.leftWidth"
        >
          <StudioLeftPanel
            tab={leftTab}
            onTabChange={setLeftTab}
            doc={doc}
            selectedIds={selectedIds}
            onSelect={setSelectedIds}
            onReorder={(id, idx) =>
              commitDoc(executeReorderLayer(docRef.current, historyRef.current, id, idx).doc, [id])
            }
            onRename={(id, name) =>
              commitDoc(executeRenameLayer(docRef.current, historyRef.current, id, name).doc, [id])
            }
            onToggleLock={(id) =>
              commitDoc(executeToggleLock(docRef.current, historyRef.current, id).doc, [id])
            }
            onToggleVisible={(id) =>
              commitDoc(executeToggleVisible(docRef.current, historyRef.current, id).doc, [id])
            }
            onDuplicate={(id) => {
              const res = executeDuplicate(docRef.current, historyRef.current, [id]);
              commitDoc(res.doc, res.selectedIds);
            }}
            onDelete={(id) => {
              const res = executeDelete(docRef.current, historyRef.current, [id]);
              commitDoc(res.doc, res.selectedIds);
            }}
            onGroupSelected={() => {
              const res = executeGroup(docRef.current, historyRef.current, selectedIds);
              commitDoc(res.doc, res.selectedIds);
            }}
            onUngroup={(groupId) => {
              const res = executeUngroup(docRef.current, historyRef.current, groupId);
              commitDoc(res.doc, res.selectedIds);
            }}
            assets={assets}
            onUploadFiles={(files) => void importFiles(files)}
            onAddAssetToCanvas={(asset) => {
              const layer = createImageLayer({
                assetId: asset.id,
                name: asset.name,
                width: asset.width,
                height: asset.height,
                canvasWidth: docRef.current.canvas.width,
                canvasHeight: docRef.current.canvas.height,
              });
              const next = addLayer(docRef.current, layer);
              historyRef.current.recordTransition(`Insert ${asset.name}`, docRef.current, next);
              commitDoc(next, [layer.id]);
            }}
            historySnapshot={historySnap}
            onJumpHistory={(index) => {
              const prevDoc = docRef.current;
              const next = historyRef.current.jumpTo(prevDoc, index);
              commitDoc({ ...next, revision: prevDoc.revision + 1, updatedAt: Date.now() });
            }}
          />
        </ResizableSplitPane>

        <main
          aria-label="Studio canvas"
          className="relative min-w-0 flex-1 overflow-hidden bg-[var(--surface-app)]"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            if (event.dataTransfer.files?.length) void importFiles(event.dataTransfer.files);
          }}
        >
          <canvas
            ref={canvasElRef}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={handleCanvasPointerCancel}
            style={{ cursor: activeToolDef.cursor }}
            className="block h-full w-full touch-none"
          />
          {doc.layers.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
              <div className="pointer-events-auto flex w-full max-w-[380px] flex-col items-center gap-3 rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-panel)]/95 p-6 text-center shadow-[var(--shadow-float)] backdrop-blur-sm">
                <PSnapMark size={36} variant="badge" />
                <div>
                  <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                    Start with a screenshot
                  </h2>
                  <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">
                    Drop images here, pick from your local Library, or capture an open webpage.
                  </p>
                </div>
                <div className="mt-1 flex w-full flex-col gap-2 sm:flex-row">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => void handleCaptureTabQuick()}
                    className="flex-1 gap-1.5"
                  >
                    <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                    Capture Tab
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => emptyUploadRef.current?.click()}
                    className="flex-1 gap-1.5"
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    Upload Image
                  </Button>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    window.location.href = 'library.html';
                  }}
                  className="gap-1.5 text-[11.5px]"
                >
                  <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  Open Library
                </Button>
                <input
                  ref={emptyUploadRef}
                  type="file"
                  aria-label="Upload image"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  className="sr-only"
                  onChange={(event) => {
                    if (event.target.files?.length) void importFiles(event.target.files);
                    event.target.value = '';
                  }}
                />
              </div>
            </div>
          )}
        </main>

        <ResizableSplitPane
          side="right"
          size={rightSize}
          minSize={220}
          maxSize={400}
          collapsed={distractionFree || activeDrawer !== null}
          onSizeChange={setRightSize}
          ariaLabel="Inspector panel"
          storageKey="psnap.studio.rightWidth"
        >
          <StudioInspector
            doc={doc}
            selectedLayers={selectedLayers}
            textures={textures}
            onUpdateCanvas={(patch: Partial<StudioCanvas>, label, key) =>
              commitDoc(
                executeUpdateCanvas(docRef.current, historyRef.current, patch, label, key).doc,
              )
            }
            onUpdateLayer={(layerId, label, updater, key) =>
              commitDoc(
                executeUpdateLayer(docRef.current, historyRef.current, layerId, label, updater, key)
                  .doc,
                [layerId],
              )
            }
            onTransformLayer={(layerId, patch) =>
              commitDoc(executeTransform(docRef.current, historyRef.current, layerId, patch).doc, [
                layerId,
              ])
            }
            onAlign={(mode) =>
              commitDoc(executeAlign(docRef.current, historyRef.current, selectedIds, mode).doc)
            }
            onDistribute={(axis) =>
              commitDoc(
                executeDistribute(docRef.current, historyRef.current, selectedIds, axis).doc,
              )
            }
            onGroup={() => {
              const res = executeGroup(docRef.current, historyRef.current, selectedIds);
              commitDoc(res.doc, res.selectedIds);
            }}
            onDuplicate={() => {
              const res = executeDuplicate(docRef.current, historyRef.current, selectedIds);
              commitDoc(res.doc, res.selectedIds);
            }}
            onDelete={() => {
              const res = executeDelete(docRef.current, historyRef.current, selectedIds);
              commitDoc(res.doc, res.selectedIds);
            }}
            onAddFrame={(kind) => {
              const { doc: next, frame } = addFrameWrappingSelection({
                doc: docRef.current,
                kind,
                selectedImage: activeTargetImageLayer,
                addressLabel: captureMeta.sourceUrl ?? '',
              });
              historyRef.current.recordTransition('Add device frame', docRef.current, next);
              commitDoc(next, [frame.id]);
            }}
            onOpenPrivacySanitize={() => setActiveDrawer('privacy')}
          />
        </ResizableSplitPane>

        <StudioDrawers
          activeDrawer={activeDrawer}
          onClose={() => setActiveDrawer(null)}
          activeAssetId={activeTargetImageLayer?.assetId ?? assets[0]?.id ?? doc.id}
          privacyCandidates={privacyCandidates}
          manualRedactionLayers={manualRedactionLayers}
          isScanningPrivacy={isScanningPrivacy}
          onScanPrivacy={() => void handleScanPrivacy()}
          customPatterns={customPatterns}
          onCustomPatternsChange={(next) => {
            setCustomPatterns(next);
            void new PreferencesStore()
              .set({ customPrivacyPatterns: next.map((p) => p.pattern) })
              .catch(() => undefined);
          }}
          onPrivacyCandidatesChange={setPrivacyCandidates}
          onApplyEditableMasks={(layers: RedactionLayer[]) => {
            let next = docRef.current;
            for (const layer of layers) next = addLayer(next, layer);
            historyRef.current.recordTransition('Apply privacy masks', docRef.current, next);
            commitDoc(
              next,
              layers.map((l) => l.id),
            );
          }}
          sharedAssetChecker={sharedAssetChecker}
          onPermanentSanitize={async (opts): Promise<SanitizationVerificationReport> => {
            const targetAssetId = activeTargetImageLayer?.assetId ?? assets[0]?.id;
            const targetAsset = assets.find((a) => a.id === targetAssetId);
            const targetSource = targetAsset ? assetRegistryRef.current[targetAsset.id] : undefined;
            if (!targetAsset || !targetSource) {
              return {
                passed: false,
                maskedCount: 0,
                nonSecureVisualCount: opts.mode === 'mask' ? 0 : opts.candidates.length,
                leakedPixels: 0,
                checkedPixels: 0,
                warnings: [
                  'Import or open an image asset before running permanent pixel sanitization.',
                ],
                sharedReferences: [],
                verifiedAt: Date.now(),
              };
            }

            const imageGeometry: ImageLayerGeometry | undefined = activeTargetImageLayer
              ? {
                  transform: activeTargetImageLayer.transform,
                  crop: activeTargetImageLayer.crop,
                  naturalWidth: targetAsset.width,
                  naturalHeight: targetAsset.height,
                }
              : undefined;

            const sourceRgba = extractRgbaFromSource(
              targetSource,
              targetAsset.width,
              targetAsset.height,
            );
            const result = await runPermanentSanitization({
              assetId: targetAsset.id,
              source: sourceRgba,
              candidates: opts.candidates,
              manualRedactionLayers: opts.manualRedactionLayers,
              imageGeometry,
              captureMeta,
              mode: opts.mode,
              color: opts.maskColor,
              upgradeVisualToOpaque: opts.upgradeVisualToOpaque,
              sharedAssetChecker,
              encodeOptions: { format: 'png', generateThumbnail: true },
            });

            if (result.report.passed && result.bundle?.encoded?.blob) {
              const sanitizedBlob = result.bundle.encoded.blob;
              const nextAssetId = opts.saveAsCopy ? createId('asset') : targetAsset.id;
              const persisted = await persistAssetWithThumbnail({
                id: nextAssetId,
                blob: sanitizedBlob,
                width: targetAsset.width,
                height: targetAsset.height,
                kind: 'sanitized-image',
                sanitized: true,
              });
              const sanitizedUrl = trackUrl(URL.createObjectURL(sanitizedBlob));
              const sanitizedImg = await loadImageElement(sanitizedUrl);
              assetRegistryRef.current[persisted.assetId] = sanitizedImg;

              if (opts.saveAsCopy) {
                setAssets((prev) => [
                  {
                    ...targetAsset,
                    id: persisted.assetId,
                    url: sanitizedUrl,
                    mimeType: 'image/png',
                    sanitized: true,
                  },
                  ...prev,
                ]);
              } else {
                releaseUrl(targetAsset.url);
                setAssets((prev) =>
                  prev.map((item) =>
                    item.id === targetAsset.id
                      ? { ...item, url: sanitizedUrl, mimeType: 'image/png', sanitized: true }
                      : item,
                  ),
                );
              }
              controllerRef.current?.setAssets(
                assetRegistryRef.current,
                textureRegistryRef.current,
              );

              const nextDoc: StudioDocument = {
                ...docRef.current,
                layers: docRef.current.layers.map((layer) => {
                  if (
                    layer.type === 'image' &&
                    opts.saveAsCopy &&
                    layer.assetId === targetAsset.id
                  ) {
                    return { ...layer, assetId: persisted.assetId };
                  }
                  if (layer.type === 'redaction') {
                    return { ...layer, sanitized: true };
                  }
                  return layer;
                }),
                updatedAt: Date.now(),
                revision: docRef.current.revision + 1,
              };
              const notice = createSanitizationNotice(targetAsset.name, result.report.maskedCount);
              historyRef.current.recordIrreversibleAction(notice.label, notice.detail, {
                resetStack: true,
              });
              commitDoc(nextDoc);
              toast.push({
                title: 'Permanent sanitization verified',
                description: `${result.report.maskedCount} region(s) overwritten with zero leaked pixels.`,
                tone: 'success',
                durationMs: 5000,
              });
            }

            return result.report;
          }}
          devLensMetrics={devLensMetrics}
          isInspectingDevLens={isInspectingDevLens}
          onInspectDevLens={() => void handleInspectDevLens()}
          onRenderDevLensLayers={(layers) => {
            const offset = activeTargetImageLayer?.transform ?? { x: 0, y: 0 };
            let next = docRef.current;
            for (const layer of layers) {
              const shifted: StudioLayer = {
                ...layer,
                transform: {
                  ...layer.transform,
                  x: layer.transform.x + offset.x,
                  y: layer.transform.y + offset.y,
                },
              };
              next = addLayer(next, shifted);
            }
            historyRef.current.recordTransition('Add Dev Lens specs', docRef.current, next);
            commitDoc(
              next,
              layers.map((l) => l.id),
            );
          }}
          onCopyCss={(css) => {
            if (!navigator.clipboard?.writeText) {
              toast.push({ title: 'Clipboard unavailable in this context', tone: 'error' });
              return;
            }
            navigator.clipboard
              .writeText(css)
              .then(() => toast.push({ title: 'Copied CSS snippet', tone: 'success' }))
              .catch(() => toast.push({ title: 'Clipboard copy denied', tone: 'error' }));
          }}
          comparisonBefore={comparisonBefore}
          comparisonAfter={comparisonAfter}
          comparisonAssets={comparisonAssets}
          onSelectBefore={(asset) => setCompareBeforeId(asset.assetId)}
          onSelectAfter={(asset) => setCompareAfterId(asset.assetId)}
          onSwapComparison={() => {
            const prevBefore = comparisonBefore?.assetId ?? null;
            const prevAfter = comparisonAfter?.assetId ?? null;
            setCompareBeforeId(prevAfter);
            setCompareAfterId(prevBefore);
          }}
          onRegisterHeatmapAsset={async (rgba, width, height) => {
            const blob = await encodeRgbaToPngBlob(rgba, width, height);
            const persisted = await persistAssetWithThumbnail({
              blob,
              width,
              height,
              kind: 'export',
            });
            const url = trackUrl(URL.createObjectURL(blob));
            const img = await loadImageElement(url);
            assetRegistryRef.current[persisted.assetId] = img;
            setAssets((prev) => [
              {
                id: persisted.assetId,
                name: 'Pixel Diff Heatmap',
                url,
                width,
                height,
                mimeType: 'image/png',
              },
              ...prev,
            ]);
            controllerRef.current?.setAssets(assetRegistryRef.current, textureRegistryRef.current);
            return persisted.assetId;
          }}
          onExportComparison={(payload: BeforeAfterExportPayload) => {
            historyRef.current.recordTransition('Load comparison', docRef.current, payload.doc);
            commitDoc(payload.doc);
            controllerRef.current?.zoomToFit();
            setActiveDrawer(null);
          }}
          presets={presets}
          showcaseStatus={showcaseStatus}
          showcaseProgress={showcaseProgress}
          showcaseError={showcaseError}
          onLaunchShowcase={(config) => void handleLaunchShowcase(config)}
          onCancelShowcase={() => {
            setShowcaseStatus('idle');
            setShowcaseProgress(0);
          }}
          stepSession={stepSession}
          stepThumbnails={stepThumbnails}
          isCapturingStep={isCapturingStep}
          isExportingStep={isExportingStep}
          stepExportProgress={stepExportProgress}
          stepExportError={stepExportError}
          stepExportSuccess={stepExportSuccess}
          onUpdateStepSessionMeta={(patch) => {
            if (patch.title !== undefined) stepCtrlRef.current.setTitle(patch.title);
            if (patch.description !== undefined)
              stepCtrlRef.current.setDescription(patch.description);
          }}
          onCaptureNextStep={() => void handleCaptureNextStep()}
          onAddCurrentCanvasStep={() => void handleAddCurrentCanvasStep()}
          onUpdateStep={(stepId, patch) => stepCtrlRef.current.updateStep(stepId, patch)}
          onReorderStep={(from, to) => stepCtrlRef.current.reorderStep(from, to)}
          onRemoveStep={(stepId) => stepCtrlRef.current.removeStep(stepId)}
          onExportStepGuide={(req) => void handleExportStepGuide(req)}
          onCancelStepExport={() => stepExportAbortRef.current?.abort()}
          brandKits={brandKits}
          activeBrandKitId={activeBrandKitId}
          onChangeBrandKits={(next) => {
            setBrandKits(next);
            const repo = new BrandKitRepository();
            const nextIds = new Set(next.map((k) => k.id));
            void (async () => {
              const existing = await repo.listBrandKits();
              for (const old of existing) {
                if (!nextIds.has(old.id) && !old.builtIn) {
                  await repo.deleteBrandKit(old.id).catch(() => undefined);
                }
              }
              for (const kit of next) await repo.saveBrandKit(kit);
            })().catch(() => {
              toast.push({ title: 'Could not persist Brand Kits', tone: 'error' });
            });
          }}
          onSelectActiveBrandKit={(kit) => setActiveBrandKitId(kit.id)}
          onUploadBrandLogo={async (file): Promise<UploadedBrandLogo | null> => {
            const url = trackUrl(URL.createObjectURL(file));
            try {
              const img = await loadImageElement(url);
              const persisted = await persistAssetWithThumbnail({
                blob: file,
                width: img.naturalWidth,
                height: img.naturalHeight,
                kind: 'logo',
              });
              assetRegistryRef.current[persisted.assetId] = img;
              return {
                label: file.name.replace(/\.[^.]+$/, ''),
                assetId: persisted.assetId,
                assetPath: persisted.assetId,
              };
            } catch {
              releaseUrl(url);
              return null;
            }
          }}
          onApplyBrandKit={(kit: BrandKit) => {
            void (async () => {
              for (const logo of kit.logos) {
                if (assetRegistryRef.current[logo.id]) continue;
                try {
                  const resolved = resolveBrandAssetUrl(logo.assetPath);
                  if (resolved && (resolved.startsWith('/') || resolved.startsWith('data:'))) {
                    assetRegistryRef.current[logo.id] = await loadImageElement(resolved);
                  } else if (logo.assetPath) {
                    const blob = await new AssetRepository().getAssetBlob(logo.assetPath);
                    if (blob) {
                      const u = trackUrl(URL.createObjectURL(blob));
                      assetRegistryRef.current[logo.id] = await loadImageElement(u);
                    }
                  }
                } catch {
                  // Logo missing; apply remaining kit styling cleanly.
                }
              }
              controllerRef.current?.setAssets(
                assetRegistryRef.current,
                textureRegistryRef.current,
              );
              const next = applyBrandKitToDocument(docRef.current, kit);
              historyRef.current.recordTransition(`Apply ${kit.name}`, docRef.current, next);
              commitDoc(next);
              setActiveBrandKitId(kit.id);
              toast.push({ title: `Applied Brand Kit: ${kit.name}`, tone: 'success' });
            })();
          }}
        />
      </div>

      <StudioStatusBar
        zoom={zoom}
        canvasWidth={doc.canvas.width}
        canvasHeight={doc.canvas.height}
        outputFormat={exportFormat}
        distractionFree={distractionFree}
        onZoomIn={() => controllerRef.current?.zoomToPercent(Math.min(1600, zoom * 125))}
        onZoomOut={() => controllerRef.current?.zoomToPercent(Math.max(5, zoom * 80))}
        onZoomFit={() => controllerRef.current?.zoomToFit()}
        onZoomReset={() => controllerRef.current?.zoomToPercent(100)}
        onToggleDistractionFree={() => setDistractionFree((v) => !v)}
        onOpenExport={() => setExportOpen(true)}
      />

      <ExportDialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        defaultFilename={defaultExportName}
        canvasWidth={doc.canvas.width}
        canvasHeight={doc.canvas.height}
        defaultFormat={prefs.defaultExportFormat}
        defaultQuality={Math.round(prefs.defaultExportQuality * 100)}
        defaultScale={prefs.exportScale}
        hasUnsanitizedRedactions={hasUnsanitizedRedactions}
        exporting={exporting}
        progress={exportProgress}
        error={exportError}
        onClearError={() => setExportError(null)}
        onExport={(payload) => void handleRunExport(payload)}
        onCancelExport={() => exportAbortRef.current?.abort()}
      />

      <CommandCenter
        open={commandOpen}
        onClose={() => setCommandOpen(false)}
        context={{ surface: 'studio', hasActiveSelection: selectedIds.length > 0 }}
        recentIds={recentCommandIds}
        onExecute={handleCommandExecute}
      />
    </div>
  );
}

export function StudioApp(): React.ReactElement {
  return (
    <ToastProvider>
      <StudioShell />
    </ToastProvider>
  );
}
