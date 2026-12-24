import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BUILT_IN_PRESETS,
  getFavoritePresets,
  searchPresets,
  type ViewportPreset,
} from '@/domain/presets';
import type { CaptureDestination, CaptureMode, CaptureRequest } from '@/domain/capture';
import type { CaptureRecord } from '@/domain/assets';
import { createId } from '@/shared/utilities';
import { sendMessage } from '@/messaging/transport';
import type { MessagePayloadMap, MessageResponseMap } from '@/messaging/contracts';
import { checkRestrictedUrl, type RestrictedUrlCheck } from '@/platform/chrome/restrictedUrl';
import { AssetRepository } from '@/storage/repositories/AssetRepository';
import { ThumbnailRepository } from '@/storage/repositories/ThumbnailRepository';
import { PresetRepository } from '@/storage/repositories/PresetRepository';
import { PreferencesStore } from '@/storage/repositories/PreferencesStore';
import { writePngToClipboard } from '@/export/encoders/ImageEncoders';
import type { CommandAction } from '@/application/commands/registry';
import {
  AlertTriangle,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Command,
  Copy,
  ExternalLink,
  FolderOpen,
  Layers,
  PSnapMark,
  Search,
  Settings,
} from '@/ui/icons';
import { Button, IconButton, Kbd, Select, Switch, cn } from '@/ui/primitives';
import { CommandCenter } from '@/ui/components';
import { ToastProvider, useKeyboardShortcuts, useTheme, useToast } from '@/ui/hooks';
import { CaptureModeTiles } from './CaptureModeTiles';
import {
  DELAY_OPTIONS,
  DESTINATION_OPTIONS,
  INTERACTIVE_CAPTURE_MODES,
  POPUP_CAPTURE_MODES,
  describeCaptureOutcome,
  openExtensionPage,
} from './popupData';

function PresetThumb({
  preset,
  selected,
  disabled,
  onSelect,
}: {
  preset: ViewportPreset;
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
}): React.ReactElement {
  const ratio = preset.width / Math.max(1, preset.height);
  const maxW = 34;
  const maxH = 22;
  const boxW = ratio >= maxW / maxH ? maxW : Math.max(10, Math.round(maxH * ratio));
  const boxH = ratio >= maxW / maxH ? Math.max(10, Math.round(maxW / ratio)) : maxH;

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onSelect}
      title={`${preset.name} (${preset.width}×${preset.height})`}
      className={cn(
        'flex shrink-0 flex-col items-center gap-1 rounded-[var(--radius-sm)] border px-2 py-1.5 transition-colors',
        selected
          ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)]'
          : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] hover:border-[var(--border-default)] hover:bg-[var(--surface-elevated)]',
        disabled && 'cursor-not-allowed opacity-45 hover:bg-[var(--surface-panel)]',
      )}
    >
      <div className="flex h-6 w-9 items-center justify-center">
        <span
          className={cn(
            'block rounded-[2px] border',
            selected
              ? 'border-[var(--accent-primary)] bg-[var(--accent-subtle)]'
              : 'border-[var(--border-strong)] bg-[var(--surface-app)]',
          )}
          style={{ width: `${boxW}px`, height: `${boxH}px` }}
        />
      </div>
      <span className="max-w-[74px] truncate text-[10px] font-medium text-[var(--text-primary)]">
        {preset.name}
      </span>
      <span className="tabular-nums text-[9px] text-[var(--text-muted)]">
        {preset.width}×{preset.height}
      </span>
    </button>
  );
}

function PopupShell(): React.ReactElement {
  useTheme();
  const toast = useToast();

  const [selectedMode, setSelectedMode] = useState<CaptureMode>('viewport');
  const [selectedPreset, setSelectedPreset] = useState<ViewportPreset | null>(null);
  const [presets, setPresets] = useState<readonly ViewportPreset[]>(BUILT_IN_PRESETS);
  const [searchQuery, setSearchQuery] = useState('');
  const [delayMs, setDelayMs] = useState<number>(0);
  const [cleanCapture, setCleanCapture] = useState(false);
  const [freezeAnimations, setFreezeAnimations] = useState(true);
  const [autoCopy, setAutoCopy] = useState(true);
  const [destination, setDestination] = useState<CaptureDestination>('preview');
  const [moreOpen, setMoreOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<{ id: number; url?: string; title?: string } | null>(
    null,
  );
  const [restrictedCheck, setRestrictedCheck] = useState<RestrictedUrlCheck>({ restricted: false });
  const [recentCaptures, setRecentCaptures] = useState<CaptureRecord[]>([]);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [recentCommandIds, setRecentCommandIds] = useState<string[]>([]);
  const managedUrlsRef = useRef<Set<string>>(new Set());

  // Revoke ObjectURLs strictly on unmount to stay StrictMode-safe.
  useEffect(() => {
    const urls = managedUrlsRef.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const prefsStore = new PreferencesStore();

    if (typeof chrome !== 'undefined' && chrome.tabs?.query) {
      const rawSourceTabId = new URLSearchParams(window.location.search).get('sourceTabId');
      const parsedSourceTabId = rawSourceTabId ? Number.parseInt(rawSourceTabId, 10) : NaN;
      const hasValidSourceTabId = Number.isInteger(parsedSourceTabId) && parsedSourceTabId > 0;
      const tabPromise: Promise<chrome.tabs.Tab | undefined> =
        hasValidSourceTabId && chrome.tabs.get
          ? chrome.tabs
              .get(parsedSourceTabId)
              .catch(() =>
                chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => t),
              )
          : chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => t);

      tabPromise
        .then((tab) => {
          if (!active || !tab || tab.id === undefined) return;
          setActiveTab({ id: tab.id, url: tab.url, title: tab.title });
          const check = checkRestrictedUrl(tab.url);
          setRestrictedCheck(check);
          if (!check.restricted) {
            const tabEntry = {
              tabId: tab.id,
              url: tab.url,
              title: tab.title,
              updatedAt: Date.now(),
            };
            const sessionArea = (chrome.storage as { session?: chrome.storage.StorageArea })
              .session;
            sessionArea?.set({ psnap_last_active_tab: tabEntry }).catch(() => undefined);
            chrome.storage?.local?.set({ psnap_last_active_tab: tabEntry }).catch(() => undefined);
          }
        })
        .catch(() => {
          // Headless popup preview without tabs API.
        });
    }

    new PresetRepository()
      .listPresets()
      .then((stored) => {
        if (active && stored.length > 0) setPresets(stored);
      })
      .catch(() => undefined);

    prefsStore
      .get()
      .then((prefs) => {
        if (!active) return;
        setDelayMs(prefs.defaultDelayMs);
        setDestination(prefs.preferredCaptureDestination);
        setAutoCopy(prefs.autoCopyToClipboard);
        setFreezeAnimations(prefs.cleanCaptureFreezeAnimations);
      })
      .catch(() => undefined);

    const unsubPrefs = prefsStore.subscribe((prefs) => {
      if (!active) return;
      setAutoCopy(prefs.autoCopyToClipboard);
      setDestination(prefs.preferredCaptureDestination);
    });

    sendMessage<MessagePayloadMap['library:query'], MessageResponseMap['library:query']>(
      'library:query',
      { tab: 'assets', limit: 4 },
    )
      .then(async (data) => {
        if (!active || !Array.isArray(data?.captures)) return;
        const recent = data.captures.slice(0, 4);
        setRecentCaptures(recent);
        const assetIds = recent.map((c) => c.primaryAssetId).filter(Boolean);
        if (assetIds.length === 0) return;
        try {
          const map = await new ThumbnailRepository().getThumbnailsByAssetIds(assetIds);
          if (!active) return;
          const nextUrls: Record<string, string> = {};
          for (const cap of recent) {
            const blob = map.get(cap.primaryAssetId);
            if (!blob) continue;
            const url = URL.createObjectURL(blob);
            managedUrlsRef.current.add(url);
            nextUrls[cap.id] = url;
          }
          setThumbUrls(nextUrls);
        } catch {
          // Thumbnails optional in fresh/headless state.
        }
      })
      .catch(() => undefined);

    return () => {
      active = false;
      unsubPrefs();
    };
  }, []);

  const visiblePresets = useMemo(() => {
    if (searchQuery.trim()) return searchPresets(presets, searchQuery).slice(0, 8);
    const favs = getFavoritePresets(presets);
    return (favs.length > 0 ? favs : presets).slice(0, 8);
  }, [presets, searchQuery]);

  const activeModeLabel = useMemo(() => {
    if (selectedMode === 'custom-viewport' && selectedPreset) {
      return `Capture ${selectedPreset.width}×${selectedPreset.height}`;
    }
    return (
      POPUP_CAPTURE_MODES.find((m) => m.id === selectedMode)?.actionLabel ??
      'Capture Visible Viewport'
    );
  }, [selectedMode, selectedPreset]);

  const canCaptureActive =
    !restrictedCheck.restricted ||
    (Boolean(restrictedCheck.allowsVisibleCaptureOnly) && selectedMode === 'viewport');

  const updateAutoCopy = useCallback((next: boolean): void => {
    setAutoCopy(next);
    new PreferencesStore().set({ autoCopyToClipboard: next }).catch(() => undefined);
  }, []);

  const updateDestination = useCallback((next: CaptureDestination): void => {
    setDestination(next);
    new PreferencesStore().set({ preferredCaptureDestination: next }).catch(() => undefined);
  }, []);

  const handleCopyRecent = useCallback(
    async (cap: CaptureRecord): Promise<void> => {
      try {
        const blobPromise = new AssetRepository().getAssetBlob(cap.primaryAssetId).then((blob) => {
          if (!blob) throw new Error('Asset blob missing.');
          return blob.type === 'image/png' ? blob : new Blob([blob], { type: 'image/png' });
        });
        await writePngToClipboard(blobPromise);
        setCopiedId(cap.id);
        window.setTimeout(() => setCopiedId((curr) => (curr === cap.id ? null : curr)), 1600);
        toast.push({ title: 'Copied screenshot to clipboard', tone: 'success' });
      } catch {
        toast.push({ title: 'Could not copy screenshot', tone: 'error' });
      }
    },
    [toast],
  );

  const launchCapture = useCallback(
    async (modeOverride?: CaptureMode): Promise<void> => {
      const mode = modeOverride ?? selectedMode;
      const blocked =
        restrictedCheck.restricted &&
        !(Boolean(restrictedCheck.allowsVisibleCaptureOnly) && mode === 'viewport');
      if (blocked) {
        toast.push({
          title: 'Cannot capture this page',
          description: restrictedCheck.message ?? 'Restricted browser URL.',
          tone: 'error',
        });
        return;
      }

      if (!activeTab) {
        toast.push({
          title: 'No active tab detected',
          description: 'Focus a standard http:// or https:// tab and retry.',
          tone: 'warning',
        });
        return;
      }

      const request: CaptureRequest = {
        id: createId('cap'),
        tabId: activeTab.id,
        mode,
        viewport: selectedPreset
          ? { width: selectedPreset.width, height: selectedPreset.height }
          : undefined,
        mobile: selectedPreset?.mobile,
        deviceScaleFactor: selectedPreset?.defaultScaleFactor,
        delayMs: delayMs > 0 ? delayMs : undefined,
        cleanCapture: cleanCapture ? { hiddenSelectors: [], freezeAnimations } : undefined,
        autoCopy,
        destination,
      };

      setCapturing(true);
      try {
        await sendMessage('capture:start', { request });
        const shouldClosePopup =
          INTERACTIVE_CAPTURE_MODES.has(mode) || delayMs > 0 || destination === 'preview';
        if (shouldClosePopup) {
          window.close();
          return;
        }
        toast.push({
          title: 'Capture started',
          description: 'Running in background — safe to close popup.',
          tone: 'success',
        });
      } catch (err) {
        toast.push({
          title: 'Capture failed to start',
          description: err instanceof Error ? err.message : 'Service worker rejected request.',
          tone: 'error',
        });
      } finally {
        setCapturing(false);
      }
    },
    [
      activeTab,
      autoCopy,
      cleanCapture,
      delayMs,
      destination,
      freezeAnimations,
      restrictedCheck,
      selectedMode,
      selectedPreset,
      toast,
    ],
  );

  const openPageWithSourceTab = useCallback(
    (path: string): void => {
      if (!activeTab || restrictedCheck.restricted) {
        openExtensionPage(path);
        return;
      }
      const sep = path.includes('?') ? '&' : '?';
      openExtensionPage(`${path}${sep}sourceTabId=${encodeURIComponent(String(activeTab.id))}`);
    },
    [activeTab, restrictedCheck.restricted],
  );

  const handleSelectMode = useCallback((mode: CaptureMode): void => {
    setSelectedMode(mode);
    if (mode !== 'custom-viewport') setSelectedPreset(null);
  }, []);

  const handleCommandExecute = useCallback(
    (command: CommandAction): void => {
      setRecentCommandIds((prev) =>
        [command.id, ...prev.filter((id) => id !== command.id)].slice(0, 6),
      );
      switch (command.id) {
        case 'capture.visible':
          void launchCapture('viewport');
          break;
        case 'capture.full-page':
          void launchCapture('full-page');
          break;
        case 'capture.region':
          void launchCapture('region');
          break;
        case 'capture.element':
          void launchCapture('element');
          break;
        case 'capture.container':
          void launchCapture('container');
          break;
        case 'capture.responsive':
          void launchCapture('responsive');
          break;
        case 'nav.studio':
          openPageWithSourceTab('studio.html');
          break;
        case 'nav.library':
          openPageWithSourceTab('library.html');
          break;
        case 'recipes.run':
          openPageWithSourceTab('library.html?tab=recipes');
          break;
        case 'settings.open':
        case 'settings.shortcuts':
          openExtensionPage('options.html');
          break;
        case 'tools.privacy-shield':
          openPageWithSourceTab('studio.html?panel=privacy');
          break;
        case 'tools.developer-lens':
          openPageWithSourceTab('studio.html?panel=devlens');
          break;
        case 'tools.clean-capture':
          setCleanCapture((v) => !v);
          toast.push({ title: 'Toggled Clean Capture', tone: 'info' });
          break;
        default:
          break;
      }
    },
    [launchCapture, openPageWithSourceTab, toast],
  );

  useKeyboardShortcuts([
    { combo: 'mod+k', handler: () => setCommandOpen((open) => !open), allowInInput: true },
    {
      combo: 'enter',
      handler: () => void launchCapture(),
      enabled: !commandOpen && canCaptureActive,
    },
  ]);

  const commandIsRestricted =
    restrictedCheck.restricted && !restrictedCheck.allowsVisibleCaptureOnly;

  return (
    <div className="flex w-[404px] flex-col bg-[var(--surface-app)] text-[var(--text-primary)]">
      {/* Header */}
      <header className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
        <div className="flex items-center gap-2.5">
          <PSnapMark size={26} variant="badge" />
          <div className="flex flex-col">
            <h1 className="text-[14px] font-semibold leading-none tracking-[-0.01em] text-[var(--text-primary)]">
              P-Snap
            </h1>
            <button
              type="button"
              aria-pressed={autoCopy}
              onClick={() => updateAutoCopy(!autoCopy)}
              title="Toggle automatic clipboard copy after capture"
              className={cn(
                'mt-1 inline-flex w-fit items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9.5px] font-medium leading-none transition-colors',
                autoCopy
                  ? 'border-[var(--status-success)]/35 bg-[var(--status-success-subtle)] text-[var(--status-success)]'
                  : 'border-[var(--border-default)] bg-[var(--surface-panel)] text-[var(--text-muted)]',
              )}
            >
              <Copy className="h-2.5 w-2.5" aria-hidden="true" />
              {autoCopy ? 'Auto-copy ON' : 'Auto-copy OFF'}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-0.5">
          <IconButton
            icon={<Layers className="h-3.5 w-3.5" />}
            label="Open Studio"
            size="sm"
            onClick={() => openPageWithSourceTab('studio.html')}
          />
          <IconButton
            icon={<FolderOpen className="h-3.5 w-3.5" />}
            label="Open Library"
            size="sm"
            onClick={() => openPageWithSourceTab('library.html')}
          />
          <IconButton
            icon={<Command className="h-3.5 w-3.5" />}
            label="Command Center (Ctrl+K)"
            size="sm"
            onClick={() => setCommandOpen(true)}
          />
          <IconButton
            icon={<Settings className="h-3.5 w-3.5" />}
            label="Options"
            size="sm"
            onClick={() => openExtensionPage('options.html')}
          />
        </div>
      </header>

      <main className="flex flex-1 flex-col gap-3 p-3.5">
        {/* Actionable restricted-page banner */}
        {restrictedCheck.restricted && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--status-warning)]/40 bg-[var(--status-warning-subtle)] px-3 py-2 text-xs"
          >
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="font-medium text-[var(--text-primary)]">
                {restrictedCheck.message ?? 'Restricted browser page'}
              </p>
              {restrictedCheck.suggestion && (
                <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                  {restrictedCheck.suggestion}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Effortless 2x3 capture mode grid */}
        <section aria-label="Capture modes">
          <CaptureModeTiles
            selectedMode={selectedMode}
            onSelect={handleSelectMode}
            disabled={restrictedCheck.restricted}
            allowsVisibleOnly={restrictedCheck.allowsVisibleCaptureOnly}
          />
        </section>

        {/* Prominent Capture CTA + dynamic outcome explanation */}
        <div className="flex flex-col gap-1.5">
          <Button
            variant="primary"
            size="lg"
            disabled={!canCaptureActive || capturing}
            onClick={() => void launchCapture()}
            className="w-full justify-between"
          >
            <span className="inline-flex items-center gap-2">
              <Camera className="h-4 w-4" aria-hidden="true" />
              {capturing ? 'Starting capture…' : activeModeLabel}
            </span>
            <Kbd className="border-[var(--accent-contrast)]/25 bg-[var(--accent-contrast)]/10 text-[var(--accent-contrast)]">
              ↵
            </Kbd>
          </Button>
          <p className="text-center text-[10.5px] text-[var(--text-muted)]">
            {describeCaptureOutcome(destination, autoCopy)}
          </p>
        </div>

        {/* Collapsible "More options" disclosure */}
        <section
          aria-label="Additional capture options"
          className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)]"
        >
          <button
            type="button"
            aria-expanded={moreOpen}
            aria-controls="psnap-popup-more-options"
            onClick={() => setMoreOpen((v) => !v)}
            className="flex w-full items-center justify-between px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <span>More options</span>
            <span className="inline-flex items-center gap-1.5 text-[10.5px] text-[var(--text-muted)]">
              {selectedPreset ? `${selectedPreset.width}×${selectedPreset.height}` : ''}
              {moreOpen ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </span>
          </button>

          {moreOpen && (
            <div
              id="psnap-popup-more-options"
              className="flex flex-col gap-3 border-t border-[var(--border-subtle)] px-3 py-2.5"
            >
              <div className="grid grid-cols-2 gap-2">
                <Select
                  label="After capture"
                  value={destination}
                  onChange={(event) => updateDestination(event.target.value as CaptureDestination)}
                  options={DESTINATION_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                  className="h-8 text-xs"
                />
                <Select
                  label="Delay"
                  value={String(delayMs)}
                  onChange={(event) => setDelayMs(Number(event.target.value))}
                  options={DELAY_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))}
                  className="h-8 text-xs"
                />
              </div>

              <div className="flex flex-col gap-2">
                <Switch
                  checked={autoCopy}
                  onCheckedChange={updateAutoCopy}
                  label="Auto-copy to clipboard"
                />
                <Switch
                  checked={cleanCapture}
                  onCheckedChange={setCleanCapture}
                  label="Clean capture (hide sticky overlays)"
                />
                {cleanCapture && (
                  <Switch
                    checked={freezeAnimations}
                    onCheckedChange={setFreezeAnimations}
                    label="Freeze animations during capture"
                  />
                )}
              </div>

              {/* Searchable viewport presets */}
              <div className="flex flex-col gap-1.5 border-t border-[var(--border-subtle)] pt-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Viewport presets
                  </span>
                  {selectedPreset && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPreset(null);
                        setSelectedMode('viewport');
                      }}
                      className="text-[10.5px] text-[var(--accent-primary)] hover:underline"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-app)] px-2 py-1 focus-within:border-[var(--accent-border)]">
                  <Search className="h-3 w-3 text-[var(--text-muted)]" aria-hidden="true" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="Filter presets…"
                    aria-label="Filter presets"
                    className="w-full bg-transparent text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                  />
                </div>
                <div
                  role="region"
                  aria-label="Viewport presets list"
                  tabIndex={0}
                  className="flex gap-1.5 overflow-x-auto pb-1 focus-visible:outline-2 focus-visible:outline-[var(--halo)] focus-visible:outline-offset-2 rounded-[var(--radius-sm)]"
                >
                  {visiblePresets.map((preset) => (
                    <PresetThumb
                      key={preset.id}
                      preset={preset}
                      selected={selectedPreset?.id === preset.id}
                      disabled={restrictedCheck.restricted}
                      onSelect={() => {
                        setSelectedPreset(preset);
                        setSelectedMode('custom-viewport');
                      }}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Recent captures strip with real thumbnails & 1-click Copy / Open */}
        <section aria-label="Recent captures" className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)]">
              <Clock className="h-3 w-3 text-[var(--text-muted)]" aria-hidden="true" />
              Recent captures
            </span>
            <button
              type="button"
              onClick={() => openPageWithSourceTab('library.html')}
              className="inline-flex items-center gap-1 text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              Library <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
            </button>
          </div>
          {recentCaptures.length === 0 ? (
            <div className="rounded-[var(--radius-sm)] border border-dashed border-[var(--border-default)] bg-[var(--surface-panel)]/60 px-3 py-2.5 text-center text-[11px] text-[var(--text-muted)]">
              Stored locally on your device. Zero cloud uploads.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              {recentCaptures.map((cap) => {
                const thumb = thumbUrls[cap.id];
                const isCopied = copiedId === cap.id;
                return (
                  <div
                    key={cap.id}
                    className="group overflow-hidden rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] hover:border-[var(--border-default)]"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        openExtensionPage(`studio.html?captureId=${encodeURIComponent(cap.id)}`)
                      }
                      className="flex h-16 w-full items-center justify-center overflow-hidden bg-[var(--surface-canvas)]"
                      title={`Open ${cap.title} in Studio`}
                    >
                      {thumb ? (
                        <img src={thumb} alt={cap.title} className="h-full w-full object-cover" />
                      ) : (
                        <Camera className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
                      )}
                    </button>
                    <div className="flex items-center justify-between gap-1 px-2 py-1">
                      <div className="min-w-0">
                        <p className="truncate text-[10.5px] font-medium text-[var(--text-primary)]">
                          {cap.title}
                        </p>
                        <p className="tabular-nums text-[9px] text-[var(--text-muted)]">
                          {cap.pixelDimensions.width}×{cap.pixelDimensions.height}
                        </p>
                      </div>
                      <IconButton
                        icon={
                          isCopied ? (
                            <Check className="h-3 w-3 text-[var(--status-success)]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )
                        }
                        label={`Copy ${cap.title}`}
                        size="sm"
                        onClick={() => void handleCopyRecent(cap)}
                        className="h-6 w-6 shrink-0"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>

      <CommandCenter
        open={commandOpen}
        onClose={() => setCommandOpen(false)}
        context={{ surface: 'popup', isRestrictedPage: commandIsRestricted }}
        recentIds={recentCommandIds}
        onExecute={handleCommandExecute}
      />
    </div>
  );
}

export function PopupApp(): React.ReactElement {
  return (
    <ToastProvider>
      <PopupShell />
    </ToastProvider>
  );
}
