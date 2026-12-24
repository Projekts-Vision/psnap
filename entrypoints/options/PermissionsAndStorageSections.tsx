import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { formatBytes } from '@/features/library';
import type { PermissionStatusEntry } from '@/platform/permissions';
import {
  AlertTriangle,
  Archive,
  ExternalLink,
  HardDrive,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from '@/ui/icons';
import { Badge, Button, Input, ProgressBar, Select, Switch } from '@/ui/primitives';

export interface StorageSectionProps {
  usedBytes: number;
  budgetMb: number;
  onChangeBudgetMb: (mb: number) => Promise<void>;
  onCleanupCache: () => Promise<string>;
  onExportWorkspace: () => Promise<void>;
  onImportWorkspace: (file: File) => Promise<void>;
  busy: boolean;
}

const BUDGET_PRESETS = [
  { value: '250', label: '250 MB' },
  { value: '500', label: '500 MB' },
  { value: '1024', label: '1 GB' },
  { value: '2048', label: '2 GB' },
  { value: 'custom', label: 'Custom...' },
];

export function StorageAndBackupSection({
  usedBytes,
  budgetMb,
  onChangeBudgetMb,
  onCleanupCache,
  onExportWorkspace,
  onImportWorkspace,
  busy,
}: StorageSectionProps) {
  const isPreset = [250, 500, 1024, 2048].includes(budgetMb);
  const [customMode, setCustomMode] = useState(!isPreset);
  const [customInput, setCustomInput] = useState(String(budgetMb));
  const [message, setMessage] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setCustomMode(![250, 500, 1024, 2048].includes(budgetMb));
    setCustomInput(String(budgetMb));
  }, [budgetMb]);

  const budgetBytes = Math.max(1, budgetMb) * 1024 * 1024;
  const pct = budgetBytes > 0 ? Math.min(100, Math.round((usedBytes / budgetBytes) * 100)) : 0;
  const tone = pct >= 90 ? 'error' : pct >= 75 ? 'warning' : 'accent';

  const handlePresetSelect = async (val: string) => {
    if (val === 'custom') {
      setCustomMode(true);
      setCustomInput(String(budgetMb));
      return;
    }
    setCustomMode(false);
    await onChangeBudgetMb(Number(val));
  };

  const applyCustomBudget = async () => {
    const parsed = Math.max(50, Math.min(16384, Math.round(Number(customInput) || 500)));
    setCustomInput(String(parsed));
    await onChangeBudgetMb(parsed);
    setMessage(`Storage budget updated to ${parsed} MB.`);
  };

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    await onImportWorkspace(file);
  };

  return (
    <section
      aria-labelledby="settings-storage-heading"
      className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-5"
    >
      <div className="flex items-start gap-2.5">
        <HardDrive className="mt-0.5 h-4 w-4 text-[var(--accent-primary)]" strokeWidth={1.75} />
        <div>
          <h2
            id="settings-storage-heading"
            className="text-base font-semibold text-[var(--text-primary)]"
          >
            Storage & Backup
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            All captures, projects, presets, and brand kits live locally in IndexedDB.
          </p>
        </div>
      </div>

      <div className="mt-4 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-app)] p-3.5">
        <div className="mb-2 flex items-center justify-between text-xs">
          <span className="text-[var(--text-secondary)]">Local usage</span>
          <span className="tabular-nums font-medium text-[var(--text-primary)]">
            {formatBytes(usedBytes)} / {formatBytes(budgetBytes)}
          </span>
        </div>
        <ProgressBar
          label="Storage usage"
          value={pct}
          max={100}
          tone={tone}
          hideLabel
          showPercent
        />
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="w-44">
          <Select
            label="Application budget"
            value={customMode ? 'custom' : String(budgetMb)}
            onChange={(e) => void handlePresetSelect(e.target.value)}
            options={BUDGET_PRESETS}
          />
        </div>
        {customMode && (
          <div className="flex items-end gap-2">
            <Input
              label="Custom MB (50–16384)"
              type="number"
              min={50}
              max={16384}
              tabularNums
              className="w-32"
              value={customInput}
              onChange={(e) => setCustomInput(e.target.value)}
            />
            <Button size="md" variant="secondary" onClick={() => void applyCustomBudget()}>
              Apply
            </Button>
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          leftIcon={<Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
          onClick={async () => {
            const result = await onCleanupCache();
            setMessage(result);
          }}
        >
          Clean orphan caches
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          leftIcon={<Archive className="h-3.5 w-3.5" strokeWidth={1.75} />}
          onClick={() => void onExportWorkspace()}
        >
          Backup Workspace (.psnap)
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".psnap,application/zip"
          onChange={handleImport}
          className="hidden"
          aria-hidden="true"
        />
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          leftIcon={<Upload className="h-3.5 w-3.5" strokeWidth={1.75} />}
          onClick={() => fileRef.current?.click()}
        >
          Restore (.psnap)
        </Button>
      </div>

      {message && (
        <p role="status" className="mt-3 text-xs text-[var(--status-success)]">
          {message}
        </p>
      )}

      <div className="mt-4 flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--status-warning)]/35 bg-[var(--status-warning-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)]">
        <AlertTriangle
          className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]"
          strokeWidth={1.75}
        />
        <p>
          Uninstalling P-Snap or clearing browser site data permanently removes all locally stored
          captures and projects. Export a <code className="font-[var(--font-mono)]">.psnap</code>{' '}
          backup regularly. Budgets are application targets, not guaranteed browser quotas.
        </p>
      </div>
    </section>
  );
}

export interface PermissionsSectionProps {
  permissions: readonly PermissionStatusEntry[];
  emulationEnabled: boolean;
  onRefresh: () => void;
  onToggleEmulation: (enable: boolean) => void;
}

export function PermissionsSection({
  permissions,
  emulationEnabled,
  onRefresh,
  onToggleEmulation,
}: PermissionsSectionProps) {
  return (
    <section
      aria-labelledby="settings-permissions-heading"
      className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="mt-0.5 h-4 w-4 text-[var(--accent-primary)]" strokeWidth={1.75} />
          <div>
            <h2
              id="settings-permissions-heading"
              className="text-base font-semibold text-[var(--text-primary)]"
            >
              Transparent permissions
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Zero blanket host permissions. Chrome MV3 requires static declaration for{' '}
              <code className="font-[var(--font-mono)]">debugger</code>; P-Snap gates it behind an
              explicit in-app toggle and only attaches during user-initiated emulation.
            </p>
          </div>
        </div>
        <Button
          size="sm"
          variant="ghost"
          leftIcon={<RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />}
          onClick={onRefresh}
        >
          Refresh
        </Button>
      </div>

      <div className="mt-4 flex flex-col gap-2.5">
        {permissions.map((perm) => (
          <div
            key={perm.name}
            className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-app)] p-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-[var(--text-primary)]">{perm.label}</span>
                <code className="text-[11px] font-[var(--font-mono)] text-[var(--text-muted)]">
                  {perm.name}
                </code>
                <Badge variant="neutral">manifest</Badge>
              </div>
              {perm.name === 'debugger' ? (
                <div className="flex items-center gap-2">
                  <Badge variant={emulationEnabled ? 'success' : 'warning'}>
                    {emulationEnabled ? 'Enabled' : 'Fallback mode'}
                  </Badge>
                  <Switch
                    aria-label="Enable CDP Viewport Emulation"
                    checked={emulationEnabled}
                    onCheckedChange={onToggleEmulation}
                  />
                </div>
              ) : (
                <Badge variant={perm.granted ? 'success' : 'neutral'}>
                  {perm.granted ? 'Active' : 'Manifest'}
                </Badge>
              )}
            </div>
            <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
              {perm.name === 'debugger'
                ? 'Enable CDP Viewport Emulation to let P-Snap temporarily attach Chrome DevTools Protocol for true device-metric rendering. Chrome displays its native debugging infobar while attached, and P-Snap always detaches on completion, cancel, or failure.'
                : perm.purpose}
            </p>
            <p className="mt-1 text-[11px] text-[var(--text-muted)]">
              When disabled or cancelled: {perm.fallback}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

export function PrivacyPledgeSection() {
  return (
    <section
      aria-labelledby="settings-pledge-heading"
      className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-5"
    >
      <h2
        id="settings-pledge-heading"
        className="text-base font-semibold text-[var(--text-primary)]"
      >
        Local-first privacy pledge
      </h2>
      <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
        P-Snap runs entirely on your device. No accounts, no telemetry, no analytics, no remote
        fonts, no advertisements, and no mandatory watermarks. Screenshots, URLs, and project data
        never leave your browser unless you explicitly export them.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <a
          href="https://github.com/Projekts-Vision/psnap/blob/main/PRIVACY.md"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
        >
          Privacy Policy
          <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
        </a>
        <a
          href="https://github.com/Projekts-Vision/psnap/blob/main/docs/permissions/permissions.md"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
        >
          Permission Reference
          <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
        </a>
        <a
          href="https://github.com/Projekts-Vision/psnap/blob/main/THIRD_PARTY_NOTICES.md"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
        >
          Third-Party Notices
          <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
        </a>
      </div>
    </section>
  );
}
