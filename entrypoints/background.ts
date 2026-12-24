import { defineBackground } from 'wxt/utils/define-background';
import {
  blobToDataUrl,
  createMv3CaptureEngine,
  ensureContentScriptReady,
  JobCoordinator,
  OffscreenBridge,
  saveCaptureRecordToLibrary,
  type JobJournalEntry,
} from '@/application/orchestration';
import { mapChromeCommandToActionId } from '@/application/commands';
import { openStudioTab, routeCaptureDestination, runCaptureRecipe } from '@/application/use-cases';
import { detachOrphanSession } from '@/capture/emulation';
import type { CaptureRequest, CaptureResult, Rectangle } from '@/domain/capture';
import type { JobRecord, ProjectRecord } from '@/domain/assets';
import {
  collectAssetIds,
  quickPreviewAnnotationsToLayers,
  STUDIO_DOCUMENT_SCHEMA_VERSION,
  type ImageLayer,
  type StudioDocument,
} from '@/domain/documents';
import { interpolateFilenamePattern } from '@/domain/recipes';
import type {
  ExtensionSettings,
  MessagePayloadMap,
  MessageResponseMap,
} from '@/messaging/contracts';
import { MESSAGE_SENDER_ALLOWLIST, messagePayloadSchemas } from '@/messaging/validation';
import {
  createValidatedMessageListener,
  sendMessage,
  sendTabMessage,
  type RegisteredRoute,
} from '@/messaging/transport';
import {
  assertCapturableUrl,
  checkRestrictedUrl,
  chromeDebuggerAdapter,
  chromeDownloadsAdapter,
  chromeTabsAdapter,
} from '@/platform/chrome';
import { hasPermission, type ManifestPermissionName } from '@/platform/permissions';
import {
  createId,
  createLogger,
  ensureExtension,
  PSNAP_ERROR_CODES,
  PSnapError,
  sanitizeFilename,
} from '@/shared';
import {
  AssetRepository,
  CaptureRepository,
  CollectionRepository,
  PreferencesStore,
  PresetRepository,
  ProjectRepository,
  RecipeRepository,
  ThumbnailRepository,
} from '@/storage/repositories';

const LAST_ACTIVE_TAB_KEY = 'psnap_last_active_tab';

interface LastActiveTabRecord {
  tabId: number;
  url?: string;
  title?: string;
  updatedAt: number;
}

async function saveLastActiveTab(record: Omit<LastActiveTabRecord, 'updatedAt'>): Promise<void> {
  const payload: LastActiveTabRecord = {
    tabId: record.tabId,
    url: record.url,
    title: record.title,
    updatedAt: Date.now(),
  };
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.session) {
      await chrome.storage.session.set({ [LAST_ACTIVE_TAB_KEY]: payload });
      return;
    }
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      await chrome.storage.local.set({ [LAST_ACTIVE_TAB_KEY]: payload });
    }
  } catch {
    // Non-fatal metadata hint; ignore storage errors.
  }
}

async function readLastActiveTab(): Promise<LastActiveTabRecord | null> {
  try {
    const area =
      typeof chrome !== 'undefined'
        ? (chrome.storage?.session ?? chrome.storage?.local)
        : undefined;
    if (!area) return null;
    const data = await area.get(LAST_ACTIVE_TAB_KEY);
    const raw = data[LAST_ACTIVE_TAB_KEY] as LastActiveTabRecord | undefined;
    return raw && typeof raw.tabId === 'number' ? raw : null;
  } catch {
    return null;
  }
}

function assertIfUrlVisible(url: string | undefined, allowVisibleOnlyPdf = false): void {
  // Under MV3 `activeTab`-only, Chrome masks `tab.url` as `undefined` until granted;
  // only reject URLs that are actually visible and known to be restricted.
  if (url !== undefined && url.trim().length > 0) {
    assertCapturableUrl(url, { allowVisibleOnlyPdf });
  }
}

function toActiveTabPermissionError(err: unknown): PSnapError {
  const msg = err instanceof Error ? err.message : String(err);
  if (/activetab|cannot access|missing host permission|extensions gallery|permission/i.test(msg)) {
    return new PSnapError({
      code: PSNAP_ERROR_CODES.PERMISSION_DENIED,
      message:
        'Click the P-Snap toolbar icon on that website tab first to grant activeTab access, then retry.',
      recoverable: true,
      cause: err,
    });
  }
  return err instanceof PSnapError
    ? err
    : new PSnapError({
        code: PSNAP_ERROR_CODES.CAPTURE_FAILED,
        message: msg || 'Failed to access target tab.',
        recoverable: true,
        cause: err,
      });
}

function toJobRecord(entry: JobJournalEntry): JobRecord {
  const isTerminal =
    entry.status === 'completed' ||
    entry.status === 'failed' ||
    entry.status === 'cancelled' ||
    entry.status === 'interrupted';
  return {
    id: entry.id,
    request: {
      id: entry.id,
      tabId: entry.tabId,
      mode: entry.mode,
      destination: 'studio',
    },
    status: entry.status,
    phase: entry.phase,
    percent: entry.percent,
    ownerTabId: entry.tabId,
    warnings: [],
    ...(entry.errorCode || entry.errorMessage
      ? {
          error: {
            code: entry.errorCode ?? PSNAP_ERROR_CODES.CAPTURE_FAILED,
            message: entry.errorMessage ?? 'Capture job failed.',
            recoverable: true,
          },
        }
      : {}),
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    ...(isTerminal ? { completedAt: entry.updatedAt } : {}),
  };
}

function shouldDispatchDetached(request: CaptureRequest): boolean {
  if (request.delayMs && request.delayMs > 0) return true;
  if (
    request.mode === 'full-page' ||
    request.mode === 'responsive' ||
    request.mode === 'custom-viewport'
  ) {
    return true;
  }
  return (
    (request.mode === 'region' && !request.region) ||
    (request.mode === 'multi-region' && !request.regions?.length) ||
    (request.mode === 'element' && !request.elementSelector) ||
    (request.mode === 'container' && !request.container?.selector)
  );
}

interface OverlayRegionResult {
  rect: Rectangle;
}
interface OverlayMultiRegionResult {
  regions: Rectangle[];
}
interface OverlayElementResult {
  selector: string;
}

export default defineBackground(() => {
  const logger = createLogger('background');
  const offscreenBridge = new OffscreenBridge();
  const prefsStore = new PreferencesStore();
  const assetsRepo = new AssetRepository();
  const thumbnailsRepo = new ThumbnailRepository();
  const capturesRepo = new CaptureRepository();
  const projectsRepo = new ProjectRepository();
  const collectionsRepo = new CollectionRepository();
  const presetsRepo = new PresetRepository();
  const recipesRepo = new RecipeRepository();

  const coordinator = new JobCoordinator({
    onOrphanCleanup: async (entry) => {
      if (entry.usesDebugger) {
        await detachOrphanSession(entry.tabId).catch(() => undefined);
        await chromeDebuggerAdapter.detach(entry.tabId).catch(() => undefined);
      }
    },
    onWarning: (jobId, warning) => {
      logger.warn('Capture job warning', { jobId, code: warning.code });
    },
  });

  // Startup recovery: detach orphaned debugger sessions & mark interrupted journal jobs.
  // Jobs await `recoveryPromise` so startup cleanup never races an active capture.
  const recoveryPromise = (async () => {
    const detached = await chromeDebuggerAdapter.detachAllAttached();
    const recovered = await coordinator.recoverInterruptedJobs();
    if (detached > 0 || recovered.length > 0) {
      logger.info('Startup recovery completed', {
        detachedDebuggers: detached,
        interruptedJobs: recovered.length,
      });
    }
  })().catch((err) => {
    logger.warn('Startup recovery failed', { err });
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    if (coordinator.cancelTab(tabId, 'Tab was closed during capture.')) {
      logger.info('Cancelled active job for closed tab', { tabId });
    }
    void detachOrphanSession(tabId);
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.status === 'loading' && coordinator.isTabLocked(tabId)) {
      coordinator.cancelTab(tabId, 'Tab navigated away during capture.');
      void detachOrphanSession(tabId);
      logger.info('Cancelled active job on tab navigation', { tabId });
    }
  });

  if (chrome.debugger?.onDetach) {
    chrome.debugger.onDetach.addListener((source, reason) => {
      if (typeof source.tabId === 'number') {
        coordinator.cancelTab(source.tabId, `Debugger detached (${reason}).`);
        void detachOrphanSession(source.tabId);
        logger.info('Debugger detached', { tabId: source.tabId, reason });
      }
    });
  }

  async function resolveCapturableTabId(preferredTabId: number): Promise<number> {
    const preferred = await chromeTabsAdapter.getTab(preferredTabId);
    if (preferred) {
      if (preferred.url === undefined || !checkRestrictedUrl(preferred.url).restricted) {
        return preferred.id;
      }
    }

    const lastActive = await readLastActiveTab();
    if (lastActive) {
      const remembered = await chromeTabsAdapter.getTab(lastActive.tabId);
      if (
        remembered &&
        (remembered.url === undefined || !checkRestrictedUrl(remembered.url).restricted)
      ) {
        return remembered.id;
      }
    }

    const tabs = await chrome.tabs.query({ windowType: 'normal' });
    const withVisibleUrl = tabs
      .filter(
        (t) =>
          typeof t.id === 'number' && t.url !== undefined && !checkRestrictedUrl(t.url).restricted,
      )
      .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
    if (withVisibleUrl && typeof withVisibleUrl.id === 'number') {
      return withVisibleUrl.id;
    }

    const nonExtension = tabs
      .filter(
        (t) =>
          typeof t.id === 'number' &&
          (t.url === undefined || !t.url.startsWith('chrome-extension://')),
      )
      .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
    if (nonExtension && typeof nonExtension.id === 'number') {
      return nonExtension.id;
    }

    throw new PSnapError({
      code: PSNAP_ERROR_CODES.RESTRICTED_PAGE,
      message: 'Open a regular http:// or https:// webpage tab first to run this action.',
      recoverable: true,
    });
  }

  async function ensureInjectedOrExplain(tabId: number): Promise<void> {
    try {
      await ensureContentScriptReady(tabId);
    } catch (err) {
      throw toActiveTabPermissionError(err);
    }
  }

  async function resolveInteractiveSelection(
    request: CaptureRequest,
    windowId: number,
  ): Promise<CaptureRequest | null> {
    if (request.mode === 'region' && !request.region) {
      await ensureContentScriptReady(request.tabId);
      const sourceDataUrl = await coordinator.rateLimiter
        .schedule(() => chromeTabsAdapter.captureVisibleTab(windowId, { format: 'png' }))
        .catch(() => undefined);
      const picked = await sendTabMessage<
        { sourceDataUrl?: string; showRulers: boolean; showCrosshairs: boolean },
        OverlayRegionResult | null
      >(request.tabId, 'overlay.selectRegion', {
        sourceDataUrl,
        showRulers: true,
        showCrosshairs: true,
      });
      if (!picked?.rect) return null;
      return { ...request, region: picked.rect };
    }
    if (request.mode === 'multi-region' && !request.regions?.length) {
      await ensureContentScriptReady(request.tabId);
      const picked = await sendTabMessage<Record<string, never>, OverlayMultiRegionResult | null>(
        request.tabId,
        'overlay.selectMultiRegion',
        {},
      );
      if (!picked?.regions?.length) return null;
      return { ...request, regions: picked.regions };
    }
    if (request.mode === 'element' && !request.elementSelector) {
      await ensureContentScriptReady(request.tabId);
      const picked = await sendTabMessage<
        { scrollIntoViewOnPick: boolean },
        OverlayElementResult | null
      >(request.tabId, 'overlay.pickElement', { scrollIntoViewOnPick: true });
      if (!picked?.selector) return null;
      return { ...request, elementSelector: picked.selector };
    }
    if (request.mode === 'container' && !request.container?.selector) {
      await ensureContentScriptReady(request.tabId);
      const picked = await sendTabMessage<Record<string, never>, OverlayElementResult | null>(
        request.tabId,
        'overlay.pickContainer',
        {},
      );
      if (!picked?.selector) return null;
      return {
        ...request,
        container: { ...(request.container ?? {}), selector: picked.selector },
      };
    }
    return request;
  }

  async function copyDataUrlViaOffscreen(
    dataUrl: string,
  ): Promise<{ copied: boolean; error?: string }> {
    if (!/^data:image\/png;base64,/i.test(dataUrl)) {
      return { copied: false, error: 'Clipboard write requires a PNG data URL.' };
    }
    try {
      return await offscreenBridge.withDocument(
        () =>
          sendMessage<
            MessagePayloadMap['offscreen:clipboard'],
            MessageResponseMap['offscreen:clipboard']
          >('offscreen:clipboard', { dataUrl }),
        { closeWhenIdle: true },
      );
    } catch (err) {
      return {
        copied: false,
        error: err instanceof Error ? err.message : 'Offscreen clipboard write failed.',
      };
    }
  }

  async function runManagedCapture(
    incomingRequest: CaptureRequest,
  ): Promise<MessageResponseMap['capture:start']> {
    await recoveryPromise;
    const tab = await chromeTabsAdapter.getTab(incomingRequest.tabId);
    if (!tab) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.TAB_NOT_FOUND,
        message: 'Target tab could not be found.',
        recoverable: false,
      });
    }
    assertIfUrlVisible(tab.url, incomingRequest.mode === 'viewport');
    // Dismiss any lingering Quick Preview card before starting a new capture on the same tab.
    await sendTabMessage(incomingRequest.tabId, 'overlay.hideQuickPreview', {}).catch(
      () => undefined,
    );

    const jobId = incomingRequest.id || createId('job');
    let cancelledInSelection = false;
    let captureResult: CaptureResult | undefined;
    const prefs = await prefsStore.get();

    await coordinator.runJob(
      { id: jobId, tabId: incomingRequest.tabId, mode: incomingRequest.mode },
      async (job) => {
        const needsSelection =
          (incomingRequest.mode === 'region' && !incomingRequest.region) ||
          (incomingRequest.mode === 'multi-region' && !incomingRequest.regions?.length) ||
          (incomingRequest.mode === 'element' && !incomingRequest.elementSelector) ||
          (incomingRequest.mode === 'container' && !incomingRequest.container?.selector);

        let resolvedRequest = incomingRequest;
        if (needsSelection) {
          await job.transition('selecting', 'selecting', 15);
          const selected = await resolveInteractiveSelection(incomingRequest, tab.windowId);
          if (!selected) {
            cancelledInSelection = true;
            return;
          }
          resolvedRequest = selected;
        }

        if (resolvedRequest.mode === 'custom-viewport' || resolvedRequest.mode === 'responsive') {
          await job.setUsesDebugger(true);
        }

        await job.transition('capturing', 'capturing', 35);
        const persistedBlobs = new Map<string, Blob>();
        let primaryThumbnailId: string | undefined;

        const engine = createMv3CaptureEngine({
          rateLimiter: coordinator.rateLimiter,
          assetsRepo,
          thumbnailsRepo,
          onAssetPersisted: (assetId, blob, thumbId) => {
            persistedBlobs.set(assetId, blob);
            if (!primaryThumbnailId && thumbId) {
              primaryThumbnailId = thumbId;
            }
          },
          onExternalDebuggerDetach: (detachedTabId, reason) => {
            coordinator.cancelTab(detachedTabId, `Debugger detached (${reason}).`);
          },
        });

        const result = await engine.execute(resolvedRequest, job.signal);
        captureResult = result;

        if (job.getStatus() === 'capturing') {
          await job.transition('processing', 'processing', 80);
        }
        await job.transition('persisting', 'persisting', 90);
        await saveCaptureRecordToLibrary({
          result,
          mode: resolvedRequest.mode,
          thumbnailId: primaryThumbnailId,
          capturesRepo,
        });

        const shouldAutoCopy = resolvedRequest.autoCopy ?? prefs.autoCopyToClipboard ?? true;
        const primaryAssetId = result.assetIds[0];
        const primaryBlob = primaryAssetId
          ? (persistedBlobs.get(primaryAssetId) ??
            (await assetsRepo.getAssetBlob(primaryAssetId)) ??
            null)
          : null;

        // Best-effort auto-copy to clipboard via offscreen document (when enabled and not handled by clipboard destination).
        let copiedToClipboard = false;
        if (shouldAutoCopy && primaryBlob && resolvedRequest.destination !== 'clipboard') {
          const autoCopyDataUrl = await blobToDataUrl(primaryBlob);
          const copyRes = await copyDataUrlViaOffscreen(autoCopyDataUrl);
          copiedToClipboard = copyRes.copied;
        }
        captureResult = { ...result, copiedToClipboard };

        const isMultiCapture =
          (resolvedRequest.mode === 'responsive' || resolvedRequest.mode === 'multi-region') &&
          result.assetIds.length > 1;

        await routeCaptureDestination(resolvedRequest.destination, captureResult, {
          filenamePattern: prefs.defaultFilenamePattern,
          format: prefs.defaultExportFormat,
          showcase: resolvedRequest.mode === 'responsive' && isMultiCapture,
          captureIds: isMultiCapture ? [result.captureId] : undefined,
          sourceTabId: resolvedRequest.tabId,
          copiedToClipboard,
          getAssetBlob: async (assetId) =>
            persistedBlobs.get(assetId) ?? (await assetsRepo.getAssetBlob(assetId)) ?? null,
          showPreview: async ({
            result: previewResult,
            assetId,
            blob,
            filename,
            copiedToClipboard: copied,
          }) => {
            await ensureInjectedOrExplain(resolvedRequest.tabId);
            const dataUrl = await blobToDataUrl(blob);
            await sendTabMessage(resolvedRequest.tabId, 'overlay.showQuickPreview', {
              captureId: previewResult.captureId,
              assetId,
              sourceDataUrl: dataUrl,
              width: previewResult.pixelDimensions.width,
              height: previewResult.pixelDimensions.height,
              sourceTitle: previewResult.sourceTitle,
              sourceUrl: previewResult.sourceUrl,
              autoCopy: shouldAutoCopy,
              copiedToClipboard: copied,
              filename,
            });
          },
          writeClipboardPng: async (blob) => {
            const dataUrl = await blobToDataUrl(blob);
            const resp = await copyDataUrlViaOffscreen(dataUrl);
            if (!resp.copied) {
              throw new Error(resp.error ?? 'Offscreen clipboard write failed.');
            }
            copiedToClipboard = true;
            if (captureResult) {
              captureResult = { ...captureResult, copiedToClipboard: true };
            }
          },
        }).catch((err) => {
          logger.warn('Destination routing failed', { err });
        });
      },
    );

    if (cancelledInSelection || !captureResult) {
      return { jobId, status: 'cancelled' };
    }
    await saveLastActiveTab({
      tabId: incomingRequest.tabId,
      url: captureResult.sourceUrl ?? tab.url,
      title: captureResult.sourceTitle ?? tab.title,
    });
    return {
      jobId,
      status: 'completed',
      captureId: captureResult.captureId,
      result: captureResult,
    };
  }

  // `offscreen:*` routes are handled exclusively by `entrypoints/offscreen/main.ts`
  // so MV3 never lets the service worker shadow the offscreen document's response.
  const routes = new Map<string, RegisteredRoute>([
    [
      'capture:start',
      {
        schema: messagePayloadSchemas['capture:start'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['capture:start'] },
        handler: async (rawPayload): Promise<MessageResponseMap['capture:start']> => {
          const { request } = rawPayload as MessagePayloadMap['capture:start'];
          await recoveryPromise;
          const tab = await chromeTabsAdapter.getTab(request.tabId);
          if (!tab) {
            throw new PSnapError({
              code: PSNAP_ERROR_CODES.TAB_NOT_FOUND,
              message: 'Target tab could not be found.',
              recoverable: false,
            });
          }
          assertIfUrlVisible(tab.url, request.mode === 'viewport');

          if (shouldDispatchDetached(request)) {
            const jobId = request.id || createId('job');
            void runManagedCapture({ ...request, id: jobId }).catch((err) => {
              logger.warn('Detached capture job failed', { jobId, mode: request.mode, err });
            });
            return { jobId, status: 'preparing', captureId: jobId };
          }
          return runManagedCapture(request);
        },
      },
    ],
    [
      'capture:cancel',
      {
        schema: messagePayloadSchemas['capture:cancel'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['capture:cancel'] },
        handler: (rawPayload): MessageResponseMap['capture:cancel'] => {
          const payload = rawPayload as MessagePayloadMap['capture:cancel'];
          return {
            jobId: payload.jobId,
            cancelled: coordinator.cancel(payload.jobId, payload.reason),
          };
        },
      },
    ],
    [
      'capture:status',
      {
        schema: messagePayloadSchemas['capture:status'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['capture:status'] },
        handler: async (rawPayload): Promise<MessageResponseMap['capture:status']> => {
          const payload = rawPayload as MessagePayloadMap['capture:status'];
          const journal = await coordinator.getJournal();
          const filtered = journal.filter((entry) => {
            if (payload.jobId && entry.id !== payload.jobId) return false;
            if (payload.tabId !== undefined && entry.tabId !== payload.tabId) return false;
            return true;
          });
          return { jobs: filtered.map(toJobRecord) };
        },
      },
    ],
    [
      'overlay:select',
      {
        schema: messagePayloadSchemas['overlay:select'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['overlay:select'] },
        handler: (rawPayload): MessageResponseMap['overlay:select'] => {
          const payload = rawPayload as MessagePayloadMap['overlay:select'];
          return { accepted: true, jobId: payload.jobId };
        },
      },
    ],
    [
      'overlay:pick-element',
      {
        schema: messagePayloadSchemas['overlay:pick-element'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['overlay:pick-element'] },
        handler: (rawPayload): MessageResponseMap['overlay:pick-element'] => {
          const payload = rawPayload as MessagePayloadMap['overlay:pick-element'];
          return { accepted: true, jobId: payload.jobId };
        },
      },
    ],
    [
      'overlay:clean-capture',
      {
        schema: messagePayloadSchemas['overlay:clean-capture'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['overlay:clean-capture'] },
        handler: async (rawPayload): Promise<MessageResponseMap['overlay:clean-capture']> => {
          const payload = rawPayload as MessagePayloadMap['overlay:clean-capture'];
          const active = await chromeTabsAdapter.getActiveTab();
          if (active && !checkRestrictedUrl(active.url).restricted) {
            await ensureContentScriptReady(active.id);
            await sendTabMessage(active.id, 'cleanCapture.apply', {
              hiddenSelectors: payload.hiddenSelectors,
              freezeAnimations: payload.freezeAnimations,
            }).catch(() => undefined);
          }
          return { appliedCount: payload.hiddenSelectors.length, jobId: payload.jobId };
        },
      },
    ],
    [
      'overlay:cancel',
      {
        schema: messagePayloadSchemas['overlay:cancel'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['overlay:cancel'] },
        handler: async (rawPayload): Promise<MessageResponseMap['overlay:cancel']> => {
          const payload = rawPayload as MessagePayloadMap['overlay:cancel'];
          const active = await chromeTabsAdapter.getActiveTab();
          if (active && !checkRestrictedUrl(active.url).restricted) {
            await sendTabMessage(active.id, 'overlay.cancel', {}).catch(() => undefined);
          }
          return {
            cancelled: coordinator.cancel(payload.jobId, payload.reason),
            jobId: payload.jobId,
          };
        },
      },
    ],
    [
      'preview:copy',
      {
        schema: messagePayloadSchemas['preview:copy'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['preview:copy'] },
        handler: async (rawPayload): Promise<MessageResponseMap['preview:copy']> => {
          const payload = rawPayload as MessagePayloadMap['preview:copy'];
          return copyDataUrlViaOffscreen(payload.dataUrl);
        },
      },
    ],
    [
      'preview:download',
      {
        schema: messagePayloadSchemas['preview:download'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['preview:download'] },
        handler: async (rawPayload): Promise<MessageResponseMap['preview:download']> => {
          const payload = rawPayload as MessagePayloadMap['preview:download'];
          if (!/^data:image\/(?:png|jpeg|webp);base64,/i.test(payload.dataUrl)) {
            throw new PSnapError({
              code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
              message: 'Preview download requires a PNG, JPEG, or WebP data URL.',
              recoverable: false,
            });
          }
          const prefs = await prefsStore.get();
          const capture = await capturesRepo.getCapture(payload.captureId);
          const rawName = payload.filename?.trim()
            ? sanitizeFilename(payload.filename.trim())
            : interpolateFilenamePattern(
                prefs.defaultFilenamePattern,
                {
                  url: capture?.sourceUrl,
                  width: capture?.pixelDimensions.width,
                  height: capture?.pixelDimensions.height,
                  mode: capture?.mode ?? 'viewport',
                  title: capture?.title,
                },
                'png',
              );
          const filename = ensureExtension(rawName, 'png');
          const downloadId = await chromeDownloadsAdapter.download({
            url: payload.dataUrl,
            filename,
            saveAs: false,
          });
          return { downloadId, filename };
        },
      },
    ],
    [
      'preview:open-studio',
      {
        schema: messagePayloadSchemas['preview:open-studio'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['preview:open-studio'] },
        handler: async (rawPayload, meta): Promise<MessageResponseMap['preview:open-studio']> => {
          const payload = rawPayload as MessagePayloadMap['preview:open-studio'];
          const [capture, asset] = await Promise.all([
            capturesRepo.getCapture(payload.captureId),
            assetsRepo.getAsset(payload.assetId),
          ]);
          const naturalWidth = Math.max(1, asset?.width ?? capture?.pixelDimensions.width ?? 1280);
          const naturalHeight = Math.max(
            1,
            asset?.height ?? capture?.pixelDimensions.height ?? 720,
          );
          const cssWidth = Math.max(1, capture?.cssDimensions.width ?? naturalWidth);
          const cssHeight = Math.max(1, capture?.cssDimensions.height ?? naturalHeight);
          const imageTransform = {
            x: 0,
            y: 0,
            width: cssWidth,
            height: cssHeight,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
          };
          const baseImageLayer: ImageLayer = {
            id: createId('layer'),
            type: 'image',
            name: capture?.title || 'Screenshot',
            visible: true,
            locked: false,
            opacity: 1,
            transform: imageTransform,
            assetId: payload.assetId,
            fit: 'contain',
          };
          const annotationLayers = quickPreviewAnnotationsToLayers(
            payload.annotations,
            imageTransform,
            { width: naturalWidth, height: naturalHeight },
          );
          const now = Date.now();
          const projectId = createId('proj');
          const documentId = createId('doc');
          const doc: StudioDocument = {
            schemaVersion: STUDIO_DOCUMENT_SCHEMA_VERSION,
            id: documentId,
            name: capture?.title || 'Quick Preview Capture',
            canvas: {
              width: cssWidth,
              height: cssHeight,
              background: { type: 'solid', color: '#050507' },
            },
            layers: [baseImageLayer, ...annotationLayers],
            createdAt: now,
            updatedAt: now,
            revision: 1,
          };
          const record: ProjectRecord = {
            id: projectId,
            name: doc.name,
            documentId,
            ...(capture?.thumbnailId ? { thumbnailId: capture.thumbnailId } : {}),
            assetIds: [payload.assetId],
            tags: [],
            favorite: false,
            createdAt: now,
            updatedAt: now,
            revision: 1,
          };
          await projectsRepo.createProject(record, doc);
          const sourceTabId = meta.sender.tabId ?? payload.sourceTabId;
          const tab = await openStudioTab({ projectId, sourceTabId });
          return {
            projectId,
            tabId: tab.id,
            url: tab.url ?? chrome.runtime.getURL(`studio.html?projectId=${projectId}`),
          };
        },
      },
    ],
    [
      'studio:open',
      {
        schema: messagePayloadSchemas['studio:open'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['studio:open'] },
        handler: async (rawPayload): Promise<MessageResponseMap['studio:open']> => {
          const payload = rawPayload as MessagePayloadMap['studio:open'];
          const tab = await openStudioTab({
            projectId: payload.projectId,
            captureId: payload.captureId,
          });
          return { tabId: tab.id, url: tab.url ?? chrome.runtime.getURL('studio.html') };
        },
      },
    ],
    [
      'studio:save',
      {
        schema: messagePayloadSchemas['studio:save'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['studio:save'] },
        handler: async (rawPayload): Promise<MessageResponseMap['studio:save']> => {
          const payload = rawPayload as MessagePayloadMap['studio:save'];
          const id = payload.projectId ?? payload.document.id;
          const now = Date.now();
          const record: ProjectRecord = {
            id,
            name: payload.document.name,
            documentId: payload.document.id,
            ...(payload.thumbnailAssetId ? { thumbnailId: payload.thumbnailAssetId } : {}),
            assetIds: collectAssetIds(payload.document),
            tags: [],
            favorite: false,
            createdAt: payload.document.createdAt || now,
            updatedAt: now,
            revision: payload.document.revision,
          };
          const saved = await projectsRepo.saveProject(record, payload.document, {
            preserveExistingMetadata: true,
          });
          return { project: saved.project };
        },
      },
    ],
    [
      'library:query',
      {
        schema: messagePayloadSchemas['library:query'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['library:query'] },
        handler: async (rawPayload): Promise<MessageResponseMap['library:query']> => {
          const payload = rawPayload as MessagePayloadMap['library:query'];
          const favoriteOnly = payload.tab === 'favorites' ? true : undefined;
          const [captures, projects, collections] = await Promise.all([
            capturesRepo.query({
              search: payload.search,
              domain: payload.domain,
              mode: payload.mode,
              favorite: favoriteOnly,
              limit: payload.limit,
              offset: payload.offset,
            }),
            projectsRepo.listProjects({
              search: payload.search,
              favorite: favoriteOnly,
              limit: payload.limit,
              offset: payload.offset,
            }),
            collectionsRepo.listCollections(),
          ]);
          const totalCount =
            payload.tab === 'projects'
              ? projects.length
              : payload.tab === 'collections'
                ? collections.length
                : captures.length;
          return { captures, projects, collections, totalCount };
        },
      },
    ],
    [
      'privacy:scan',
      {
        schema: messagePayloadSchemas['privacy:scan'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['privacy:scan'] },
        handler: async (rawPayload): Promise<MessageResponseMap['privacy:scan']> => {
          const payload = rawPayload as MessagePayloadMap['privacy:scan'];
          const targetTabId = await resolveCapturableTabId(payload.tabId);
          const tab = await chromeTabsAdapter.getTab(targetTabId);
          assertIfUrlVisible(tab?.url);
          await ensureInjectedOrExplain(targetTabId);
          const res = await sendTabMessage<
            MessagePayloadMap['privacy:scan'],
            MessageResponseMap['privacy:scan']
          >(targetTabId, 'privacy:scan', { ...payload, tabId: targetTabId });
          await saveLastActiveTab({ tabId: targetTabId, url: tab?.url, title: tab?.title });
          return res;
        },
      },
    ],
    [
      'devlens:inspect',
      {
        schema: messagePayloadSchemas['devlens:inspect'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['devlens:inspect'] },
        handler: async (rawPayload): Promise<MessageResponseMap['devlens:inspect']> => {
          const payload = rawPayload as MessagePayloadMap['devlens:inspect'];
          const targetTabId = await resolveCapturableTabId(payload.tabId);
          const tab = await chromeTabsAdapter.getTab(targetTabId);
          assertIfUrlVisible(tab?.url);
          await ensureInjectedOrExplain(targetTabId);
          const res = await sendTabMessage<
            MessagePayloadMap['devlens:inspect'],
            MessageResponseMap['devlens:inspect']
          >(targetTabId, 'devlens:inspect', { ...payload, tabId: targetTabId });
          await saveLastActiveTab({ tabId: targetTabId, url: tab?.url, title: tab?.title });
          return res;
        },
      },
    ],
    [
      'recipe:run',
      {
        schema: messagePayloadSchemas['recipe:run'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['recipe:run'] },
        handler: async (rawPayload): Promise<MessageResponseMap['recipe:run']> => {
          const payload = rawPayload as MessagePayloadMap['recipe:run'];
          const recipe = await recipesRepo.getRecipe(payload.recipeId);
          if (!recipe) {
            throw new PSnapError({
              code: PSNAP_ERROR_CODES.NOT_FOUND,
              message: `Recipe "${payload.recipeId}" was not found.`,
              recoverable: false,
            });
          }
          const targetTabId = await resolveCapturableTabId(payload.tabId);
          await ensureInjectedOrExplain(targetTabId);
          const targetTab = await chromeTabsAdapter.getTab(targetTabId);
          // Activate the target webpage tab so captureVisibleTab captures the intended tab, not Library.
          if (targetTab && typeof chrome !== 'undefined' && chrome.tabs?.update) {
            await chrome.tabs.update(targetTabId, { active: true }).catch(() => undefined);
            if (typeof targetTab.windowId === 'number' && chrome.windows?.update) {
              await chrome.windows
                .update(targetTab.windowId, { focused: true })
                .catch(() => undefined);
            }
            await new Promise<void>((resolve) => setTimeout(resolve, 150));
          }
          const preset = recipe.capture.viewportPresetId
            ? await presetsRepo.getPreset(recipe.capture.viewportPresetId)
            : undefined;
          const jobId = createId('job');
          const runOutcome = await runCaptureRecipe({
            recipe,
            tabId: targetTabId,
            userInitiated: true,
            hooks: {
              getPageUrl: async (tId) => (await chromeTabsAdapter.getTab(tId))?.url,
              applyPageAdjustments: async (tId, adjustments) => {
                await ensureInjectedOrExplain(tId);
                const applied = await sendTabMessage<
                  { hiddenSelectors: string[]; freezeAnimations: boolean },
                  { token?: string }
                >(tId, 'content.applyCleanCapture', adjustments);
                return {
                  restore: async () => {
                    await sendTabMessage(tId, 'content.restorePage', {
                      token: applied?.token,
                    }).catch(() => undefined);
                  },
                };
              },
              detachDebugger: async (tId) => {
                await detachOrphanSession(tId).catch(() => undefined);
                await chromeDebuggerAdapter.detach(tId).catch(() => undefined);
              },
              executeCapture: async (params) => {
                const outcome = await runManagedCapture({
                  id: jobId,
                  tabId: params.tabId,
                  mode: params.mode,
                  viewport: preset ? { width: preset.width, height: preset.height } : undefined,
                  deviceScaleFactor: params.scaleFactor,
                  delayMs: params.delayMs,
                  destination: 'studio',
                });
                if (!outcome.result) {
                  throw new PSnapError({
                    code: PSNAP_ERROR_CODES.CAPTURE_CANCELLED,
                    message: 'Recipe capture was cancelled.',
                    recoverable: true,
                  });
                }
                return outcome.result;
              },
            },
          });
          await saveLastActiveTab({
            tabId: targetTabId,
            url: runOutcome.captureResult.sourceUrl,
            title: runOutcome.captureResult.sourceTitle,
          });
          return {
            jobId,
            status: runOutcome.captureResult.assetIds.length > 0 ? 'completed' : 'failed',
          };
        },
      },
    ],
    [
      'permission:check',
      {
        schema: messagePayloadSchemas['permission:check'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['permission:check'] },
        handler: async (rawPayload): Promise<MessageResponseMap['permission:check']> => {
          const payload = rawPayload as MessagePayloadMap['permission:check'];
          const granted: Record<string, boolean> = {};
          for (const perm of payload.permissions) {
            granted[perm] = await hasPermission(perm as ManifestPermissionName);
          }
          return { granted };
        },
      },
    ],
    [
      'settings:get',
      {
        schema: messagePayloadSchemas['settings:get'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['settings:get'] },
        handler: async (rawPayload): Promise<MessageResponseMap['settings:get']> => {
          const payload = rawPayload as MessagePayloadMap['settings:get'];
          const all = await prefsStore.get();
          if (!payload.keys || payload.keys.length === 0) {
            return { settings: all };
          }
          const picked: Partial<ExtensionSettings> = {};
          for (const key of payload.keys) {
            Object.assign(picked, { [key]: all[key] });
          }
          return { settings: picked };
        },
      },
    ],
    [
      'settings:set',
      {
        schema: messagePayloadSchemas['settings:set'],
        policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['settings:set'] },
        handler: async (rawPayload): Promise<MessageResponseMap['settings:set']> => {
          const payload = rawPayload as MessagePayloadMap['settings:set'];
          const next = await prefsStore.set(payload.patch);
          return { settings: next };
        },
      },
    ],
  ]);

  chrome.runtime.onMessage.addListener(createValidatedMessageListener(routes));

  chrome.commands.onCommand.addListener((commandName) => {
    void (async () => {
      try {
        const actionId = mapChromeCommandToActionId(commandName);
        if (actionId === 'nav.studio') {
          await openStudioTab();
          return;
        }
        const tab = await chromeTabsAdapter.getActiveTab();
        if (!tab) return;

        const mode =
          actionId === 'capture.visible'
            ? 'viewport'
            : actionId === 'capture.region'
              ? 'region'
              : actionId === 'capture.full-page'
                ? 'full-page'
                : null;
        if (!mode) return;

        assertIfUrlVisible(tab.url, mode === 'viewport');
        const prefs = await prefsStore.get();
        await runManagedCapture({
          id: createId('job'),
          tabId: tab.id,
          mode,
          autoCopy: prefs.autoCopyToClipboard ?? true,
          destination: prefs.preferredCaptureDestination ?? 'preview',
        });
      } catch (err) {
        logger.warn('Shortcut command failed', { commandName, err });
      }
    })();
  });

  logger.info('P-Snap MV3 background service worker initialized');
});
