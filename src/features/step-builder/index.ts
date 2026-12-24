export {
  StepSessionController,
  buildStepBadgeLayer,
  createEmptyStepSession,
  createInMemoryStepStorage,
  getStepDisplayNumber,
  type AddCapturedStepInput,
  type StepSessionListener,
  type StepSessionStorageAdapter,
  type UpdateStepPatch,
} from './StepSessionController';

export {
  buildCombinedStepDocument,
  buildStepMarkdown,
  exportStepGuide,
  type DocumentToCanvasRenderer,
  type StepAssetInput,
  type StepCombinedLayout,
  type StepExportOptions,
  type StepExportProgress,
  type StepExportResult,
  type StepGuideExportKind,
} from './StepExporter';

export {
  StepBuilderPanel,
  type StepBuilderExportRequest,
  type StepBuilderPanelProps,
} from './StepBuilderPanel';
