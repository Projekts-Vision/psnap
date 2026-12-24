import { z } from 'zod';
import type { MessagePayloadMap, MessageResponseMap } from '@/messaging/contracts';
import { MESSAGE_SENDER_ALLOWLIST, messagePayloadSchemas } from '@/messaging/validation';
import { createValidatedMessageListener, type RegisteredRoute } from '@/messaging/transport';
import {
  createImageDataSafe,
  createRasterCanvas,
  cropRgba,
  get2DContext,
  resizeImageData,
  stitchTiles,
  type RawRgbaBuffer,
} from '@/processing/raster/ImageOps';
import { checkCanvasSafety } from '@/processing/raster/MemoryGuard';
import {
  sanitizeRasterBuffer,
  type SanitizationMask,
} from '@/processing/redaction/RasterSanitizer';
import { generateThumbnailFromImageData } from '@/processing/thumbnails/ThumbnailGenerator';
import { computePixelDiff } from '@/processing/workers/pixelDiff';
import { encodeImageData } from '@/export/encoders/ImageEncoders';
import { createLogger, PSNAP_ERROR_CODES, PSnapError } from '@/shared';
import { AssetRepository } from '@/storage/repositories';

const logger = createLogger('offscreen');
const assetsRepo = new AssetRepository();

function assertSafeAllocation(width: number, height: number, buffers = 2): void {
  const check = checkCanvasSafety(width, height, buffers);
  if (!check.safe) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.MEMORY_LIMIT_EXCEEDED,
      message: `Image dimensions ${width}x${height} exceed safe offscreen memory budget (${check.reason ?? 'limit exceeded'}).`,
      recoverable: true,
    });
  }
}

async function decodeBlobToRgba(blob: Blob): Promise<RawRgbaBuffer> {
  const bitmap = await createImageBitmap(blob);
  try {
    assertSafeAllocation(bitmap.width, bitmap.height, 2);
    const canvas = createRasterCanvas(bitmap.width, bitmap.height);
    try {
      const ctx = get2DContext(canvas);
      ctx.drawImage(bitmap, 0, 0);
      const imageData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      return {
        data: new Uint8ClampedArray(imageData.data),
        width: bitmap.width,
        height: bitmap.height,
      };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    bitmap.close();
  }
}

async function decodeDataUrlToRgba(
  dataUrl: string | undefined,
  assetId?: string,
): Promise<RawRgbaBuffer> {
  if (dataUrl && /^data:image\/(?:png|jpeg|webp);base64,/i.test(dataUrl)) {
    const response = await fetch(dataUrl);
    return decodeBlobToRgba(await response.blob());
  }
  if (assetId) {
    const blob = await assetsRepo.getAssetBlob(assetId);
    if (!blob) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.NOT_FOUND,
        message: `Asset "${assetId}" could not be found in local storage.`,
        recoverable: false,
      });
    }
    return decodeBlobToRgba(blob);
  }
  throw new PSnapError({
    code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
    message: 'Offscreen task requires a valid PNG, JPEG, or WebP sourceDataUrl or assetId.',
    recoverable: false,
  });
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return `data:${blob.type || 'image/png'};base64,${btoa(binary)}`;
}

const routes = new Map<string, RegisteredRoute>([
  [
    'offscreen:ping',
    {
      schema: z.object({}).passthrough(),
      policy: { allowedKinds: ['background', 'studio', 'library', 'popup', 'options'] },
      handler: () => ({ ready: true }),
    },
  ],
  [
    'offscreen:crop',
    {
      schema: messagePayloadSchemas['offscreen:crop'],
      policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['offscreen:crop'] },
      handler: async (rawPayload): Promise<MessageResponseMap['offscreen:crop']> => {
        const payload = rawPayload as MessagePayloadMap['offscreen:crop'];
        const src = await decodeDataUrlToRgba(payload.sourceDataUrl, payload.sourceAssetId);
        const cropped = cropRgba(src, payload.cropRect);
        const img = createImageDataSafe(cropped.data, cropped.width, cropped.height);
        const encoded = await encodeImageData(img, {
          format: payload.format,
          quality: payload.quality,
        });
        return {
          dataUrl: await blobToDataUrl(encoded.blob),
          byteSize: encoded.byteSize,
          dimensions: { width: encoded.width, height: encoded.height },
          mimeType: encoded.mimeType,
        };
      },
    },
  ],
  [
    'offscreen:stitch',
    {
      schema: messagePayloadSchemas['offscreen:stitch'],
      policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['offscreen:stitch'] },
      handler: async (rawPayload): Promise<MessageResponseMap['offscreen:stitch']> => {
        const payload = rawPayload as MessagePayloadMap['offscreen:stitch'];
        assertSafeAllocation(payload.pixelDimensions.width, payload.pixelDimensions.height, 2);
        const decodedTiles: Array<{ buffer: RawRgbaBuffer; x: number; y: number }> = [];
        for (const tile of payload.tiles) {
          const decoded = await decodeDataUrlToRgba(tile.dataUrl, tile.assetId);
          const cropped = cropRgba(decoded, tile.sourceCropRect);
          decodedTiles.push({
            buffer: cropped,
            x: tile.destRect.x,
            y: tile.destRect.y,
          });
        }
        const stitched = stitchTiles(
          payload.pixelDimensions.width,
          payload.pixelDimensions.height,
          decodedTiles,
        );
        const img = createImageDataSafe(stitched.data, stitched.width, stitched.height);
        const encoded = await encodeImageData(img, {
          format: payload.format,
          quality: payload.quality,
        });
        return {
          dataUrl: await blobToDataUrl(encoded.blob),
          byteSize: encoded.byteSize,
          dimensions: { width: encoded.width, height: encoded.height },
          mimeType: encoded.mimeType,
        };
      },
    },
  ],
  [
    'offscreen:encode',
    {
      schema: messagePayloadSchemas['offscreen:encode'],
      policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['offscreen:encode'] },
      handler: async (rawPayload): Promise<MessageResponseMap['offscreen:encode']> => {
        const payload = rawPayload as MessagePayloadMap['offscreen:encode'];
        const src = await decodeDataUrlToRgba(payload.sourceDataUrl, payload.sourceAssetId);
        let img = createImageDataSafe(src.data, src.width, src.height);
        if (payload.targetDimensions) {
          assertSafeAllocation(payload.targetDimensions.width, payload.targetDimensions.height, 2);
          img = resizeImageData(
            img,
            payload.targetDimensions.width,
            payload.targetDimensions.height,
          );
        }
        const encoded = await encodeImageData(img, {
          format: payload.format,
          quality: payload.quality,
        });
        return {
          dataUrl: await blobToDataUrl(encoded.blob),
          byteSize: encoded.byteSize,
          dimensions: { width: encoded.width, height: encoded.height },
          mimeType: encoded.mimeType,
        };
      },
    },
  ],
  [
    'offscreen:sanitize',
    {
      schema: messagePayloadSchemas['offscreen:sanitize'],
      policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['offscreen:sanitize'] },
      handler: async (rawPayload): Promise<MessageResponseMap['offscreen:sanitize']> => {
        const payload = rawPayload as MessagePayloadMap['offscreen:sanitize'];
        const src = await decodeDataUrlToRgba(payload.sourceDataUrl, payload.sourceAssetId);
        const masks: SanitizationMask[] = payload.regions.map((region, idx) => ({
          id: `mask-${idx}`,
          x: region.rect.x,
          y: region.rect.y,
          width: region.rect.width,
          height: region.rect.height,
          mode: region.mode,
          color: region.color,
          visible: true,
        }));
        const sanitized = sanitizeRasterBuffer(src, masks);
        const encoded = await encodeImageData(sanitized.imageData, {
          format: payload.format,
          quality: payload.quality,
        });
        return {
          dataUrl: await blobToDataUrl(encoded.blob),
          byteSize: encoded.byteSize,
          dimensions: { width: encoded.width, height: encoded.height },
          mimeType: encoded.mimeType,
          verifiedRemoved: sanitized.verification.passed,
        };
      },
    },
  ],
  [
    'offscreen:diff',
    {
      schema: messagePayloadSchemas['offscreen:diff'],
      policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['offscreen:diff'] },
      handler: async (rawPayload): Promise<MessageResponseMap['offscreen:diff']> => {
        const payload = rawPayload as MessagePayloadMap['offscreen:diff'];
        const [a, b] = await Promise.all([
          decodeDataUrlToRgba(payload.beforeDataUrl, payload.beforeAssetId),
          decodeDataUrlToRgba(payload.afterDataUrl, payload.afterAssetId),
        ]);
        const diff = computePixelDiff(
          {
            a: a.data,
            widthA: a.width,
            heightA: a.height,
            b: b.data,
            widthB: b.width,
            heightB: b.height,
          },
          {
            threshold: payload.threshold,
            generateHeatmap: true,
          },
        );
        const hmRgba = diff.heatmapRgba ?? new Uint8ClampedArray(diff.width * diff.height * 4);
        const hm = createImageDataSafe(hmRgba, diff.width, diff.height);
        const encoded = await encodeImageData(hm, { format: 'png' });
        return {
          mismatchPixels: diff.diffPixels,
          totalPixels: diff.totalPixels,
          mismatchRatio: diff.diffRatio,
          dimensionMismatch: diff.dimensionMismatch,
          diffDataUrl: await blobToDataUrl(encoded.blob),
        };
      },
    },
  ],
  [
    'offscreen:thumbnail',
    {
      schema: messagePayloadSchemas['offscreen:thumbnail'],
      policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['offscreen:thumbnail'] },
      handler: async (rawPayload): Promise<MessageResponseMap['offscreen:thumbnail']> => {
        const payload = rawPayload as MessagePayloadMap['offscreen:thumbnail'];
        const src = await decodeDataUrlToRgba(payload.sourceDataUrl, payload.assetId);
        const img = createImageDataSafe(src.data, src.width, src.height);
        const maxLongEdge = Math.max(payload.maxWidth, payload.maxHeight);
        const thumb = await generateThumbnailFromImageData(img, {
          maxLongEdge,
          preferredMimeType: payload.format === 'png' ? 'image/png' : 'image/webp',
        });
        return {
          dataUrl: await blobToDataUrl(thumb.blob),
          byteSize: thumb.byteSize,
          dimensions: { width: thumb.width, height: thumb.height },
          mimeType: thumb.mimeType,
        };
      },
    },
  ],
  [
    'offscreen:clipboard',
    {
      schema: messagePayloadSchemas['offscreen:clipboard'],
      policy: { allowedKinds: MESSAGE_SENDER_ALLOWLIST['offscreen:clipboard'] },
      handler: async (rawPayload): Promise<MessageResponseMap['offscreen:clipboard']> => {
        const payload = rawPayload as MessagePayloadMap['offscreen:clipboard'];
        if (
          typeof ClipboardItem === 'undefined' ||
          typeof navigator === 'undefined' ||
          typeof navigator.clipboard?.write !== 'function'
        ) {
          return {
            copied: false,
            error: 'ClipboardItem image write is unavailable in offscreen context.',
          };
        }
        try {
          if (!/^data:image\/png;base64,/i.test(payload.dataUrl)) {
            return {
              copied: false,
              error: 'Clipboard write requires a PNG data URL.',
            };
          }
          const resp = await fetch(payload.dataUrl);
          const blob = await resp.blob();
          const pngBlob =
            blob.type === 'image/png' ? blob : new Blob([blob], { type: 'image/png' });
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
          return { copied: true };
        } catch (err) {
          return {
            copied: false,
            error: err instanceof Error ? err.message : 'Clipboard write failed.',
          };
        }
      },
    },
  ],
]);

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  const listener = createValidatedMessageListener(routes);
  chrome.runtime.onMessage.addListener(listener);
  logger.info('Offscreen processor listener registered');
}
