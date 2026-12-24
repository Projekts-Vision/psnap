import React from 'react';
import type { BrandKit } from '@/domain/brand-kits';
import type { RedactionLayer, StudioLayer } from '@/domain/documents';
import type { ViewportPreset } from '@/domain/presets';
import type { StepItem, StepSession } from '@/domain/recipes';
import {
  PrivacyShieldPanel,
  type CustomPrivacyPattern,
  type PrivacyCandidate,
  type PrivacyRedactionMode,
  type SanitizationVerificationReport,
  type SharedAssetChecker,
} from '@/features/privacy-shield';
import { DeveloperLensPanel, type ElementStyleMetrics } from '@/features/developer-lens';
import {
  BeforeAfterPanel,
  type BeforeAfterExportPayload,
  type ComparisonMediaInput,
} from '@/features/comparisons';
import { ResponsiveShowcasePanel, type ShowcaseLaunchConfig } from '@/features/responsive-showcase';
import {
  StepBuilderPanel,
  type StepBuilderExportRequest,
  type StepExportProgress,
} from '@/features/step-builder';
import { BrandKitsPanel, type UploadedBrandLogo } from '@/features/brand-kits';
import { X } from '@/ui/icons';
import { IconButton } from '@/ui/primitives';
import type { StudioDrawerId } from './studioTypes';

export interface StudioDrawersProps {
  activeDrawer: StudioDrawerId;
  onClose: () => void;
  activeAssetId: string;
  privacyCandidates: PrivacyCandidate[];
  manualRedactionLayers: RedactionLayer[];
  isScanningPrivacy: boolean;
  onScanPrivacy: () => void;
  customPatterns: CustomPrivacyPattern[];
  onCustomPatternsChange: (next: CustomPrivacyPattern[]) => void;
  onPrivacyCandidatesChange: (next: PrivacyCandidate[]) => void;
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
  devLensMetrics: ElementStyleMetrics | null;
  isInspectingDevLens: boolean;
  onInspectDevLens: () => void;
  onRenderDevLensLayers: (layers: StudioLayer[]) => void;
  onCopyCss: (css: string) => void;
  comparisonBefore: ComparisonMediaInput | null;
  comparisonAfter: ComparisonMediaInput | null;
  comparisonAssets: ComparisonMediaInput[];
  onSelectBefore: (asset: ComparisonMediaInput) => void;
  onSelectAfter: (asset: ComparisonMediaInput) => void;
  onSwapComparison: () => void;
  onRegisterHeatmapAsset: (
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
  ) => Promise<string | null>;
  onExportComparison: (payload: BeforeAfterExportPayload) => void;
  presets: readonly ViewportPreset[];
  showcaseStatus: 'idle' | 'capturing' | 'composing' | 'error';
  showcaseProgress: number;
  showcaseProgressLabel?: string;
  showcaseError: string | null;
  onLaunchShowcase: (config: ShowcaseLaunchConfig) => void;
  onCancelShowcase: () => void;
  stepSession: StepSession;
  stepThumbnails: Readonly<Record<string, string>>;
  isCapturingStep: boolean;
  isExportingStep: boolean;
  stepExportProgress: StepExportProgress | null;
  stepExportError: string | null;
  stepExportSuccess: string | null;
  onUpdateStepSessionMeta: (patch: { title?: string; description?: string }) => void;
  onCaptureNextStep: () => void;
  onAddCurrentCanvasStep: () => void;
  onUpdateStep: (stepId: string, patch: { title?: string; caption?: string }) => void;
  onReorderStep: (fromIndex: number, toIndex: number) => void;
  onRemoveStep: (stepId: string) => void;
  onExportStepGuide: (req: StepBuilderExportRequest) => void;
  onCancelStepExport: () => void;
  onAnnotateStep?: (step: StepItem) => void;
  brandKits: readonly BrandKit[];
  activeBrandKitId: string | null;
  onChangeBrandKits: (next: BrandKit[]) => void;
  onSelectActiveBrandKit: (kit: BrandKit) => void;
  onApplyBrandKit: (kit: BrandKit) => void;
  onUploadBrandLogo: (file: File) => Promise<UploadedBrandLogo | null>;
}

const DRAWER_TITLES: Record<Exclude<StudioDrawerId, null>, string> = {
  privacy: 'Privacy Shield',
  devlens: 'Developer Lens',
  compare: 'Before & After',
  showcase: 'Responsive Showcase',
  steps: 'Step Builder',
  'brand-kits': 'Brand Kits',
};

export function StudioDrawers(props: StudioDrawersProps): React.ReactElement | null {
  if (!props.activeDrawer) return null;

  return (
    <aside
      aria-label={DRAWER_TITLES[props.activeDrawer]}
      className="flex h-full w-[400px] shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--surface-panel)] shadow-[var(--shadow-md)]"
    >
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3">
        <h2 className="text-xs font-semibold text-[var(--text-primary)]">
          {DRAWER_TITLES[props.activeDrawer]}
        </h2>
        <IconButton
          icon={<X className="h-3.5 w-3.5" />}
          label={`Close ${DRAWER_TITLES[props.activeDrawer]}`}
          size="sm"
          onClick={props.onClose}
          className="h-6 w-6"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {props.activeDrawer === 'privacy' && (
          <PrivacyShieldPanel
            compact
            assetId={props.activeAssetId}
            candidates={props.privacyCandidates}
            manualRedactionLayers={props.manualRedactionLayers}
            isScanning={props.isScanningPrivacy}
            onScan={props.onScanPrivacy}
            customPatterns={props.customPatterns}
            onCustomPatternsChange={props.onCustomPatternsChange}
            onCandidatesChange={props.onPrivacyCandidatesChange}
            onApplyEditableMasks={props.onApplyEditableMasks}
            onPermanentSanitize={props.onPermanentSanitize}
            sharedAssetChecker={props.sharedAssetChecker}
          />
        )}

        {props.activeDrawer === 'devlens' && (
          <DeveloperLensPanel
            compact
            metrics={props.devLensMetrics}
            isInspecting={props.isInspectingDevLens}
            onInspectTab={props.onInspectDevLens}
            onRenderLayers={props.onRenderDevLensLayers}
            onCopyCss={props.onCopyCss}
          />
        )}

        {props.activeDrawer === 'compare' && (
          <BeforeAfterPanel
            compact
            before={props.comparisonBefore}
            after={props.comparisonAfter}
            availableAssets={props.comparisonAssets}
            onSelectBefore={props.onSelectBefore}
            onSelectAfter={props.onSelectAfter}
            onSwap={props.onSwapComparison}
            onRegisterHeatmapAsset={props.onRegisterHeatmapAsset}
            onExportComparison={props.onExportComparison}
          />
        )}

        {props.activeDrawer === 'showcase' && (
          <ResponsiveShowcasePanel
            compact
            presets={props.presets}
            status={props.showcaseStatus}
            progress={props.showcaseProgress}
            progressLabel={props.showcaseProgressLabel}
            error={props.showcaseError}
            onLaunch={props.onLaunchShowcase}
            onCancel={props.onCancelShowcase}
          />
        )}

        {props.activeDrawer === 'steps' && (
          <StepBuilderPanel
            compact
            session={props.stepSession}
            thumbnailUrls={props.stepThumbnails}
            isCapturing={props.isCapturingStep}
            isExporting={props.isExportingStep}
            exportProgress={props.stepExportProgress}
            exportError={props.stepExportError}
            exportSuccessMessage={props.stepExportSuccess}
            onUpdateSessionMeta={props.onUpdateStepSessionMeta}
            onCaptureNextStep={props.onCaptureNextStep}
            onAddCurrentCanvas={props.onAddCurrentCanvasStep}
            onUpdateStep={props.onUpdateStep}
            onReorderStep={props.onReorderStep}
            onRemoveStep={props.onRemoveStep}
            onAnnotateStep={props.onAnnotateStep}
            onExportGuide={props.onExportStepGuide}
            onCancelExport={props.onCancelStepExport}
          />
        )}

        {props.activeDrawer === 'brand-kits' && (
          <BrandKitsPanel
            compact
            kits={props.brandKits}
            activeKitId={props.activeBrandKitId}
            onChangeKits={props.onChangeBrandKits}
            onSelectActiveKit={props.onSelectActiveBrandKit}
            onApplyToStudio={props.onApplyBrandKit}
            onUploadLogo={props.onUploadBrandLogo}
          />
        )}
      </div>
    </aside>
  );
}
