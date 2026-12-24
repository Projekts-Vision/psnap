import type { Point, Rectangle } from '@/domain/capture';

export const STUDIO_DOCUMENT_SCHEMA_VERSION = 1;

export interface GradientStop {
  offset: number;
  color: string;
}

export type BackgroundDefinition =
  | { type: 'solid'; color: string }
  | { type: 'linear-gradient'; angleDeg: number; stops: GradientStop[] }
  | {
      type: 'radial-gradient';
      centerX: number;
      centerY: number;
      radius: number;
      stops: GradientStop[];
    }
  | { type: 'transparent' }
  | { type: 'texture'; textureId: string; baseColor?: string; opacity: number; scale: number }
  | {
      type: 'image';
      assetId: string;
      fit: 'cover' | 'contain' | 'tile';
      opacity: number;
      blur?: number;
    };

export interface LayerTransform {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
}

export interface ShadowStyle {
  color: string;
  offsetX: number;
  offsetY: number;
  blur: number;
  spread: number;
}

export interface StrokeStyle {
  color: string;
  width: number;
  dash?: number[];
  lineCap?: 'butt' | 'round' | 'square';
  lineJoin?: 'miter' | 'round' | 'bevel';
}

export interface TextStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
  letterSpacing?: number;
  color: string;
  align: 'left' | 'center' | 'right';
  verticalAlign?: 'top' | 'middle' | 'bottom';
  italic?: boolean;
  underline?: boolean;
}

export interface ImageFilters {
  brightness?: number;
  contrast?: number;
  saturation?: number;
  blur?: number;
}

export interface CanvasPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface GuideLine {
  id: string;
  axis: 'x' | 'y';
  position: number;
}

export interface BaseLayer {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  transform: LayerTransform;
  parentId?: string;
  borderRadius?: number;
  shadow?: ShadowStyle;
  metadata?: Readonly<Record<string, string | number | boolean>>;
}

export interface ImageLayer extends BaseLayer {
  type: 'image';
  assetId: string;
  fit: 'cover' | 'contain' | 'fill';
  crop?: Rectangle;
  border?: StrokeStyle;
  filters?: ImageFilters;
}

export interface TextLayer extends BaseLayer {
  type: 'text';
  text: string;
  style: TextStyle;
  backgroundColor?: string;
  padding?: CanvasPadding;
}

export type ShapeKind = 'rect' | 'ellipse' | 'line' | 'polygon' | 'star';

export interface ShapeLayer extends BaseLayer {
  type: 'shape';
  shape: ShapeKind;
  fill?: string;
  stroke?: StrokeStyle;
  points?: Point[];
}

export type AnnotationKind =
  | 'freehand'
  | 'line'
  | 'arrow'
  | 'curved-arrow'
  | 'rect'
  | 'ellipse'
  | 'label'
  | 'highlight'
  | 'step'
  | 'callout'
  | 'magnifier'
  | 'measurement';

export interface AnnotationLayer extends BaseLayer {
  type: 'annotation';
  kind: AnnotationKind;
  points?: Point[];
  controlPoints?: Point[];
  text?: string;
  stepNumber?: number;
  stroke: StrokeStyle;
  fill?: string;
  fontFamily?: string;
  fontSize?: number;
  textColor?: string;
  arrowHead?: 'none' | 'triangle' | 'open' | 'dot';
  magnification?: number;
  sourceRect?: Rectangle;
  measurementLabel?: string;
}

export type FrameKind = 'browser' | 'desktop' | 'mobile' | 'tablet' | 'window-minimal' | 'none';

export interface FrameLayer extends BaseLayer {
  type: 'frame';
  frameKind: FrameKind;
  theme: 'dark' | 'light' | 'custom';
  title?: string;
  addressLabel?: string;
  backgroundColor?: string;
  borderColor?: string;
  chromeHeight?: number;
  padding: number;
  showControls: boolean;
  childLayerIds: string[];
}

export type RedactionMode = 'blur' | 'pixelate' | 'mask';

export interface RedactionLayer extends BaseLayer {
  type: 'redaction';
  mode: RedactionMode;
  intensity?: number;
  color?: string;
  reason?: string;
  sanitized?: boolean;
  targetLayerId?: string;
}

export interface GroupLayer extends BaseLayer {
  type: 'group';
  childIds: string[];
  collapsed?: boolean;
}

export type StudioLayer =
  ImageLayer | TextLayer | ShapeLayer | AnnotationLayer | FrameLayer | RedactionLayer | GroupLayer;

export interface StudioCanvas {
  width: number;
  height: number;
  background: BackgroundDefinition;
  padding?: CanvasPadding;
  borderRadius?: number;
  shadow?: ShadowStyle;
  guides?: GuideLine[];
}

export interface StudioDocument {
  schemaVersion: number;
  id: string;
  name: string;
  canvas: StudioCanvas;
  layers: StudioLayer[];
  createdAt: number;
  updatedAt: number;
  revision: number;
}
