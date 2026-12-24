import { zipSync, type Zippable } from 'fflate';
import {
  STUDIO_DOCUMENT_SCHEMA_VERSION,
  type ImageLayer,
  type StudioDocument,
  type StudioLayer,
  type TextLayer,
} from '@/domain/documents';
import type { ExportImageFormat, StepItem, StepSession } from '@/domain/recipes';
import {
  createExportZipBlob,
  runBatchExport,
  type BatchExportProgress,
} from '@/export/bundles/BatchExporter';
import {
  buildExportFilename,
  encodeCanvas,
  encodeImageData,
  getMimeTypeForFormat,
  type EncodedImage,
} from '@/export/encoders/ImageEncoders';
import { encodePdfBlob, type PdfImagePage, type PdfPageSize } from '@/export/encoders/PdfEncoder';
import {
  createRasterCanvas,
  get2DContext,
  type CanvasFactory,
  type CanvasLike,
} from '@/processing/raster/ImageOps';
import { sanitizeFilename } from '@/shared/utilities';
import { buildStepBadgeLayer, getStepDisplayNumber } from './StepSessionController';

export type StepGuideExportKind = 'individual' | 'combined' | 'pdf' | 'markdown';
export type StepCombinedLayout = 'vertical' | 'grid-2';

export interface StepAssetInput {
  readonly stepId: string;
  readonly assetId: string;
  readonly width: number;
  readonly height: number;
  readonly canvas?: CanvasLike;
  readonly imageData?: ImageData;
  readonly encodedBytes?: Uint8Array;
  readonly encodedFormat?: ExportImageFormat;
  readonly blob?: Blob;
}

export interface StepExportProgress {
  readonly phase: string;
  readonly completed: number;
  readonly total: number;
  readonly fraction: number;
}

export type DocumentToCanvasRenderer = (
  doc: StudioDocument,
  assets: ReadonlyMap<string, StepAssetInput>,
) => Promise<CanvasLike> | CanvasLike;

export interface StepExportOptions {
  readonly kind: StepGuideExportKind;
  readonly imageFormat?: ExportImageFormat;
  readonly quality?: number;
  readonly layout?: StepCombinedLayout;
  readonly pdfPageSize?: PdfPageSize;
  readonly theme?: 'dark' | 'light';
  readonly renderDocumentToCanvas?: DocumentToCanvasRenderer;
  readonly canvasFactory?: CanvasFactory;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: StepExportProgress) => void;
}

export interface StepExportResult {
  readonly kind: StepGuideExportKind;
  readonly filename: string;
  readonly mimeType: string;
  readonly blob: Blob;
  readonly files: readonly { filename: string; blob: Blob }[];
  readonly document?: StudioDocument;
  readonly markdown?: string;
}

const textEncoder = new TextEncoder();

function formatStepIndex(stepNumber: number): string {
  return String(stepNumber).padStart(2, '0');
}

function stepExtension(format: ExportImageFormat): string {
  return format === 'jpeg' ? 'jpg' : format;
}

function makeStepFilename(stepNumber: number, format: ExportImageFormat): string {
  return `step-${formatStepIndex(stepNumber)}.${stepExtension(format)}`;
}

function buildAssetMap(assets: readonly StepAssetInput[]): Map<string, StepAssetInput> {
  const map = new Map<string, StepAssetInput>();
  for (const asset of assets) {
    map.set(asset.stepId, asset);
    map.set(asset.assetId, asset);
  }
  return map;
}

function escapeMarkdownAlt(text: string): string {
  return text.replace(/[\[\]\r\n]+/g, ' ').trim() || 'Step screenshot';
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error('Step guide export cancelled.');
  }
}

function assertNonEmptySteps(session: StepSession): void {
  if (session.steps.length === 0) {
    throw new Error('Cannot export an empty Step Builder guide. Capture at least one step.');
  }
}

async function decodeBlobToCanvas(
  blob: Blob,
  fallbackWidth: number,
  fallbackHeight: number,
  canvasFactory?: CanvasFactory,
): Promise<CanvasLike> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try {
      const w = Math.max(1, bitmap.width || fallbackWidth);
      const h = Math.max(1, bitmap.height || fallbackHeight);
      const canvas = createRasterCanvas(w, h, canvasFactory);
      get2DContext(canvas).drawImage(bitmap as CanvasImageSource, 0, 0, w, h);
      return canvas;
    } finally {
      bitmap.close();
    }
  }

  if (typeof Image !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode step image blob.'));
        el.src = url;
      });
      const w = Math.max(1, img.naturalWidth || img.width || fallbackWidth);
      const h = Math.max(1, img.naturalHeight || img.height || fallbackHeight);
      const canvas = createRasterCanvas(w, h, canvasFactory);
      get2DContext(canvas).drawImage(img, 0, 0, w, h);
      return canvas;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  throw new Error('Image decoding is unavailable in this environment.');
}

function getSourceBlob(asset: StepAssetInput): Blob | null {
  if (asset.blob) return asset.blob;
  if (asset.encodedBytes) {
    const copy = new Uint8Array(asset.encodedBytes.byteLength);
    copy.set(asset.encodedBytes);
    return new Blob([copy], { type: getMimeTypeForFormat(asset.encodedFormat ?? 'png') });
  }
  return null;
}

function drawWrappedText(
  ctx: ReturnType<typeof get2DContext>,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  maxHeight: number,
  lineHeightPx: number,
  align: CanvasTextAlign,
): void {
  const drawX = align === 'center' ? x + maxWidth / 2 : align === 'right' ? x + maxWidth : x;
  ctx.textAlign = align;
  ctx.textBaseline = 'top';

  const paragraphs = text.split(/\r?\n/);
  let cursorY = y;
  const maxBottom = y + Math.max(lineHeightPx, maxHeight);

  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      cursorY += lineHeightPx;
      if (cursorY + lineHeightPx > maxBottom) return;
      continue;
    }
    let line = words[0] ?? '';
    for (let i = 1; i < words.length; i += 1) {
      const word = words[i] ?? '';
      const candidate = `${line} ${word}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
      } else {
        ctx.fillText(line, drawX, cursorY, maxWidth);
        cursorY += lineHeightPx;
        if (cursorY + lineHeightPx > maxBottom) return;
        line = word;
      }
    }
    ctx.fillText(line, drawX, cursorY, maxWidth);
    cursorY += lineHeightPx;
    if (cursorY + lineHeightPx > maxBottom) return;
  }
}

async function resolveEncodedStep(
  step: StepItem,
  asset: StepAssetInput,
  format: ExportImageFormat,
  quality: number,
  canvasFactory?: CanvasFactory,
): Promise<{ filename: string; bytes: Uint8Array; blob: Blob; mimeType: string }> {
  const stepNum = getStepDisplayNumber(step);
  const filename = makeStepFilename(stepNum, format);
  const mimeType = getMimeTypeForFormat(format);

  if (asset.encodedBytes && (!asset.encodedFormat || asset.encodedFormat === format)) {
    const copy = new Uint8Array(asset.encodedBytes.byteLength);
    copy.set(asset.encodedBytes);
    return {
      filename,
      bytes: copy,
      blob: new Blob([copy], { type: mimeType }),
      mimeType,
    };
  }

  if (asset.blob && asset.blob.type === mimeType) {
    const bytes = new Uint8Array(await asset.blob.arrayBuffer());
    return { filename, bytes, blob: asset.blob, mimeType };
  }

  let encoded: EncodedImage;
  if (asset.canvas) {
    encoded = await encodeCanvas(asset.canvas, { format, quality, filename, canvasFactory });
  } else if (asset.imageData) {
    encoded = await encodeImageData(asset.imageData, { format, quality, filename, canvasFactory });
  } else {
    const sourceBlob = getSourceBlob(asset);
    if (!sourceBlob) {
      throw new Error(
        `Step ${stepNum} ("${step.title}") has no raster source available for export.`,
      );
    }
    const decoded = await decodeBlobToCanvas(sourceBlob, asset.width, asset.height, canvasFactory);
    try {
      encoded = await encodeCanvas(decoded, { format, quality, filename, canvasFactory });
    } finally {
      decoded.width = 0;
      decoded.height = 0;
    }
  }

  const bytes = new Uint8Array(await encoded.blob.arrayBuffer());
  return { filename, bytes, blob: encoded.blob, mimeType: encoded.mimeType };
}

/**
 * Generates clean Markdown documentation referencing relative `./assets/step-XX.<ext>` files.
 */
export function buildStepMarkdown(session: StepSession, assetFilenames: readonly string[]): string {
  const lines: string[] = [];
  lines.push(`# ${session.title.trim() || 'Step Guide'}`);
  lines.push('');
  if (session.description && session.description.trim().length > 0) {
    lines.push(session.description.trim());
    lines.push('');
  }

  session.steps.forEach((step, idx) => {
    const num = getStepDisplayNumber(step);
    const filename = assetFilenames[idx] ?? makeStepFilename(num, 'png');
    const alt = escapeMarkdownAlt(step.title);
    lines.push(`## ${num}. ${step.title.trim() || `Step ${num}`}`);
    lines.push('');
    lines.push(`![${alt}](./assets/${filename})`);
    if (step.caption.trim().length > 0) {
      lines.push('');
      lines.push(step.caption.trim());
    }
    lines.push('');
  });

  return lines.join('\n').trimEnd() + '\n';
}

/**
 * Builds an editable StudioDocument laying out all steps in a vertical or 2-column grid
 * with numbered step badges, titles, and captions.
 */
export function buildCombinedStepDocument(
  session: StepSession,
  assets: readonly StepAssetInput[],
  options: { layout?: StepCombinedLayout; theme?: 'dark' | 'light'; width?: number } = {},
): StudioDocument {
  const layout = options.layout ?? 'vertical';
  const theme = options.theme ?? 'dark';
  const isDark = theme === 'dark';
  const bgColor = isDark ? '#050507' : '#F6F6F9';
  const cardColor = isDark ? '#0C0C11' : '#FFFFFF';
  const textColor = isDark ? '#F4F4F8' : '#111116';
  const mutedColor = isDark ? '#9A9AAE' : '#52525B';
  const accentColor = '#B9A6FF';

  const assetMap = buildAssetMap(assets);
  const columns = layout === 'grid-2' ? 2 : 1;
  const padding = 48;
  const gap = 32;
  const headerHeight = session.description ? 96 : 64;
  const targetWidth = options.width ?? (columns === 2 ? 1600 : 1200);
  const colWidth = Math.floor((targetWidth - padding * 2 - gap * (columns - 1)) / columns);
  const imageInnerWidth = colWidth - 32;
  const cardHeaderH = 48;
  const cardCaptionH = 48;

  const layers: StudioLayer[] = [];
  const now = Date.now();

  const titleLayer: TextLayer = {
    id: `guide-title-${session.id}`,
    name: 'Guide Title',
    type: 'text',
    visible: true,
    locked: false,
    opacity: 1,
    transform: {
      x: padding,
      y: padding,
      width: targetWidth - padding * 2,
      height: 40,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
    },
    text: session.title,
    style: {
      fontFamily: 'Outfit, system-ui, sans-serif',
      fontSize: 28,
      fontWeight: 700,
      lineHeight: 1.25,
      color: textColor,
      align: 'left',
    },
  };
  layers.push(titleLayer);

  if (session.description) {
    layers.push({
      id: `guide-desc-${session.id}`,
      name: 'Guide Description',
      type: 'text',
      visible: true,
      locked: false,
      opacity: 1,
      transform: {
        x: padding,
        y: padding + 44,
        width: targetWidth - padding * 2,
        height: 36,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
      },
      text: session.description,
      style: {
        fontFamily: 'Outfit, system-ui, sans-serif',
        fontSize: 15,
        fontWeight: 400,
        lineHeight: 1.4,
        color: mutedColor,
        align: 'left',
      },
    });
  }

  let cursorY = padding + headerHeight;
  const rowCount = Math.ceil(session.steps.length / columns);

  for (let row = 0; row < rowCount; row += 1) {
    const rowSteps = session.steps.slice(row * columns, row * columns + columns);
    const imgHeights = rowSteps.map((step) => {
      const asset = assetMap.get(step.id) ?? assetMap.get(step.assetId);
      const srcW = Math.max(1, asset?.width ?? 1280);
      const srcH = Math.max(1, asset?.height ?? 720);
      const scale = Math.min(1, imageInnerWidth / srcW);
      return Math.max(120, Math.round(srcH * scale));
    });
    const maxImgH = Math.max(...imgHeights, 120);
    const rowHeight = cardHeaderH + maxImgH + cardCaptionH + 32;

    rowSteps.forEach((step, colIdx) => {
      const cardX = padding + colIdx * (colWidth + gap);
      const cardY = cursorY;
      const asset = assetMap.get(step.id) ?? assetMap.get(step.assetId);
      const srcW = Math.max(1, asset?.width ?? 1280);
      const srcH = Math.max(1, asset?.height ?? 720);
      const imgH = imgHeights[colIdx] ?? maxImgH;
      const imgW = Math.min(imageInnerWidth, Math.round(srcW * (imgH / srcH)));
      const imgX = cardX + 16 + Math.floor((imageInnerWidth - imgW) / 2);
      const imgY = cardY + cardHeaderH + 8;

      layers.push({
        id: `step-card-${step.id}`,
        name: `Step ${getStepDisplayNumber(step)} Card`,
        type: 'shape',
        shape: 'rect',
        visible: true,
        locked: false,
        opacity: 1,
        borderRadius: 12,
        fill: cardColor,
        stroke: { color: isDark ? '#FFFFFF1A' : '#1111161A', width: 1 },
        transform: {
          x: cardX,
          y: cardY,
          width: colWidth,
          height: rowHeight,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
        },
      });

      layers.push(
        buildStepBadgeLayer(
          step,
          { x: cardX + 16, y: cardY + 12 },
          { accentColor, textColor: '#050507', size: 28 },
        ),
      );

      layers.push({
        id: `step-title-${step.id}`,
        name: `Step ${getStepDisplayNumber(step)} Title`,
        type: 'text',
        visible: true,
        locked: false,
        opacity: 1,
        transform: {
          x: cardX + 54,
          y: cardY + 14,
          width: colWidth - 70,
          height: 28,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
        },
        text: step.title,
        style: {
          fontFamily: 'Outfit, system-ui, sans-serif',
          fontSize: 16,
          fontWeight: 600,
          lineHeight: 1.3,
          color: textColor,
          align: 'left',
        },
      });

      const imageLayer: ImageLayer = {
        id: `step-image-${step.id}`,
        name: `Step ${getStepDisplayNumber(step)} Screenshot`,
        type: 'image',
        assetId: step.assetId,
        fit: 'contain',
        visible: true,
        locked: false,
        opacity: 1,
        borderRadius: 8,
        transform: {
          x: imgX,
          y: imgY,
          width: imgW,
          height: imgH,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
        },
      };
      layers.push(imageLayer);

      if (step.caption.trim().length > 0) {
        layers.push({
          id: `step-caption-${step.id}`,
          name: `Step ${getStepDisplayNumber(step)} Caption`,
          type: 'text',
          visible: true,
          locked: false,
          opacity: 1,
          transform: {
            x: cardX + 16,
            y: imgY + maxImgH + 12,
            width: colWidth - 32,
            height: cardCaptionH,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
          },
          text: step.caption,
          style: {
            fontFamily: 'Outfit, system-ui, sans-serif',
            fontSize: 13,
            fontWeight: 400,
            lineHeight: 1.4,
            color: mutedColor,
            align: 'left',
          },
        });
      }
    });

    cursorY += rowHeight + gap;
  }

  const totalHeight = Math.max(400, cursorY - gap + padding);

  return {
    schemaVersion: STUDIO_DOCUMENT_SCHEMA_VERSION,
    id: `doc-guide-${session.id}`,
    name: session.title,
    canvas: {
      width: targetWidth,
      height: totalHeight,
      background: { type: 'solid', color: bgColor },
    },
    layers,
    createdAt: now,
    updatedAt: now,
    revision: 1,
  };
}

async function renderCombinedFallbackCanvas(
  doc: StudioDocument,
  assetMap: ReadonlyMap<string, StepAssetInput>,
  canvasFactory?: CanvasFactory,
): Promise<CanvasLike> {
  const canvas = createRasterCanvas(doc.canvas.width, doc.canvas.height, canvasFactory);
  const ctx = get2DContext(canvas);

  const bg = doc.canvas.background;
  ctx.fillStyle = bg.type === 'solid' ? bg.color : '#050507';
  ctx.fillRect(0, 0, doc.canvas.width, doc.canvas.height);

  for (const layer of doc.layers) {
    if (!layer.visible) continue;
    const { x, y, width, height } = layer.transform;
    ctx.save();
    ctx.globalAlpha = layer.opacity;

    if (layer.type === 'shape' && layer.shape === 'rect') {
      if (layer.fill) {
        ctx.fillStyle = layer.fill;
        ctx.fillRect(x, y, width, height);
      }
      if (layer.stroke) {
        ctx.strokeStyle = layer.stroke.color;
        ctx.lineWidth = layer.stroke.width;
        ctx.strokeRect(x, y, width, height);
      }
    } else if (layer.type === 'image') {
      const asset = assetMap.get(layer.assetId);
      if (asset?.canvas) {
        ctx.drawImage(asset.canvas as CanvasImageSource, x, y, width, height);
      } else if (asset?.imageData) {
        const tmp = createRasterCanvas(
          asset.imageData.width,
          asset.imageData.height,
          canvasFactory,
        );
        try {
          get2DContext(tmp).putImageData(asset.imageData, 0, 0);
          ctx.drawImage(tmp as CanvasImageSource, x, y, width, height);
        } finally {
          tmp.width = 0;
          tmp.height = 0;
        }
      } else if (asset) {
        const sourceBlob = getSourceBlob(asset);
        if (sourceBlob) {
          const decoded = await decodeBlobToCanvas(
            sourceBlob,
            asset.width,
            asset.height,
            canvasFactory,
          );
          try {
            ctx.drawImage(decoded as CanvasImageSource, x, y, width, height);
          } finally {
            decoded.width = 0;
            decoded.height = 0;
          }
        }
      }
    } else if (layer.type === 'annotation' && layer.kind === 'step') {
      const cx = x + width / 2;
      const cy = y + height / 2;
      const r = Math.min(width, height) / 2;
      ctx.fillStyle = layer.fill ?? '#B9A6FF';
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = layer.textColor ?? '#050507';
      ctx.font = `700 ${layer.fontSize ?? 14}px ${layer.fontFamily ?? 'sans-serif'}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(layer.stepNumber ?? 1), cx, cy);
    } else if (layer.type === 'text') {
      ctx.fillStyle = layer.style.color;
      ctx.font = `${layer.style.fontWeight} ${layer.style.fontSize}px ${layer.style.fontFamily}`;
      const lineHeightPx = Math.max(
        layer.style.fontSize,
        layer.style.fontSize * layer.style.lineHeight,
      );
      drawWrappedText(ctx, layer.text, x, y, width, height, lineHeightPx, layer.style.align);
    }

    ctx.restore();
  }

  return canvas;
}

async function toPdfPage(
  asset: StepAssetInput,
  pageSize?: PdfPageSize,
  canvasFactory?: CanvasFactory,
): Promise<PdfImagePage> {
  if (asset.encodedBytes && asset.encodedFormat === 'jpeg') {
    return {
      format: 'jpeg',
      data: asset.encodedBytes,
      width: asset.width,
      height: asset.height,
      pageSize,
    };
  }
  if (asset.blob && asset.blob.type === 'image/jpeg') {
    return {
      format: 'jpeg',
      data: new Uint8Array(await asset.blob.arrayBuffer()),
      width: asset.width,
      height: asset.height,
      pageSize,
    };
  }
  if (asset.imageData) {
    const rgba = new Uint8Array(
      asset.imageData.data.buffer,
      asset.imageData.data.byteOffset,
      asset.imageData.data.byteLength,
    );
    return {
      format: 'rgba',
      data: rgba,
      width: asset.imageData.width,
      height: asset.imageData.height,
      pageSize,
    };
  }
  if (asset.canvas) {
    const ctx = get2DContext(asset.canvas);
    const imgData = ctx.getImageData(0, 0, asset.canvas.width, asset.canvas.height);
    const rgba = new Uint8Array(
      imgData.data.buffer,
      imgData.data.byteOffset,
      imgData.data.byteLength,
    );
    return {
      format: 'rgba',
      data: rgba,
      width: asset.canvas.width,
      height: asset.canvas.height,
      pageSize,
    };
  }
  const sourceBlob = getSourceBlob(asset);
  if (sourceBlob) {
    const decoded = await decodeBlobToCanvas(sourceBlob, asset.width, asset.height, canvasFactory);
    try {
      const ctx = get2DContext(decoded);
      const imgData = ctx.getImageData(0, 0, decoded.width, decoded.height);
      const rgba = new Uint8Array(imgData.data.byteLength);
      rgba.set(
        new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength),
      );
      return {
        format: 'rgba',
        data: rgba,
        width: decoded.width,
        height: decoded.height,
        pageSize,
      };
    } finally {
      decoded.width = 0;
      decoded.height = 0;
    }
  }
  throw new Error(`Step asset "${asset.assetId}" cannot be converted to a PDF page.`);
}

/**
 * Exports a Step Builder guide in one of 4 formats:
 * 1) Individual numbered PNG/JPEG/WebP images
 * 2) Combined vertical or 2-column grid annotated guide image (StudioDocument)
 * 3) Multi-page offline PDF (via PdfEncoder)
 * 4) Markdown documentation ZIP (`README.md` + `./assets/step-XX.<ext>` via fflate)
 */
export async function exportStepGuide(
  session: StepSession,
  assets: readonly StepAssetInput[],
  options: StepExportOptions,
): Promise<StepExportResult> {
  assertNonEmptySteps(session);
  assertNotAborted(options.signal);

  const imageFormat: ExportImageFormat = options.imageFormat ?? 'png';
  const quality = options.quality ?? 0.92;
  const stem = sanitizeFilename(session.title, { fallback: 'psnap-guide' });
  const assetMap = buildAssetMap(assets);

  if (options.kind === 'individual') {
    const summary = await runBatchExport(
      session.steps.map((step) => {
        const stepNum = getStepDisplayNumber(step);
        const filename = makeStepFilename(stepNum, imageFormat);
        return {
          id: step.id,
          filename,
          run: async (signal: AbortSignal) => {
            assertNotAborted(signal);
            const asset = assetMap.get(step.id) ?? assetMap.get(step.assetId);
            if (!asset) {
              throw new Error(`Missing raster asset for Step ${stepNum}.`);
            }
            const encoded = await resolveEncodedStep(
              step,
              asset,
              imageFormat,
              quality,
              options.canvasFactory,
            );
            return encoded.blob;
          },
        };
      }),
      {
        signal: options.signal,
        concurrency: 2,
        stopOnError: true,
        onProgress: (p: BatchExportProgress) => {
          options.onProgress?.({
            phase: `Encoding ${p.currentFilename}`,
            completed: p.completed,
            total: p.total,
            fraction: p.fraction,
          });
        },
      },
    );

    if (summary.cancelled) {
      throw new Error('Step guide export cancelled.');
    }

    const files: Array<{ filename: string; blob: Blob }> = [];
    const zipEntries: Array<{ filename: string; bytes: Uint8Array }> = [];
    for (const item of summary.items) {
      if (!item.ok) {
        throw new Error(item.error);
      }
      files.push({ filename: item.filename, blob: item.result });
      zipEntries.push({
        filename: item.filename,
        bytes: new Uint8Array(await item.result.arrayBuffer()),
      });
    }

    const bundleBlob =
      files.length === 1 && files[0] ? files[0].blob : createExportZipBlob(zipEntries);
    const bundleFilename = files.length === 1 && files[0] ? files[0].filename : `${stem}-steps.zip`;

    return {
      kind: 'individual',
      filename: bundleFilename,
      mimeType: bundleBlob.type || 'application/zip',
      blob: bundleBlob,
      files,
    };
  }

  if (options.kind === 'combined') {
    options.onProgress?.({
      phase: 'Composing guide layout…',
      completed: 0,
      total: 2,
      fraction: 0.2,
    });
    const doc = buildCombinedStepDocument(session, assets, {
      layout: options.layout ?? 'vertical',
      theme: options.theme ?? 'dark',
    });
    assertNotAborted(options.signal);

    const renderedCanvas = options.renderDocumentToCanvas
      ? await options.renderDocumentToCanvas(doc, assetMap)
      : await renderCombinedFallbackCanvas(doc, assetMap, options.canvasFactory);

    const filename = buildExportFilename(`${stem}-guide`, imageFormat);
    const encoded = await encodeCanvas(renderedCanvas, {
      format: imageFormat,
      quality,
      filename,
      canvasFactory: options.canvasFactory,
    });
    if (!options.renderDocumentToCanvas) {
      renderedCanvas.width = 0;
      renderedCanvas.height = 0;
    }

    options.onProgress?.({
      phase: 'Combined guide exported.',
      completed: 2,
      total: 2,
      fraction: 1,
    });

    return {
      kind: 'combined',
      filename: encoded.filename,
      mimeType: encoded.mimeType,
      blob: encoded.blob,
      files: [{ filename: encoded.filename, blob: encoded.blob }],
      document: doc,
    };
  }

  if (options.kind === 'pdf') {
    const pages: PdfImagePage[] = [];
    for (let i = 0; i < session.steps.length; i += 1) {
      assertNotAborted(options.signal);
      const step = session.steps[i];
      if (!step) continue;
      const asset = assetMap.get(step.id) ?? assetMap.get(step.assetId);
      if (!asset) {
        throw new Error(`Missing raster asset for Step ${getStepDisplayNumber(step)}.`);
      }
      pages.push(await toPdfPage(asset, options.pdfPageSize ?? 'a4', options.canvasFactory));
      options.onProgress?.({
        phase: `Preparing PDF page ${i + 1} of ${session.steps.length}`,
        completed: i + 1,
        total: session.steps.length,
        fraction: (i + 1) / session.steps.length,
      });
    }

    const pdfBlob = encodePdfBlob(pages, {
      title: session.title,
      creator: 'P-Snap Step Builder',
      defaultPageSize: options.pdfPageSize ?? 'a4',
    });
    const filename = `${stem}.pdf`;

    return {
      kind: 'pdf',
      filename,
      mimeType: 'application/pdf',
      blob: pdfBlob,
      files: [{ filename, blob: pdfBlob }],
    };
  }

  // 'markdown' — README.md + ./assets/step-XX.<ext> ZIP via fflate
  const archiveEntries: Zippable = {};
  const assetFilenames: string[] = [];
  const files: Array<{ filename: string; blob: Blob }> = [];

  for (let i = 0; i < session.steps.length; i += 1) {
    assertNotAborted(options.signal);
    const step = session.steps[i];
    if (!step) continue;
    const asset = assetMap.get(step.id) ?? assetMap.get(step.assetId);
    if (!asset) {
      throw new Error(`Missing raster asset for Step ${getStepDisplayNumber(step)}.`);
    }
    const encoded = await resolveEncodedStep(
      step,
      asset,
      imageFormat,
      quality,
      options.canvasFactory,
    );
    assetFilenames.push(encoded.filename);
    // Relative assets path validated by makeStepFilename (alphanumeric/dash/dot only).
    archiveEntries[`assets/${encoded.filename}`] = [encoded.bytes, { level: 6 }];
    files.push({ filename: `assets/${encoded.filename}`, blob: encoded.blob });

    options.onProgress?.({
      phase: `Adding assets/${encoded.filename}`,
      completed: i + 1,
      total: session.steps.length + 1,
      fraction: (i + 1) / (session.steps.length + 1),
    });
  }

  const markdown = buildStepMarkdown(session, assetFilenames);
  const mdBytes = textEncoder.encode(markdown);
  archiveEntries['README.md'] = [mdBytes, { level: 6 }];
  files.unshift({
    filename: 'README.md',
    blob: new Blob([mdBytes], { type: 'text/markdown' }),
  });

  const zipBytes = zipSync(archiveEntries);
  const zipCopy = new Uint8Array(zipBytes.byteLength);
  zipCopy.set(zipBytes);
  const zipBlob = new Blob([zipCopy], { type: 'application/zip' });
  const filename = `${stem}-docs.zip`;

  options.onProgress?.({
    phase: 'Markdown ZIP ready.',
    completed: session.steps.length + 1,
    total: session.steps.length + 1,
    fraction: 1,
  });

  return {
    kind: 'markdown',
    filename,
    mimeType: 'application/zip',
    blob: zipBlob,
    files,
    markdown,
  };
}
