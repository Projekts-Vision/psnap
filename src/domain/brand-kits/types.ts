export const BRAND_KIT_SCHEMA_VERSION = 1;

export interface BrandColors {
  primary: string;
  secondary: string;
  accent: string;
  background: string;
  surface: string;
  text: string;
  muted: string;
}

export interface BrandGradientStop {
  offset: number;
  color: string;
}

export interface BrandGradient {
  id: string;
  name: string;
  angleDeg: number;
  stops: BrandGradientStop[];
}

export interface BrandLogoRef {
  id: string;
  label: string;
  assetPath?: string;
  assetId?: string;
  variant: 'light' | 'dark' | 'mark';
}

export interface BrandFonts {
  heading: string;
  body: string;
  mono: string;
}

export interface BrandBackgroundPreset {
  id: string;
  name: string;
  type: 'solid' | 'gradient';
  color?: string;
  gradientId?: string;
  padding: number;
  borderRadius: number;
}

export interface BrandFrameStyle {
  kind: 'browser' | 'desktop' | 'mobile' | 'window-minimal' | 'none';
  backgroundColor: string;
  borderColor: string;
  borderRadius: number;
  showControls: boolean;
}

export interface BrandAnnotationStyle {
  strokeColor: string;
  fillColor: string;
  strokeWidth: number;
  fontFamily: string;
}

export interface BrandWatermarkConfig {
  enabled: boolean;
  text?: string;
  logoId?: string;
  position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  opacity: number;
}

export interface BrandKit {
  schemaVersion: number;
  id: string;
  name: string;
  description?: string;
  builtIn: boolean;
  colors: BrandColors;
  gradients: BrandGradient[];
  logos: BrandLogoRef[];
  fonts: BrandFonts;
  backgrounds: BrandBackgroundPreset[];
  frameStyle: BrandFrameStyle;
  annotationStyle: BrandAnnotationStyle;
  watermark?: BrandWatermarkConfig;
  canvasPresetIds: string[];
  filenamePattern: string;
  createdAt: number;
  updatedAt: number;
}
