import { CleanupManager } from '@/capture/cleanup';
import {
  applyCleanCapture,
  captureScrollTreeSnapshot,
  CleanCaptureController,
  collectPrivacyScanInput,
  discoverScrollContainers,
  ElementPicker,
  extractElementStyles,
  getContainerInfoBySelector,
  getElementInfoBySelector,
  getPageMetrics,
  MultiRegionSelector,
  QuickPreviewOverlay,
  restoreScrollTreeSnapshot,
  runCountdownHud,
  ScrollContainerFinder,
  scrollContainerToPosition,
  scrollElementIntoViewBySelector,
  scrollPageTo,
  setFixedElementsHidden,
  ShadowOverlay,
  waitForPageSettle,
  type AspectRatioLock,
  type ScrollTreeSnapshot,
} from '@/capture/selection';
import { scanForPrivacyCandidates } from '@/features/privacy-shield/PiiScanner';
import type {
  CustomPrivacyPattern,
  PrivacyCandidate,
  PrivacyCategory,
} from '@/features/privacy-shield/types';
import type { PrivacyFinding, PrivacyFindingKind } from '@/messaging/contracts';
import {
  buildErrorResponse,
  buildSuccessResponse,
  PROTOCOL_VERSION,
  sendMessage,
  type TransportEnvelope,
  type TransportResponse,
} from '@/messaging/transport';
import { createId, PSNAP_ERROR_CODES, PSnapError } from '@/shared';

const READY_FLAG = '__PSNAP_CONTENT_SCRIPT_READY__';

const KNOWN_MESSAGE_TYPES = new Set<string>([
  'content.ping',
  'ping',
  'overlay:start',
  'overlay.selectRegion',
  'overlay.selectMultiRegion',
  'overlay.pickElement',
  'overlay.pickContainer',
  'overlay.cleanCapture',
  'overlay.countdown',
  'overlay.showQuickPreview',
  'overlay.hideQuickPreview',
  'overlay.hide',
  'content.hideOverlay',
  'overlay.restore',
  'content.restoreOverlay',
  'overlay.cancel',
  'content.getPageMetrics',
  'scroll.getMetrics',
  'content.waitForPageSettle',
  'content.scrollTo',
  'scroll.scrollTo',
  'content.getElementInfo',
  'content.scrollElementIntoView',
  'scroll.findContainers',
  'content.getContainerInfo',
  'content.scrollContainerTo',
  'content.saveScrollTree',
  'content.restoreScrollTree',
  'content.setFixedElementsHidden',
  'cleanCapture.apply',
  'content.applyCleanCapture',
  'cleanCapture.restore',
  'content.restorePage',
  'cleanup.run',
  'developerLens.inspect',
  'devlens:inspect',
  'privacy.scanDom',
  'privacy:scan',
]);

function mapCategoryToFindingKind(category: PrivacyCategory): PrivacyFindingKind {
  switch (category) {
    case 'email':
      return 'email';
    case 'phone':
      return 'phone';
    case 'card':
      return 'payment-card';
    case 'ipv4':
    case 'ipv6':
      return 'ip-address';
    case 'form-field':
      return 'form-secret';
    case 'custom':
      return 'custom';
  }
}

function mapConfidenceScore(confidence: PrivacyCandidate['confidence']): number {
  if (confidence === 'high') return 0.95;
  if (confidence === 'medium') return 0.72;
  return 0.45;
}

interface ContentGlobalState {
  [READY_FLAG]?: boolean;
}

interface ActiveOverlaySet {
  region: ShadowOverlay;
  multiRegion: MultiRegionSelector;
  elementPicker: ElementPicker;
  containerPicker: ScrollContainerFinder;
  cleanCapture: CleanCaptureController;
  quickPreview: QuickPreviewOverlay;
}

type PayloadRecord = Record<string, unknown>;

function asRecord(value: unknown): PayloadRecord {
  return value && typeof value === 'object' ? (value as PayloadRecord) : {};
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function decodeSourceDataUrl(rawUrl: string | undefined): Promise<ImageBitmap | null> {
  if (!rawUrl || !rawUrl.startsWith('data:image/') || typeof createImageBitmap !== 'function') {
    return Promise.resolve(null);
  }
  return fetch(rawUrl)
    .then((res) => (res.ok ? res.blob() : null))
    .then((blob) => (blob ? createImageBitmap(blob) : null))
    .catch(() => null);
}

const ALL_PRIVACY_CATEGORIES: readonly PrivacyCategory[] = [
  'email',
  'phone',
  'card',
  'ipv4',
  'ipv6',
  'form-field',
  'custom',
];

function parseEnabledCategories(
  raw: unknown,
): Partial<Record<PrivacyCategory, boolean>> | undefined {
  if (Array.isArray(raw)) {
    const allowed = new Set(
      raw.filter(
        (item): item is PrivacyCategory =>
          typeof item === 'string' && ALL_PRIVACY_CATEGORIES.includes(item as PrivacyCategory),
      ),
    );
    const map: Partial<Record<PrivacyCategory, boolean>> = {};
    for (const cat of ALL_PRIVACY_CATEGORIES) {
      map[cat] = allowed.has(cat);
    }
    return map;
  }
  if (raw && typeof raw === 'object') {
    return raw as Partial<Record<PrivacyCategory, boolean>>;
  }
  return undefined;
}

function buildDevLensSnapshot(s: ReturnType<typeof extractElementStyles>) {
  return {
    id: createId('lens'),
    selector: s.selector,
    tagName: s.tagName,
    rect: s.rect,
    padding: s.padding,
    margin: s.margin,
    borderWidth: s.borderWidth,
    borderColor: s.borderColor,
    borderRadius: s.borderRadius,
    borderRadii: s.borderRadii,
    fontFamily: s.fontFamily,
    fontSize: s.fontSize,
    fontSizePx: s.fontSizePx,
    fontWeight: s.fontWeight,
    lineHeight: s.lineHeight,
    lineHeightPx: s.lineHeightPx,
    letterSpacing: s.letterSpacing,
    color: s.color,
    backgroundColor: s.backgroundColor,
    devicePixelRatio: window.devicePixelRatio || 1,
    scrollX: window.scrollX,
    scrollY: window.scrollY,
  };
}

function createContentRuntime() {
  const cleanupSessions = new Map<string, CleanupManager>();
  const scrollSnapshots = new Map<string, ScrollTreeSnapshot>();
  const defaultCleanup = new CleanupManager();
  let activeAbort: AbortController | null = null;

  const overlays: ActiveOverlaySet = {
    region: new ShadowOverlay(),
    multiRegion: new MultiRegionSelector(),
    elementPicker: new ElementPicker(),
    containerPicker: new ScrollContainerFinder(),
    cleanCapture: new CleanCaptureController(),
    quickPreview: new QuickPreviewOverlay(),
  };

  function getOrCreateSession(token?: string): { token: string; manager: CleanupManager } {
    if (token) {
      const existing = cleanupSessions.get(token);
      if (existing) return { token, manager: existing };
      const created = new CleanupManager();
      cleanupSessions.set(token, created);
      return { token, manager: created };
    }
    return { token: 'default', manager: defaultCleanup };
  }

  function resetAbortController(): AbortController {
    activeAbort?.abort();
    const controller = new AbortController();
    activeAbort = controller;
    return controller;
  }

  async function hideAllOverlays(): Promise<void> {
    overlays.quickPreview.close();
    await Promise.all([
      overlays.region.hideForCapture(),
      overlays.multiRegion.hideForCapture(),
      overlays.elementPicker.hideForCapture(),
      overlays.containerPicker.hideForCapture(),
      overlays.cleanCapture.hideForCapture(),
    ]);
  }

  function restoreAllOverlays(): void {
    overlays.region.restoreAfterCapture();
    overlays.multiRegion.restoreAfterCapture();
    overlays.elementPicker.restoreAfterCapture();
    overlays.containerPicker.restoreAfterCapture();
    overlays.cleanCapture.restoreAfterCapture();
  }

  function cancelActiveOverlays(): void {
    activeAbort?.abort();
    activeAbort = null;
    overlays.region.cancel();
    overlays.multiRegion.cancel();
    overlays.elementPicker.cancel();
    overlays.containerPicker.cancel();
    overlays.cleanCapture.cancelAndRestore();
    overlays.quickPreview.close();
  }

  async function handleMessageType(type: string, rawPayload: unknown): Promise<unknown> {
    const p = asRecord(rawPayload);

    switch (type) {
      case 'content.ping':
      case 'ping':
        return { ready: true, url: window.location.href, title: document.title };

      case 'overlay:start': {
        const mode = asString(p.mode);
        if (mode === 'element') return handleMessageType('overlay.pickElement', p);
        if (mode === 'container') return handleMessageType('overlay.pickContainer', p);
        if (mode === 'multi-region') return handleMessageType('overlay.selectMultiRegion', p);
        if (mode === 'clean-capture') return handleMessageType('overlay.cleanCapture', p);
        return handleMessageType('overlay.selectRegion', p);
      }

      case 'overlay.selectRegion': {
        const controller = resetAbortController();
        const rawAspect = asString(p.aspectRatio);
        const aspectRatio: AspectRatioLock =
          rawAspect === '16:9' || rawAspect === '4:3' || rawAspect === '1:1' || rawAspect === '9:16'
            ? rawAspect
            : 'free';
        const sourceBitmap = await decodeSourceDataUrl(asString(p.sourceDataUrl));
        try {
          return await overlays.region.select({
            aspectRatio,
            showRulers: p.showRulers !== undefined ? asBoolean(p.showRulers, true) : true,
            showCrosshairs:
              p.showCrosshairs !== undefined ? asBoolean(p.showCrosshairs, true) : true,
            snapEnabled: p.snapEnabled !== undefined ? asBoolean(p.snapEnabled, true) : true,
            sourceBitmap,
            cleanup: defaultCleanup,
            signal: controller.signal,
          });
        } finally {
          sourceBitmap?.close();
        }
      }

      case 'overlay.selectMultiRegion': {
        const controller = resetAbortController();
        return overlays.multiRegion.select({
          maxRegions: asNumber(p.maxRegions, 20),
          cleanup: defaultCleanup,
          signal: controller.signal,
        });
      }

      case 'overlay.pickElement': {
        const controller = resetAbortController();
        return overlays.elementPicker.pick({
          cleanup: defaultCleanup,
          signal: controller.signal,
          scrollIntoViewOnPick: asBoolean(p.scrollIntoViewOnPick, true),
        });
      }

      case 'overlay.pickContainer': {
        const controller = resetAbortController();
        return overlays.containerPicker.pickContainer({
          cleanup: defaultCleanup,
          signal: controller.signal,
        });
      }

      case 'overlay.cleanCapture': {
        const controller = resetAbortController();
        const token = createId('clean');
        const { manager } = getOrCreateSession(token);
        const result = await overlays.cleanCapture.startInteractive(manager, {
          freezeAnimations: asBoolean(p.freezeAnimations, false),
          signal: controller.signal,
        });
        if (!result) {
          await manager.run();
          cleanupSessions.delete(token);
          return null;
        }
        return { ...result, token };
      }

      case 'overlay.countdown': {
        const controller = resetAbortController();
        return runCountdownHud({
          durationMs: asNumber(p.durationMs ?? p.delayMs, 3000),
          label: asString(p.label),
          cleanup: defaultCleanup,
          signal: controller.signal,
        });
      }

      case 'overlay.showQuickPreview': {
        const sourceDataUrl = asString(p.sourceDataUrl);
        const captureId = asString(p.captureId) ?? createId('cap');
        const assetId = asString(p.assetId) ?? createId('asset');
        if (!sourceDataUrl || !sourceDataUrl.startsWith('data:image/')) {
          throw new PSnapError({
            code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
            message: 'Quick Preview requires a valid data:image/ sourceDataUrl.',
            recoverable: false,
          });
        }
        return overlays.quickPreview.show({
          captureId,
          assetId,
          sourceDataUrl,
          width: typeof p.width === 'number' ? p.width : undefined,
          height: typeof p.height === 'number' ? p.height : undefined,
          autoCopy: p.autoCopy !== undefined ? asBoolean(p.autoCopy, true) : true,
          copiedToClipboard: asBoolean(p.copiedToClipboard, false),
          filename: asString(p.filename),
          cleanup: defaultCleanup,
          onCopyFallback: async (dataUrl) => {
            try {
              return await sendMessage<{ dataUrl: string }, { copied: boolean; error?: string }>(
                'preview:copy',
                { dataUrl },
              );
            } catch (err) {
              return {
                copied: false,
                error: err instanceof Error ? err.message : 'Clipboard copy unavailable.',
              };
            }
          },
          onDownload: async ({ captureId: cid, dataUrl, filename }) => {
            await sendMessage<
              { captureId: string; dataUrl: string; filename?: string },
              { downloadId?: number; filename: string }
            >('preview:download', { captureId: cid, dataUrl, filename });
          },
          onOpenStudio: async ({ captureId: cid, assetId: aid, annotations }) => {
            await sendMessage<
              {
                captureId: string;
                assetId: string;
                annotations: typeof annotations;
              },
              { projectId: string; tabId?: number; url: string }
            >('preview:open-studio', {
              captureId: cid,
              assetId: aid,
              annotations: [...annotations],
            });
          },
        });
      }

      case 'overlay.hideQuickPreview':
        overlays.quickPreview.close();
        return { hidden: true };

      case 'overlay.hide':
      case 'content.hideOverlay':
        await hideAllOverlays();
        return { hidden: true };

      case 'overlay.restore':
      case 'content.restoreOverlay':
        restoreAllOverlays();
        return { restored: true };

      case 'overlay.cancel':
        cancelActiveOverlays();
        return { cancelled: true };

      case 'content.getPageMetrics':
      case 'scroll.getMetrics':
        return getPageMetrics();

      case 'content.waitForPageSettle':
        await waitForPageSettle({
          waitFonts: asBoolean(p.waitFonts, true),
          triggerLazyImages: asBoolean(p.triggerLazyImages, true),
          timeoutMs: asNumber(p.timeoutMs, 1500),
        });
        return { settled: true };

      case 'content.scrollTo':
      case 'scroll.scrollTo':
        return scrollPageTo(asNumber(p.x, 0), asNumber(p.y, 0));

      case 'content.getElementInfo': {
        const selector = asString(p.selector);
        if (!selector) {
          throw new PSnapError({
            code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
            message: 'Missing element selector.',
            recoverable: false,
          });
        }
        return getElementInfoBySelector(selector);
      }

      case 'content.scrollElementIntoView': {
        const selector = asString(p.selector);
        if (!selector) {
          throw new PSnapError({
            code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
            message: 'Missing element selector.',
            recoverable: false,
          });
        }
        return scrollElementIntoViewBySelector(selector);
      }

      case 'scroll.findContainers':
        return discoverScrollContainers();

      case 'content.getContainerInfo':
        return getContainerInfoBySelector(asString(p.selector));

      case 'content.scrollContainerTo':
        return scrollContainerToPosition(asString(p.selector), asNumber(p.x, 0), asNumber(p.y, 0));

      case 'content.saveScrollTree': {
        const token = createId('scroll');
        scrollSnapshots.set(token, captureScrollTreeSnapshot(token));
        return { token };
      }

      case 'content.restoreScrollTree': {
        const token = asString(p.token);
        if (token) {
          const snap = scrollSnapshots.get(token);
          if (snap) {
            restoreScrollTreeSnapshot(snap);
            scrollSnapshots.delete(token);
            return { restored: true };
          }
        }
        return { restored: false };
      }

      case 'content.setFixedElementsHidden': {
        const hidden = asBoolean(p.hidden, true);
        const count = setFixedElementsHidden(hidden, defaultCleanup, asString(p.containerSelector));
        return { hidden, count };
      }

      case 'cleanCapture.apply':
      case 'content.applyCleanCapture': {
        const token = asString(p.token) ?? createId('clean');
        const { manager } = getOrCreateSession(token);
        const result = applyCleanCapture({
          hiddenSelectors: asStringArray(p.hiddenSelectors),
          freezeAnimations: asBoolean(p.freezeAnimations, false),
          cleanup: manager,
        });
        return { ...result, token };
      }

      case 'cleanCapture.restore':
      case 'content.restorePage':
      case 'cleanup.run': {
        const token = asString(p.token);
        if (token) {
          const session = cleanupSessions.get(token);
          if (session) {
            const result = await session.run();
            cleanupSessions.delete(token);
            return result;
          }
        }
        cancelActiveOverlays();
        scrollSnapshots.clear();
        for (const [id, session] of cleanupSessions.entries()) {
          await session.run();
          cleanupSessions.delete(id);
        }
        return defaultCleanup.run();
      }

      case 'developerLens.inspect': {
        const selector = asString(p.selector);
        if (!selector) {
          const x = asNumber(p.x, Math.round(window.innerWidth / 2));
          const y = asNumber(p.y, Math.round(window.innerHeight / 2));
          const hit = document.elementFromPoint(x, y);
          return hit ? extractElementStyles(hit) : null;
        }
        try {
          const el = document.querySelector(selector);
          return el ? extractElementStyles(el) : null;
        } catch {
          return null;
        }
      }

      case 'devlens:inspect': {
        const selector = asString(p.selector);
        const point = p.point && typeof p.point === 'object' ? (p.point as PayloadRecord) : null;
        const shouldPickInteractive =
          p.interactive === true || (!selector && !point && p.interactive !== false);

        if (shouldPickInteractive) {
          const controller = resetAbortController();
          const picked = await overlays.elementPicker.pick({
            cleanup: defaultCleanup,
            signal: controller.signal,
            scrollIntoViewOnPick: false,
          });
          return { snapshot: picked ? buildDevLensSnapshot(picked.styles) : null };
        }

        let hit: Element | null = null;
        if (selector) {
          try {
            hit = document.querySelector(selector);
          } catch {
            hit = null;
          }
        } else if (point) {
          hit = document.elementFromPoint(asNumber(point.x, 0), asNumber(point.y, 0));
        } else {
          hit = document.elementFromPoint(
            Math.round(window.innerWidth / 2),
            Math.round(window.innerHeight / 2),
          );
        }
        if (!hit) return { snapshot: null };
        return { snapshot: buildDevLensSnapshot(extractElementStyles(hit)) };
      }

      case 'privacy:scan': {
        const includeFormFields =
          p.includeFormFields !== undefined ? asBoolean(p.includeFormFields, true) : true;
        const domInput = collectPrivacyScanInput(asNumber(p.maxNodes, 400));
        const customPatterns: CustomPrivacyPattern[] = asStringArray(p.customPatterns)
          .slice(0, 50)
          .filter((pattern) => pattern.length > 0 && pattern.length <= 200)
          .map((pattern, idx) => ({
            id: `custom-${idx + 1}`,
            label: `Custom rule ${idx + 1}`,
            pattern,
            enabled: true,
          }));
        const enabledCategories = parseEnabledCategories(p.enabledCategories);
        const result = scanForPrivacyCandidates({
          textNodes: domInput.textNodes,
          formFields: includeFormFields ? domInput.formFields : [],
          customPatterns: customPatterns.length > 0 ? customPatterns : undefined,
          enabledCategories,
        });
        const findings: PrivacyFinding[] = result.candidates.map((c) => ({
          id: c.id,
          kind: mapCategoryToFindingKind(c.category),
          label: c.patternLabel ?? c.reason,
          rect: c.rect,
          confidence: mapConfidenceScore(c.confidence),
          previewMasked: c.maskedPreview,
        }));
        return {
          findings,
          scannedAt: Date.now(),
          devicePixelRatio: window.devicePixelRatio || 1,
          scrollX: window.scrollX,
          scrollY: window.scrollY,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
        };
      }

      case 'privacy.scanDom': {
        const domInput = collectPrivacyScanInput(asNumber(p.maxNodes, 400));
        const customPatterns = Array.isArray(p.customPatterns)
          ? (p.customPatterns as CustomPrivacyPattern[])
          : undefined;
        const enabledCategories =
          p.enabledCategories && typeof p.enabledCategories === 'object'
            ? (p.enabledCategories as Partial<Record<PrivacyCategory, boolean>>)
            : undefined;
        return scanForPrivacyCandidates({
          textNodes: domInput.textNodes,
          formFields: domInput.formFields,
          customPatterns,
          enabledCategories,
        });
      }

      default:
        return undefined;
    }
  }

  return {
    handleMessageType,
    cleanupSync: () => {
      cancelActiveOverlays();
      scrollSnapshots.clear();
      for (const session of cleanupSessions.values()) {
        session.runSync();
      }
      cleanupSessions.clear();
      defaultCleanup.runSync();
    },
  };
}

export default defineContentScript({
  // On-demand injection only via activeTab + scripting (no blanket host permissions).
  registration: 'runtime',
  main() {
    const win = window as unknown as ContentGlobalState;
    if (win[READY_FLAG]) {
      return;
    }
    win[READY_FLAG] = true;

    const runtime = createContentRuntime();

    window.addEventListener('pagehide', () => {
      runtime.cleanupSync();
    });

    chrome.runtime.onMessage.addListener(
      (
        raw: unknown,
        sender: chrome.runtime.MessageSender,
        sendResponse: (response: TransportResponse<unknown>) => void,
      ): boolean => {
        if (!raw || typeof raw !== 'object' || !('type' in raw)) {
          return false;
        }
        const env = raw as Partial<TransportEnvelope<unknown>>;
        if (typeof env.type !== 'string') {
          return false;
        }
        if (!KNOWN_MESSAGE_TYPES.has(env.type)) {
          return false;
        }
        const requestId = typeof env.requestId === 'string' ? env.requestId : 'unknown';

        // Only accept messages from our own extension runtime.
        if (chrome.runtime?.id && sender.id && sender.id !== chrome.runtime.id) {
          sendResponse(
            buildErrorResponse(
              requestId,
              new PSnapError({
                code: PSNAP_ERROR_CODES.UNAUTHORIZED_SENDER,
                message: 'Rejected message from unauthorized sender.',
                recoverable: false,
              }),
            ),
          );
          return false;
        }

        if (env.protocolVersion !== undefined && env.protocolVersion !== PROTOCOL_VERSION) {
          sendResponse(
            buildErrorResponse(
              requestId,
              new PSnapError({
                code: PSNAP_ERROR_CODES.INVALID_MESSAGE,
                message: `Unsupported protocol version: ${String(env.protocolVersion)}.`,
                recoverable: false,
              }),
            ),
          );
          return false;
        }

        void (async () => {
          try {
            const result = await runtime.handleMessageType(env.type as string, env.payload);
            sendResponse(buildSuccessResponse(requestId, result));
          } catch (error) {
            sendResponse(buildErrorResponse(requestId, error));
          }
        })();

        return true;
      },
    );
  },
});
