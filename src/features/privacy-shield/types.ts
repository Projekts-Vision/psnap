export type PrivacyCategory =
  'email' | 'phone' | 'card' | 'ipv4' | 'ipv6' | 'form-field' | 'custom';

export type PrivacyRedactionMode = 'mask' | 'blur' | 'pixelate';

export type PrivacyConfidence = 'high' | 'medium' | 'low';

export interface PrivacyRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CustomPrivacyPattern {
  id: string;
  label: string;
  pattern: string;
  flags?: string;
  enabled: boolean;
}

export interface TextCandidateInput {
  id?: string;
  text: string;
  rect: PrivacyRect;
  source?: 'dom-text' | 'attribute';
}

export interface FormFieldDescriptor {
  id?: string;
  tagName: string;
  type?: string;
  name?: string;
  autocomplete?: string;
  label?: string;
  rect: PrivacyRect;
  hasValue?: boolean;
}

export interface PrivacyScanInput {
  textNodes: TextCandidateInput[];
  formFields: FormFieldDescriptor[];
  customPatterns?: CustomPrivacyPattern[];
  enabledCategories?: Partial<Record<PrivacyCategory, boolean>>;
}

export interface PrivacyCandidate {
  id: string;
  category: PrivacyCategory;
  /** Redacted preview only — never contains the full unmasked sensitive string. */
  maskedPreview: string;
  confidence: PrivacyConfidence;
  rect: PrivacyRect;
  selected: boolean;
  reason: string;
  patternLabel?: string;
}

export interface CustomPatternValidation {
  valid: boolean;
  error?: string;
  warning?: string;
  compiled?: RegExp;
}

export interface PatternScanError {
  id: string;
  label: string;
  error: string;
}

export interface PrivacyScanResult {
  candidates: PrivacyCandidate[];
  patternErrors: PatternScanError[];
  scannedNodes: number;
  scannedFormFields: number;
}

export interface SharedAssetReference {
  kind: 'project' | 'capture' | 'brand-kit';
  id: string;
  name: string;
}

export interface SharedAssetChecker {
  getReferences(assetId: string): Promise<SharedAssetReference[]>;
}

export interface CaptureCoordinateMeta {
  devicePixelRatio: number;
  scrollX?: number;
  scrollY?: number;
  /** When true, treat incoming viewport rects as targeting a full-page document raster. */
  isDocumentSpace?: boolean;
}

export interface ImageLayerGeometry {
  transform: {
    x: number;
    y: number;
    width: number;
    height: number;
    scaleX?: number;
    scaleY?: number;
  };
  crop?: PrivacyRect;
  naturalWidth: number;
  naturalHeight: number;
}

export interface SanitizationImpactReport {
  assetId: string;
  selectedCount: number;
  mode: PrivacyRedactionMode;
  isModeSecure: boolean;
  sharedReferences: SharedAssetReference[];
  warnings: string[];
}

export interface SanitizationVerificationReport {
  passed: boolean;
  maskedCount: number;
  nonSecureVisualCount: number;
  leakedPixels: number;
  checkedPixels: number;
  warnings: string[];
  sharedReferences: SharedAssetReference[];
  verifiedAt: number;
}
