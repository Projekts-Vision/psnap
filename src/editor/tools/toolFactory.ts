import { createId } from '@/shared/utilities';
import type { Point, Rectangle } from '@/domain/capture';
import type {
  AnnotationLayer,
  FrameLayer,
  ImageLayer,
  LayerTransform,
  RedactionLayer,
  ShapeLayer,
  StudioDocument,
  StudioLayer,
  TextLayer,
} from '@/domain/documents';
import type { StudioToolId } from './types';

export interface ToolCreationStyle {
  strokeColor?: string;
  fillColor?: string;
  strokeWidth?: number;
  fontSize?: number;
  fontFamily?: string;
  maskColor?: string;
}

const DEFAULT_STROKE = '#B9A6FF';
const DEFAULT_FILL = 'rgba(185, 166, 255, 0.14)';
const DEFAULT_MASK = '#050507';
const DEFAULT_FONT = 'Outfit, sans-serif';

export function normalizeDragRect(start: Point, end: Point, minSize = 12): Rectangle {
  const x = Math.min(start.x, end.x);
  const y = Math.min(start.y, end.y);
  const width = Math.max(minSize, Math.abs(end.x - start.x));
  const height = Math.max(minSize, Math.abs(end.y - start.y));
  return { x, y, width, height };
}

export function getNextStepNumber(doc: StudioDocument): number {
  let max = 0;
  for (const layer of doc.layers) {
    if (layer.type === 'annotation' && layer.kind === 'step') {
      max = Math.max(max, layer.stepNumber ?? 0);
    }
  }
  return max + 1;
}

export function createImageLayer(params: {
  assetId: string;
  name: string;
  width: number;
  height: number;
  canvasWidth: number;
  canvasHeight: number;
  padding?: number;
}): ImageLayer {
  const pad = params.padding ?? 64;
  const maxW = Math.max(120, params.canvasWidth - pad * 2);
  const maxH = Math.max(120, params.canvasHeight - pad * 2);
  const scale = Math.min(1, maxW / Math.max(1, params.width), maxH / Math.max(1, params.height));
  const width = Math.round(params.width * scale);
  const height = Math.round(params.height * scale);
  return {
    id: createId('layer'),
    type: 'image',
    name: params.name,
    assetId: params.assetId,
    fit: 'contain',
    visible: true,
    locked: false,
    opacity: 1,
    borderRadius: 12,
    transform: {
      x: Math.round((params.canvasWidth - width) / 2),
      y: Math.round((params.canvasHeight - height) / 2),
      width,
      height,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
    },
    shadow: {
      color: 'rgba(0, 0, 0, 0.45)',
      offsetX: 0,
      offsetY: 20,
      blur: 48,
      spread: 0,
    },
  };
}

export function createFrameLayer(params: {
  frameKind: FrameLayer['frameKind'];
  theme: FrameLayer['theme'];
  x: number;
  y: number;
  width: number;
  height: number;
  addressLabel?: string;
  childLayerIds?: string[];
}): FrameLayer {
  return {
    id: createId('frame'),
    type: 'frame',
    name: `${params.frameKind.charAt(0).toUpperCase()}${params.frameKind.slice(1)} Frame`,
    frameKind: params.frameKind,
    theme: params.theme,
    addressLabel: params.addressLabel ?? 'https://projektsvision.com',
    padding: 0,
    chromeHeight: params.frameKind === 'browser' ? 40 : 0,
    showControls: true,
    childLayerIds: params.childLayerIds ?? [],
    visible: true,
    locked: false,
    opacity: 1,
    borderRadius: 14,
    transform: {
      x: params.x,
      y: params.y,
      width: params.width,
      height: params.height,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
    },
    shadow: {
      color: 'rgba(0, 0, 0, 0.55)',
      offsetX: 0,
      offsetY: 24,
      blur: 60,
      spread: 0,
    },
  };
}

function baseTransform(rect: Rectangle): LayerTransform {
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
  };
}

/**
 * Builds a StudioLayer from a drawing tool gesture (start/end world coords or freehand points).
 * Returns null for non-creating tools (`select`, `hand`, `crop`).
 */
export function createLayerForTool(params: {
  tool: StudioToolId;
  doc: StudioDocument;
  start: Point;
  end: Point;
  points?: Point[];
  style?: ToolCreationStyle;
}): StudioLayer | null {
  const { tool, doc, start, end, style } = params;
  const strokeColor = style?.strokeColor ?? DEFAULT_STROKE;
  const fillColor = style?.fillColor ?? DEFAULT_FILL;
  const strokeWidth = style?.strokeWidth ?? 3;
  const fontFamily = style?.fontFamily ?? DEFAULT_FONT;
  const fontSize = style?.fontSize ?? 24;

  const rect = normalizeDragRect(start, end, tool === 'step' ? 36 : 24);

  switch (tool) {
    case 'select':
    case 'hand':
    case 'crop':
      return null;

    case 'text': {
      const layer: TextLayer = {
        id: createId('text'),
        type: 'text',
        name: 'Text',
        text: 'Add headline',
        visible: true,
        locked: false,
        opacity: 1,
        transform: baseTransform({
          x: start.x,
          y: start.y,
          width: Math.max(220, rect.width),
          height: Math.max(52, rect.height),
        }),
        style: {
          fontFamily,
          fontSize,
          fontWeight: 600,
          lineHeight: 1.25,
          color: '#F4F4F8',
          align: 'left',
        },
      };
      return layer;
    }

    case 'shape-rect':
    case 'shape-ellipse':
    case 'line': {
      const shape = tool === 'shape-rect' ? 'rect' : tool === 'shape-ellipse' ? 'ellipse' : 'line';
      const layer: ShapeLayer = {
        id: createId('shape'),
        type: 'shape',
        name: shape === 'rect' ? 'Rectangle' : shape === 'ellipse' ? 'Ellipse' : 'Line',
        shape,
        fill: shape === 'line' ? undefined : fillColor,
        stroke: { color: strokeColor, width: strokeWidth, lineCap: 'round', lineJoin: 'round' },
        borderRadius: shape === 'rect' ? 8 : undefined,
        visible: true,
        locked: false,
        opacity: 1,
        transform: baseTransform(rect),
        points:
          shape === 'line'
            ? [
                { x: start.x - rect.x, y: start.y - rect.y },
                { x: end.x - rect.x, y: end.y - rect.y },
              ]
            : undefined,
      };
      return layer;
    }

    case 'arrow':
    case 'curved-arrow':
    case 'measurement': {
      const localStart = { x: start.x - rect.x, y: start.y - rect.y };
      const localEnd = { x: end.x - rect.x, y: end.y - rect.y };
      const midX = (localStart.x + localEnd.x) / 2;
      const midY = (localStart.y + localEnd.y) / 2 - 42;
      const dist = Math.round(Math.hypot(end.x - start.x, end.y - start.y));
      const layer: AnnotationLayer = {
        id: createId('ann'),
        type: 'annotation',
        kind: tool,
        name: tool === 'arrow' ? 'Arrow' : tool === 'curved-arrow' ? 'Curved Arrow' : 'Measurement',
        visible: true,
        locked: false,
        opacity: 1,
        transform: baseTransform(rect),
        points: [localStart, localEnd],
        controlPoints: tool === 'curved-arrow' ? [{ x: midX, y: midY }] : undefined,
        arrowHead: tool === 'measurement' ? 'none' : 'triangle',
        measurementLabel: tool === 'measurement' ? `${dist} px` : undefined,
        stroke: { color: strokeColor, width: strokeWidth, lineCap: 'round', lineJoin: 'round' },
        fontFamily,
        fontSize: 13,
        textColor: '#F4F4F8',
      };
      return layer;
    }

    case 'freehand': {
      const raw = params.points && params.points.length > 1 ? params.points : [start, end];
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of raw) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
      const bounds: Rectangle = {
        x: minX - 6,
        y: minY - 6,
        width: Math.max(16, maxX - minX + 12),
        height: Math.max(16, maxY - minY + 12),
      };
      const layer: AnnotationLayer = {
        id: createId('ann'),
        type: 'annotation',
        kind: 'freehand',
        name: 'Freehand Stroke',
        visible: true,
        locked: false,
        opacity: 1,
        transform: baseTransform(bounds),
        points: raw.map((p) => ({ x: p.x - bounds.x, y: p.y - bounds.y })),
        stroke: { color: strokeColor, width: strokeWidth, lineCap: 'round', lineJoin: 'round' },
      };
      return layer;
    }

    case 'highlight': {
      const layer: AnnotationLayer = {
        id: createId('ann'),
        type: 'annotation',
        kind: 'highlight',
        name: 'Highlight',
        visible: true,
        locked: false,
        opacity: 0.42,
        borderRadius: 6,
        transform: baseTransform(rect),
        fill: '#FBBF24',
        stroke: { color: '#FBBF24', width: 0 },
      };
      return layer;
    }

    case 'step': {
      const stepNumber = getNextStepNumber(doc);
      const layer: AnnotationLayer = {
        id: createId('ann'),
        type: 'annotation',
        kind: 'step',
        name: `Step ${stepNumber}`,
        stepNumber,
        visible: true,
        locked: false,
        opacity: 1,
        transform: baseTransform({ x: start.x - 18, y: start.y - 18, width: 36, height: 36 }),
        fill: strokeColor,
        stroke: { color: '#050507', width: 2 },
        textColor: '#050507',
        fontFamily,
        fontSize: 16,
      };
      return layer;
    }

    case 'callout': {
      const layer: AnnotationLayer = {
        id: createId('ann'),
        type: 'annotation',
        kind: 'callout',
        name: 'Callout',
        text: 'Key detail',
        visible: true,
        locked: false,
        opacity: 1,
        borderRadius: 10,
        transform: baseTransform({
          x: start.x,
          y: start.y,
          width: Math.max(180, rect.width),
          height: Math.max(64, rect.height),
        }),
        fill: '#13131B',
        stroke: { color: strokeColor, width: 2 },
        textColor: '#F4F4F8',
        fontFamily,
        fontSize: 15,
      };
      return layer;
    }

    case 'magnifier': {
      const size = Math.max(96, Math.max(rect.width, rect.height));
      const layer: AnnotationLayer = {
        id: createId('ann'),
        type: 'annotation',
        kind: 'magnifier',
        name: 'Magnifier',
        visible: true,
        locked: false,
        opacity: 1,
        transform: baseTransform({ x: rect.x, y: rect.y, width: size, height: size }),
        magnification: 2,
        stroke: { color: strokeColor, width: 3 },
      };
      return layer;
    }

    case 'redact-blur':
    case 'redact-pixelate':
    case 'redact-mask': {
      const mode =
        tool === 'redact-blur' ? 'blur' : tool === 'redact-pixelate' ? 'pixelate' : 'mask';
      const layer: RedactionLayer = {
        id: createId('redact'),
        type: 'redaction',
        name:
          mode === 'mask' ? 'Security Mask' : mode === 'blur' ? 'Visual Blur' : 'Visual Pixelate',
        mode,
        intensity: mode === 'blur' ? 16 : mode === 'pixelate' ? 12 : undefined,
        color: mode === 'mask' ? (style?.maskColor ?? DEFAULT_MASK) : undefined,
        sanitized: false,
        visible: true,
        locked: false,
        opacity: 1,
        borderRadius: mode === 'mask' ? 4 : 6,
        transform: baseTransform(rect),
      };
      return layer;
    }
  }
}

export function applyResizeDelta(
  initial: LayerTransform,
  handle: string,
  dx: number,
  dy: number,
  preserveAspect = false,
): LayerTransform {
  let { x, y, width, height } = initial;
  const minSize = 12;

  if (handle.includes('e')) width = Math.max(minSize, initial.width + dx);
  if (handle.includes('s')) height = Math.max(minSize, initial.height + dy);
  if (handle.includes('w')) {
    const nextW = Math.max(minSize, initial.width - dx);
    x = initial.x + (initial.width - nextW);
    width = nextW;
  }
  if (handle.includes('n')) {
    const nextH = Math.max(minSize, initial.height - dy);
    y = initial.y + (initial.height - nextH);
    height = nextH;
  }

  if (preserveAspect && initial.height > 0 && initial.width > 0) {
    const ratio = initial.width / initial.height;
    if (handle === 'n' || handle === 's') {
      width = Math.max(minSize, height * ratio);
    } else {
      height = Math.max(minSize, width / ratio);
    }
  }

  return { ...initial, x, y, width, height };
}

export function computeRotationDegrees(center: Point, pointer: Point, snapTo15 = false): number {
  const rad = Math.atan2(pointer.y - center.y, pointer.x - center.x);
  let deg = (rad * 180) / Math.PI + 90;
  if (snapTo15) deg = Math.round(deg / 15) * 15;
  return ((deg + 540) % 360) - 180;
}
