import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatBytes } from '@/features/library';
import {
  getAllPermissionStatuses,
  isDebuggerEmulationEnabled,
  setDebuggerEmulationEnabled,
  type PermissionStatusEntry,
} from '@/platform/permissions';
import {
  exportWorkspaceArchive,
  getStorageUsage,
  importArchive,
  runGarbageCollection,
} from '@/storage/maintenance';
import { PSnapMark } from '@/ui/icons';
import { useTheme } from '@/ui/hooks';
import { Button } from '@/ui/primitives';
import { DEFAULT_PRIVACY_DETECTORS, type Preferences } from '@/storage/repositories';
import { createPreferencesStore, downloadBytes, openExtensionPage } from '../library/libraryData';
import type { CommandEntry } from './optionsHelpers';
import {
  AfterCaptureSection,
  ExportDefaultsSection,
  PrivacyDefaultsSection,
  ShortcutsSection,
  ThemeSection,
  type AfterCaptureConfig,
  type ExportDefaultsConfig,
  type PrivacyDefaultsConfig,
} from './OptionsSections';
import {
  PermissionsSection,
  PrivacyPledgeSection,
  StorageAndBackupSection,
} from './PermissionsAndStorageSections';

export function OptionsApp() {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const prefsStore = useMemo(() => createPreferencesStore(), []);

  const [commands, setCommands] = useState<CommandEntry[]>([]);
  const [permissions, setPermissions] = useState<PermissionStatusEntry[]>([]);
  const [emulationEnabled, setEmulationEnabled] = useState<boolean>(false);
  const [usedBytes, setUsedBytes] = useState(0);
  const [budgetMb, setBudgetMb] = useState(500);
  const [privacy, setPrivacy] = useState<PrivacyDefaultsConfig>({
    email: DEFAULT_PRIVACY_DETECTORS.email,
    phone: DEFAULT_PRIVACY_DETECTORS.phone,
    paymentCard: DEFAULT_PRIVACY_DETECTORS.card,
    ipAddress: DEFAULT_PRIVACY_DETECTORS.ip,
    sensitiveFields: DEFAULT_PRIVACY_DETECTORS.formField,
    customPatterns: [],
  });
  const [afterCapture, setAfterCapture] = useState<AfterCaptureConfig>({
    autoCopyToClipboard: true,
    preferredCaptureDestination: 'preview',
  });
  const [exportDefaults, setExportDefaults] = useState<ExportDefaultsConfig>({
    format: 'png',
    quality: 0.92,
    scale: 1,
    filenamePattern: 'psnap-{domain}-{date}-{time}',
  });
  const [busy, setBusy] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const filenameTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const setThemeRef = useRef(setTheme);
  setThemeRef.current = setTheme;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (filenameTimerRef.current !== null) {
        window.clearTimeout(filenameTimerRef.current);
      }
    };
  }, []);

  const loadCommands = useCallback(() => {
    if (typeof chrome !== 'undefined' && chrome.commands?.getAll) {
      chrome.commands
        .getAll()
        .then((list) => setCommands(list))
        .catch(() => setCommands([]));
    }
  }, []);

  const loadPermissions = useCallback(() => {
    void getAllPermissionStatuses().then(setPermissions);
  }, []);

  const loadStorage = useCallback(async (targetBudgetMb: number) => {
    try {
      const report = await getStorageUsage(undefined, targetBudgetMb);
      if (mountedRef.current) setUsedBytes(report.internalBytes);
    } catch {
      if (mountedRef.current) setUsedBytes(0);
    }
  }, []);

  const applyPreferences = useCallback(
    (prefs: Preferences) => {
      if (!mountedRef.current) return;
      if (prefs.theme !== themeRef.current) {
        themeRef.current = prefs.theme;
        setThemeRef.current(prefs.theme);
      }
      setBudgetMb(prefs.storageBudgetMb);
      setPrivacy({
        email: prefs.privacyDetectors.email,
        phone: prefs.privacyDetectors.phone,
        paymentCard: prefs.privacyDetectors.card,
        ipAddress: prefs.privacyDetectors.ip,
        sensitiveFields: prefs.privacyDetectors.formField,
        customPatterns: prefs.customPrivacyPatterns,
      });
      setAfterCapture({
        autoCopyToClipboard: prefs.autoCopyToClipboard,
        preferredCaptureDestination: prefs.preferredCaptureDestination,
      });
      setExportDefaults({
        format: prefs.defaultExportFormat,
        quality: prefs.defaultExportQuality,
        scale: prefs.exportScale,
        filenamePattern: prefs.defaultFilenamePattern,
      });
      void loadStorage(prefs.storageBudgetMb);
    },
    [loadStorage],
  );

  useEffect(() => {
    let active = true;
    loadCommands();
    loadPermissions();
    void isDebuggerEmulationEnabled().then((enabled) => {
      if (active) setEmulationEnabled(enabled);
    });
    void prefsStore.get().then((prefs) => {
      if (active) applyPreferences(prefs);
    });
    const unsubscribe = prefsStore.subscribe((prefs) => {
      if (active) applyPreferences(prefs);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [applyPreferences, loadCommands, loadPermissions, prefsStore]);

  const handleThemeChange = (next: typeof theme) => {
    themeRef.current = next;
    setTheme(next);
    void prefsStore.set({ theme: next }).catch(() => {
      // Theme already persisted via useTheme localStorage/chrome.storage sync.
    });
  };

  const handleAfterCaptureChange = (next: AfterCaptureConfig) => {
    setAfterCapture(next);
    void prefsStore
      .set({
        autoCopyToClipboard: next.autoCopyToClipboard,
        preferredCaptureDestination: next.preferredCaptureDestination,
      })
      .catch((err) => {
        if (mountedRef.current) {
          setStatusNote(
            err instanceof Error ? err.message : 'Could not save after-capture settings.',
          );
        }
      });
  };

  const handlePrivacyChange = (next: PrivacyDefaultsConfig) => {
    setPrivacy(next);
    void prefsStore
      .set({
        privacyDetectors: {
          email: next.email,
          phone: next.phone,
          card: next.paymentCard,
          ip: next.ipAddress,
          formField: next.sensitiveFields,
        },
        customPrivacyPatterns: next.customPatterns,
      })
      .catch((err) => {
        setStatusNote(err instanceof Error ? err.message : 'Could not save privacy settings.');
      });
  };

  const handleExportChange = (next: ExportDefaultsConfig) => {
    setExportDefaults(next);
    if (filenameTimerRef.current !== null) {
      window.clearTimeout(filenameTimerRef.current);
    }
    filenameTimerRef.current = window.setTimeout(() => {
      filenameTimerRef.current = null;
      void prefsStore
        .set({
          defaultExportFormat: next.format,
          defaultExportQuality: next.quality,
          exportScale: next.scale,
          defaultFilenamePattern: next.filenamePattern.trim() || 'psnap-{domain}-{date}-{time}',
        })
        .catch((err) => {
          if (mountedRef.current) {
            setStatusNote(err instanceof Error ? err.message : 'Could not save export defaults.');
          }
        });
    }, 250);
  };

  const handleChangeBudgetMb = async (mb: number) => {
    try {
      setBudgetMb(mb);
      await prefsStore.set({ storageBudgetMb: mb });
      await loadStorage(mb);
    } catch (err) {
      if (mountedRef.current) {
        setStatusNote(err instanceof Error ? err.message : 'Could not update storage budget.');
      }
    }
  };

  const handleCleanupCache = async (): Promise<string> => {
    setBusy(true);
    try {
      const res = await runGarbageCollection(undefined, {
        cleanOrphanTempAssets: true,
        pruneUnreferencedImages: true,
      });
      await loadStorage(budgetMb);
      return `Cleaned ${res.deletedThumbnailIds.length} thumbnails, ${res.deletedTempAssetIds.length} temp/orphan assets, and ${res.deletedJobIds.length} old jobs (${formatBytes(res.reclaimedBytes)} reclaimed).`;
    } finally {
      setBusy(false);
    }
  };

  const handleExportWorkspace = async () => {
    setBusy(true);
    try {
      const bytes = await exportWorkspaceArchive(undefined);
      const stamp = new Date().toISOString().slice(0, 10);
      downloadBytes(bytes, `psnap-workspace-${stamp}.psnap`, 'application/zip');
      setStatusNote('Workspace backup exported.');
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Could not export workspace.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportWorkspace = async (file: File) => {
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const res = await importArchive(undefined, bytes);
      await loadStorage(budgetMb);
      setStatusNote(
        `Restored ${res.importedCounts.projects} projects and ${res.importedCounts.captures} captures.`,
      );
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Could not restore workspace archive.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleEmulation = (enable: boolean) => {
    setEmulationEnabled(enable);
    void setDebuggerEmulationEnabled(enable)
      .then(() => {
        loadPermissions();
        setStatusNote(
          enable
            ? 'CDP Viewport Emulation enabled for user-initiated custom viewport captures.'
            : 'CDP Viewport Emulation disabled. Captures will use non-emulated fallback.',
        );
      })
      .catch((err) => {
        setEmulationEnabled(!enable);
        setStatusNote(err instanceof Error ? err.message : 'Could not update emulation setting.');
      });
  };

  const handleOpenShortcutsPage = () => {
    const url = 'chrome://extensions/shortcuts';
    const copyFallback = () => {
      void navigator.clipboard?.writeText(url).catch(() => undefined);
      setStatusNote(`Copied ${url} — open it in Chrome to edit shortcuts.`);
    };
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      void chrome.tabs.create({ url }).catch(copyFallback);
    } else {
      copyFallback();
    }
  };

  return (
    <div className="min-h-screen bg-[var(--surface-app)] text-[var(--text-primary)]">
      <header className="sticky top-0 z-[var(--z-sticky)] border-b border-[var(--border-subtle)] bg-[var(--surface-panel)]/95 px-5 py-3 backdrop-blur-xs">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <PSnapMark size={26} variant="badge" />
            <h1 className="text-base font-semibold tracking-tight">Settings</h1>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => openExtensionPage('library.html', true)}
            >
              Library
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => openExtensionPage('studio.html', true)}
            >
              Studio
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-4xl flex-col gap-5 px-5 py-6">
        {statusNote && (
          <div
            role="status"
            className="flex items-center justify-between rounded-[var(--radius-md)] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3.5 py-2 text-xs text-[var(--text-primary)]"
          >
            <span>{statusNote}</span>
            <Button size="sm" variant="ghost" onClick={() => setStatusNote(null)}>
              Dismiss
            </Button>
          </div>
        )}

        <AfterCaptureSection value={afterCapture} onChange={handleAfterCaptureChange} />
        <ThemeSection
          theme={theme}
          resolvedTheme={resolvedTheme}
          onChangeTheme={handleThemeChange}
        />
        <ShortcutsSection
          commands={commands}
          onRefresh={loadCommands}
          onOpenShortcutsPage={handleOpenShortcutsPage}
        />
        <PrivacyDefaultsSection value={privacy} onChange={handlePrivacyChange} />
        <ExportDefaultsSection value={exportDefaults} onChange={handleExportChange} />
        <StorageAndBackupSection
          usedBytes={usedBytes}
          budgetMb={budgetMb}
          onChangeBudgetMb={handleChangeBudgetMb}
          onCleanupCache={handleCleanupCache}
          onExportWorkspace={handleExportWorkspace}
          onImportWorkspace={handleImportWorkspace}
          busy={busy}
        />
        <PermissionsSection
          permissions={permissions}
          emulationEnabled={emulationEnabled}
          onRefresh={loadPermissions}
          onToggleEmulation={handleToggleEmulation}
        />
        <PrivacyPledgeSection />
      </main>
    </div>
  );
}
