import { useMemo, useState } from 'react';
import type { RedactionLayer } from '@/domain/documents';
import {
  AlertTriangle,
  Check,
  EyeOff,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trash2,
} from '@/ui/icons';
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  IconButton,
  Input,
  Select,
  type BadgeVariant,
  type SelectOption,
} from '@/ui/primitives';
import { createId } from '@/shared';
import { maskSensitiveValue, validateCustomPattern } from './PiiScanner';
import {
  PRIVACY_DISCLAIMERS,
  candidatesToRedactionLayers,
  inspectSanitizationImpact,
  isSecureRedactionMode,
} from './RedactionWorkflow';
import type {
  CustomPrivacyPattern,
  PrivacyCandidate,
  PrivacyCategory,
  PrivacyConfidence,
  PrivacyRedactionMode,
  SanitizationImpactReport,
  SanitizationVerificationReport,
  SharedAssetChecker,
} from './types';

export interface PrivacyShieldPanelProps {
  assetId: string;
  candidates: PrivacyCandidate[];
  onCandidatesChange: (next: PrivacyCandidate[]) => void;
  /** Manually drawn Studio RedactionLayers on the active canvas. */
  manualRedactionLayers?: RedactionLayer[];
  onScan?: () => void;
  isScanning?: boolean;
  onApplyEditableMasks: (layers: RedactionLayer[], mode: PrivacyRedactionMode) => void;
  onPermanentSanitize: (options: {
    candidates: PrivacyCandidate[];
    manualRedactionLayers: RedactionLayer[];
    mode: PrivacyRedactionMode;
    upgradeVisualToOpaque: boolean;
    maskColor: string;
    saveAsCopy: boolean;
  }) => Promise<SanitizationVerificationReport>;
  sharedAssetChecker?: SharedAssetChecker;
  customPatterns?: CustomPrivacyPattern[];
  onCustomPatternsChange?: (next: CustomPrivacyPattern[]) => void;
  defaultMode?: PrivacyRedactionMode;
  /** Removes outer panel chrome and duplicate heading when mounted inside Studio's drawer. */
  compact?: boolean;
  className?: string;
}

const MODE_OPTIONS: ReadonlyArray<SelectOption<PrivacyRedactionMode>> = [
  { value: 'mask', label: 'Opaque Mask (Secure)' },
  { value: 'blur', label: 'Blur (Visual only — not secure)' },
  { value: 'pixelate', label: 'Pixelate (Visual only — not secure)' },
];

const CATEGORY_LABELS: Record<PrivacyCategory, string> = {
  email: 'Email',
  phone: 'Phone',
  card: 'Card',
  ipv4: 'IPv4',
  ipv6: 'IPv6',
  'form-field': 'Form Field',
  custom: 'Custom',
};

const CONFIDENCE_VARIANT: Record<PrivacyConfidence, BadgeVariant> = {
  high: 'error',
  medium: 'warning',
  low: 'neutral',
};

export function PrivacyShieldPanel({
  assetId,
  candidates,
  onCandidatesChange,
  manualRedactionLayers = [],
  onScan,
  isScanning = false,
  onApplyEditableMasks,
  onPermanentSanitize,
  sharedAssetChecker,
  customPatterns = [],
  onCustomPatternsChange,
  defaultMode = 'mask',
  compact = false,
  className = '',
}: PrivacyShieldPanelProps) {
  const [mode, setMode] = useState<PrivacyRedactionMode>(defaultMode);
  const [maskColor, setMaskColor] = useState('#050507');
  const [patternLabel, setPatternLabel] = useState('');
  const [patternExpr, setPatternExpr] = useState('');
  const [testSample, setTestSample] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [impact, setImpact] = useState<SanitizationImpactReport | null>(null);
  const [isSanitizing, setIsSanitizing] = useState(false);
  const [upgradeVisualToOpaque, setUpgradeVisualToOpaque] = useState(true);
  const [saveAsCopy, setSaveAsCopy] = useState(false);
  const [lastReport, setLastReport] = useState<SanitizationVerificationReport | null>(null);

  const selectedCandidates = useMemo(
    () => candidates.filter((candidate) => candidate.selected),
    [candidates],
  );
  const activeManualLayers = useMemo(
    () => manualRedactionLayers.filter((layer) => layer.visible && !layer.sanitized),
    [manualRedactionLayers],
  );
  const canSanitize = selectedCandidates.length > 0 || activeManualLayers.length > 0;
  const allSelected = candidates.length > 0 && selectedCandidates.length === candidates.length;
  const isModeSecure = isSecureRedactionMode(mode);

  const patternValidation = useMemo(
    () => (patternExpr.trim() ? validateCustomPattern(patternExpr) : null),
    [patternExpr],
  );

  const testMatchSummary = useMemo(() => {
    if (!patternValidation?.valid || !patternValidation.compiled || !testSample) {
      return null;
    }
    const clone = new RegExp(patternValidation.compiled.source, patternValidation.compiled.flags);
    const previews: string[] = [];
    let count = 0;
    let match: RegExpExecArray | null = clone.exec(testSample);
    while (match !== null && count < 20) {
      if (match[0].length === 0) {
        clone.lastIndex += 1;
      } else {
        count += 1;
        if (previews.length < 3) {
          previews.push(maskSensitiveValue(match[0], 'custom'));
        }
      }
      match = clone.exec(testSample);
    }
    return { count, previews };
  }, [patternValidation, testSample]);

  const toggleCandidate = (id: string) => {
    onCandidatesChange(
      candidates.map((candidate) =>
        candidate.id === id ? { ...candidate, selected: !candidate.selected } : candidate,
      ),
    );
  };

  const setAllSelected = (selected: boolean) => {
    onCandidatesChange(candidates.map((candidate) => ({ ...candidate, selected })));
  };

  const handleAddPattern = () => {
    if (!onCustomPatternsChange || !patternValidation?.valid) return;
    const next: CustomPrivacyPattern = {
      id: createId('pat'),
      label: patternLabel.trim() || 'Custom rule',
      pattern: patternExpr.trim(),
      flags: 'i',
      enabled: true,
    };
    onCustomPatternsChange([...customPatterns, next]);
    setPatternLabel('');
    setPatternExpr('');
    setTestSample('');
    setStatusMessage(`Added custom pattern "${next.label}".`);
  };

  const handleRemovePattern = (id: string) => {
    if (!onCustomPatternsChange) return;
    onCustomPatternsChange(customPatterns.filter((item) => item.id !== id));
  };

  const handleApplyEditable = () => {
    const layers = candidatesToRedactionLayers(candidates, mode, { color: maskColor });
    onApplyEditableMasks(layers, mode);
    setStatusMessage(
      `Added ${layers.length} editable ${mode === 'mask' ? 'opaque mask' : `${mode} (visual only)`} layer${layers.length === 1 ? '' : 's'}.`,
    );
  };

  const handleOpenSanitizeConfirm = async () => {
    const report = await inspectSanitizationImpact(
      assetId,
      candidates,
      mode,
      sharedAssetChecker,
      activeManualLayers,
    );
    setImpact(report);
    setUpgradeVisualToOpaque(!report.isModeSecure);
    setSaveAsCopy(report.sharedReferences.length > 1);
    setConfirmOpen(true);
  };

  const handleConfirmSanitize = async () => {
    setIsSanitizing(true);
    try {
      const result = await onPermanentSanitize({
        candidates,
        manualRedactionLayers: activeManualLayers,
        mode,
        upgradeVisualToOpaque,
        maskColor,
        saveAsCopy,
      });
      setLastReport(result);
      setConfirmOpen(false);
      setStatusMessage(
        result.passed
          ? `Sanitized ${result.maskedCount} region${result.maskedCount === 1 ? '' : 's'} with 0 leaked pixels verified.`
          : 'Sanitization completed with warnings. Review the verification report.',
      );
    } finally {
      setIsSanitizing(false);
    }
  };

  return (
    <section
      aria-label="Privacy Shield"
      className={`flex h-full flex-col overflow-y-auto text-[var(--text-primary)] ${
        compact ? 'gap-3' : 'gap-4 bg-[var(--surface-panel)] p-4'
      } ${className}`}
    >
      {compact ? (
        onScan && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[var(--text-secondary)]">
              Scan the active page locally for sensitive items.
            </span>
            <Button
              size="sm"
              variant="secondary"
              loading={isScanning}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={onScan}
            >
              Scan Page
            </Button>
          </div>
        )
      ) : (
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
            <h2 className="text-sm font-semibold">Privacy Shield</h2>
          </div>
          {onScan && (
            <Button
              size="sm"
              variant="secondary"
              loading={isScanning}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={onScan}
            >
              Scan Page
            </Button>
          )}
        </div>
      )}

      {/* Mandatory heuristic disclaimer */}
      <div
        role="note"
        className="flex items-start gap-2 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-elevated)] p-2.5 text-xs text-[var(--text-secondary)]"
      >
        <AlertTriangle
          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-warning)]"
          aria-hidden="true"
        />
        <span>{PRIVACY_DISCLAIMERS.heuristic}</span>
      </div>

      {/* Mode selector */}
      <div className="flex flex-col gap-2">
        <Select
          label="Redaction Mode"
          options={MODE_OPTIONS}
          value={mode}
          onChange={(event) => setMode(event.target.value as PrivacyRedactionMode)}
        />
        {!isModeSecure && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[var(--radius-sm)] border border-[var(--status-warning)]/40 bg-[var(--status-warning-subtle)] p-2.5 text-xs text-[var(--status-warning)]"
          >
            <EyeOff className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{PRIVACY_DISCLAIMERS.visualOnly}</span>
          </div>
        )}
        {isModeSecure && (
          <label className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
            <span>Opaque Mask Color</span>
            <input
              type="color"
              value={maskColor}
              onChange={(event) => setMaskColor(event.target.value)}
              aria-label="Opaque mask color"
              className="h-6 w-10 cursor-pointer rounded-[var(--radius-xs)] border border-[var(--border-default)] bg-transparent"
            />
          </label>
        )}
      </div>

      {/* Candidate list */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            Detected ({selectedCandidates.length}/{candidates.length} selected)
          </span>
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              disabled={candidates.length === 0 || allSelected}
              onClick={() => setAllSelected(true)}
            >
              Select All
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={selectedCandidates.length === 0}
              onClick={() => setAllSelected(false)}
            >
              None
            </Button>
          </div>
        </div>

        {candidates.length === 0 ? (
          <EmptyState
            icon={<ShieldCheck className="h-5 w-5" />}
            title="No sensitive candidates detected"
            description="Run a local scan or add a custom pattern below. Always inspect captures manually before sharing."
          />
        ) : (
          <ul
            aria-label="Detected privacy candidates"
            className="flex max-h-60 flex-col gap-1.5 overflow-y-auto pr-1"
          >
            {candidates.map((candidate) => (
              <li key={candidate.id}>
                <label className="flex cursor-pointer items-start gap-2.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2.5 hover:border-[var(--border-default)]">
                  <input
                    type="checkbox"
                    checked={candidate.selected}
                    onChange={() => toggleCandidate(candidate.id)}
                    className="mt-0.5 h-4 w-4 accent-[var(--accent-primary)]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="neutral">
                        {candidate.patternLabel ?? CATEGORY_LABELS[candidate.category]}
                      </Badge>
                      <Badge variant={CONFIDENCE_VARIANT[candidate.confidence]}>
                        {candidate.confidence}
                      </Badge>
                    </div>
                    <div className="mt-1 truncate font-mono text-xs text-[var(--text-primary)]">
                      {candidate.maskedPreview}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      {candidate.reason}
                    </div>
                  </div>
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Custom pattern tester */}
      <div className="flex flex-col gap-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-app)]/50 p-3">
        <div className="text-xs font-medium text-[var(--text-secondary)]">
          Custom Pattern Tester
        </div>
        <Input
          label="Rule Label"
          placeholder="e.g. Internal Ticket ID"
          value={patternLabel}
          onChange={(event) => setPatternLabel(event.target.value)}
        />
        <Input
          label="Regex Pattern"
          placeholder="e.g. PROJ-\d{4,6}"
          value={patternExpr}
          onChange={(event) => setPatternExpr(event.target.value)}
          error={
            patternValidation && !patternValidation.valid ? patternValidation.error : undefined
          }
          helperText={
            patternValidation?.valid
              ? patternValidation.warning
              : 'Runs locally with length and backtracking guards.'
          }
        />
        <Input
          label="Test Sample (never logged)"
          placeholder="Paste sample text to preview masked match count"
          value={testSample}
          onChange={(event) => setTestSample(event.target.value)}
        />
        {testMatchSummary && (
          <div className="text-xs text-[var(--text-secondary)]">
            Matches:{' '}
            <span className="font-mono text-[var(--text-primary)]">{testMatchSummary.count}</span>
            {testMatchSummary.previews.length > 0 && (
              <span className="ml-2 font-mono text-[var(--text-muted)]">
                ({testMatchSummary.previews.join(', ')})
              </span>
            )}
          </div>
        )}
        {onCustomPatternsChange && (
          <Button
            size="sm"
            variant="secondary"
            disabled={!patternValidation?.valid}
            leftIcon={<Plus className="h-3.5 w-3.5" />}
            onClick={handleAddPattern}
          >
            Add Rule
          </Button>
        )}
        {customPatterns.length > 0 && (
          <ul className="mt-1 flex flex-col gap-1" aria-label="Saved custom patterns">
            {customPatterns.map((entry) => (
              <li
                key={entry.id}
                className="flex items-center justify-between gap-2 rounded-[var(--radius-xs)] border border-[var(--border-subtle)] px-2 py-1 text-xs"
              >
                <span className="truncate text-[var(--text-secondary)]">
                  {entry.label}:{' '}
                  <code className="font-mono text-[var(--text-primary)]">{entry.pattern}</code>
                </span>
                {onCustomPatternsChange && (
                  <IconButton
                    label={`Remove rule ${entry.label}`}
                    size="sm"
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                    onClick={() => handleRemovePattern(entry.id)}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Verification report */}
      {lastReport && (
        <div
          role="status"
          aria-live="polite"
          className={`flex flex-col gap-1 rounded-[var(--radius-sm)] border p-2.5 text-xs ${
            lastReport.passed
              ? 'border-[var(--status-success)]/40 bg-[var(--status-success-subtle)] text-[var(--status-success)]'
              : 'border-[var(--status-error)]/40 bg-[var(--status-error-subtle)] text-[var(--status-error)]'
          }`}
        >
          <div className="flex items-center gap-1.5 font-medium">
            {lastReport.passed ? (
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {lastReport.passed ? 'Pixel Verification Passed' : 'Verification Needs Review'}
            </span>
          </div>
          <div className="tabular-nums text-[var(--text-primary)]">
            Masked: {lastReport.maskedCount} | Checked pixels:{' '}
            {lastReport.checkedPixels.toLocaleString()} | Leaked pixels: {lastReport.leakedPixels}
          </div>
        </div>
      )}

      {statusMessage && (
        <div role="status" aria-live="polite" className="text-xs text-[var(--text-secondary)]">
          {statusMessage}
        </div>
      )}

      {/* Actions */}
      <div className="mt-auto flex flex-col gap-2 border-t border-[var(--border-subtle)] pt-3">
        {activeManualLayers.length > 0 && (
          <div className="flex items-center justify-between rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)]">
            <span>Manual canvas redactions</span>
            <Badge variant="accent" className="tabular-nums">
              {activeManualLayers.length}
            </Badge>
          </div>
        )}
        <Button
          variant="secondary"
          fullWidth
          disabled={selectedCandidates.length === 0}
          onClick={handleApplyEditable}
        >
          Apply Editable Masks
        </Button>
        <Button
          variant="danger"
          fullWidth
          disabled={!canSanitize}
          leftIcon={<ShieldCheck className="h-4 w-4" />}
          onClick={() => void handleOpenSanitizeConfirm()}
        >
          Permanent Sanitize…
        </Button>
      </div>

      {/* Confirmation dialog */}
      <Dialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Confirm Permanent Sanitization"
        description="Original pixel bytes in masked regions will be permanently overwritten and a new sanitized thumbnail will be generated."
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={isSanitizing}
              disabled={
                !impact ||
                impact.selectedCount === 0 ||
                (!impact.isModeSecure && !upgradeVisualToOpaque)
              }
              onClick={() => void handleConfirmSanitize()}
            >
              Sanitize Permanently
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-xs text-[var(--text-secondary)]">
          {impact?.warnings.map((warning, idx) => (
            <div
              key={idx}
              className="flex items-start gap-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2.5"
            >
              <AlertTriangle
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-warning)]"
                aria-hidden="true"
              />
              <span>{warning}</span>
            </div>
          ))}

          {impact && !impact.isModeSecure && (
            <label className="flex cursor-pointer items-start gap-2 rounded-[var(--radius-sm)] border border-[var(--status-warning)]/40 bg-[var(--status-warning-subtle)] p-2.5 text-[var(--status-warning)]">
              <input
                type="checkbox"
                checked={upgradeVisualToOpaque}
                onChange={(event) => setUpgradeVisualToOpaque(event.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--accent-primary)]"
              />
              <span>Upgrade visual blur/pixelate selections to secure opaque solid masks</span>
            </label>
          )}

          {impact && impact.sharedReferences.length > 0 && (
            <div className="flex flex-col gap-2">
              <label className="flex cursor-pointer items-start gap-2 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-elevated)] p-2.5 text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={saveAsCopy}
                  onChange={(event) => setSaveAsCopy(event.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[var(--accent-primary)]"
                />
                <span>
                  Save as sanitized copy (keep shared original untouched for other references)
                </span>
              </label>
              <div className="font-medium text-[var(--text-primary)]">
                Shared References ({impact.sharedReferences.length})
              </div>
              <ul className="max-h-32 flex flex-col gap-1 overflow-y-auto rounded-[var(--radius-sm)] border border-[var(--border-subtle)] p-2">
                {impact.sharedReferences.map((ref) => (
                  <li
                    key={`${ref.kind}:${ref.id}`}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="truncate text-[var(--text-primary)]">{ref.name}</span>
                    <Badge variant="neutral">{ref.kind}</Badge>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Dialog>
    </section>
  );
}
