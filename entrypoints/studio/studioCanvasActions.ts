import {
  addLayer,
  type FrameKind,
  type FrameLayer,
  type ImageLayer,
  type StudioDocument,
} from '@/domain/documents';
import { createFrameLayer, createImageLayer, type StudioToolId } from '@/editor/tools';

export const TOOL_SHORTCUT_MAP: ReadonlyArray<{ combo: string; tool: StudioToolId }> = [
  { combo: 'v', tool: 'select' },
  { combo: 'h', tool: 'hand' },
  { combo: 'c', tool: 'crop' },
  { combo: 't', tool: 'text' },
  { combo: 'r', tool: 'shape-rect' },
  { combo: 'o', tool: 'shape-ellipse' },
  { combo: 'l', tool: 'line' },
  { combo: 'a', tool: 'arrow' },
  { combo: 'shift+a', tool: 'curved-arrow' },
  { combo: 'p', tool: 'freehand' },
  { combo: 'shift+h', tool: 'highlight' },
  { combo: 'n', tool: 'step' },
  { combo: 'b', tool: 'callout' },
  { combo: 'm', tool: 'magnifier' },
  { combo: 'd', tool: 'measurement' },
  { combo: 'x', tool: 'redact-mask' },
  { combo: 'shift+b', tool: 'redact-blur' },
  { combo: 'shift+x', tool: 'redact-pixelate' },
];

/**
 * Inserts a FrameLayer BEHIND the target ImageLayer (wrapping its bounds with procedural
 * bezel insets) and defaults addressLabel to the capture URL instead of a hardcoded domain.
 */
export function addFrameWrappingSelection(params: {
  doc: StudioDocument;
  kind: FrameKind;
  selectedImage: ImageLayer | undefined;
  addressLabel?: string;
}): { doc: StudioDocument; frame: FrameLayer } {
  const { doc, kind, selectedImage, addressLabel } = params;
  const chromeH = kind === 'browser' ? 40 : kind === 'window-minimal' ? 28 : 0;
  const padX = kind === 'mobile' ? 16 : kind === 'tablet' ? 22 : kind === 'desktop' ? 24 : 0;
  const padTop =
    kind === 'mobile' ? 32 : kind === 'tablet' ? 28 : kind === 'desktop' ? 24 : chromeH;
  const padBottom = kind === 'mobile' ? 28 : kind === 'tablet' ? 28 : kind === 'desktop' ? 68 : 0;

  let x: number;
  let y: number;
  let width: number;
  let height: number;

  if (selectedImage) {
    width = Math.min(doc.canvas.width - 24, selectedImage.transform.width + padX * 2);
    height = Math.min(doc.canvas.height - 24, selectedImage.transform.height + padTop + padBottom);
    x = Math.max(12, Math.min(doc.canvas.width - width - 12, selectedImage.transform.x - padX));
    y = Math.max(12, Math.min(doc.canvas.height - height - 12, selectedImage.transform.y - padTop));
  } else {
    width = Math.min(
      kind === 'mobile' ? 420 : kind === 'tablet' ? 768 : 960,
      doc.canvas.width - 80,
    );
    height = Math.min(kind === 'mobile' ? 800 : 600, doc.canvas.height - 80);
    x = Math.round((doc.canvas.width - width) / 2);
    y = Math.round((doc.canvas.height - height) / 2);
  }

  const frame = createFrameLayer({
    frameKind: kind,
    theme: 'dark',
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
    addressLabel: addressLabel ?? '',
    childLayerIds: selectedImage ? [selectedImage.id] : [],
  });
  frame.chromeHeight = chromeH;

  const targetIndex = selectedImage
    ? Math.max(
        0,
        doc.layers.findIndex((l) => l.id === selectedImage.id),
      )
    : undefined;
  return { doc: addLayer(doc, frame, targetIndex), frame };
}

export function buildDocumentForCaptures(
  captures: ReadonlyArray<{
    id: string;
    title: string;
    assetId: string;
    width: number;
    height: number;
  }>,
  baseDoc: StudioDocument,
): { doc: StudioDocument; selectedIds: string[] } {
  if (captures.length === 0) return { doc: baseDoc, selectedIds: [] };
  if (captures.length === 1) {
    const cap = captures[0]!;
    const canvasW = Math.max(1200, cap.width + 160);
    const canvasH = Math.max(760, cap.height + 160);
    const layer = createImageLayer({
      assetId: cap.assetId,
      name: cap.title || 'Capture',
      width: cap.width,
      height: cap.height,
      canvasWidth: canvasW,
      canvasHeight: canvasH,
      padding: 64,
    });
    const doc: StudioDocument = {
      ...baseDoc,
      name: cap.title || baseDoc.name,
      canvas: { ...baseDoc.canvas, width: canvasW, height: canvasH },
      layers: [layer],
      updatedAt: Date.now(),
      revision: 0,
    };
    return { doc, selectedIds: [layer.id] };
  }

  // Multi-region layout: arrange captures in a clean horizontal/grid spread.
  const gap = 36;
  const pad = 64;
  const maxW = Math.max(...captures.map((c) => c.width));
  const cols = Math.min(3, Math.ceil(Math.sqrt(captures.length)));
  const rows = Math.ceil(captures.length / cols);
  const cellW = Math.min(720, maxW);
  const cellH = Math.min(
    540,
    Math.max(...captures.map((c) => Math.round(c.height * (cellW / Math.max(1, c.width))))),
  );
  const canvasW = Math.max(1280, pad * 2 + cols * cellW + (cols - 1) * gap);
  const canvasH = Math.max(760, pad * 2 + rows * cellH + (rows - 1) * gap);

  const layers: ImageLayer[] = captures.map((cap, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const scale = Math.min(1, cellW / Math.max(1, cap.width), cellH / Math.max(1, cap.height));
    const w = Math.round(cap.width * scale);
    const h = Math.round(cap.height * scale);
    const base = createImageLayer({
      assetId: cap.assetId,
      name: cap.title || `Capture ${idx + 1}`,
      width: cap.width,
      height: cap.height,
      canvasWidth: cellW,
      canvasHeight: cellH,
      padding: 0,
    });
    return {
      ...base,
      transform: {
        ...base.transform,
        x: Math.round(pad + col * (cellW + gap) + (cellW - w) / 2),
        y: Math.round(pad + row * (cellH + gap) + (cellH - h) / 2),
        width: w,
        height: h,
      },
    };
  });

  return {
    doc: {
      ...baseDoc,
      name: `${captures[0]?.title ?? 'Multi-Capture'} (${captures.length})`,
      canvas: { ...baseDoc.canvas, width: canvasW, height: canvasH },
      layers,
      updatedAt: Date.now(),
      revision: 0,
    },
    selectedIds: layers.map((l) => l.id),
  };
}
