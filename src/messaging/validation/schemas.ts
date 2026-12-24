import { z } from 'zod';
import {
  captureDestinationSchema,
  captureModeSchema,
  captureRequestSchema,
  dimensionsSchema,
  pointSchema,
  rectangleSchema,
} from '@/domain/capture';
import { quickPreviewAnnotationSchema, studioDocumentSchema } from '@/domain/documents';
import { exportImageFormatSchema } from '@/domain/recipes';
import {
  PROTOCOL_VERSION,
  type MessageSenderRole,
  type MessageType,
  type PSnapMessage,
} from '@/messaging/contracts';
import { PSNAP_ERROR_CODES, serializedErrorSchema } from '@/shared/errors';
import {
  idSchema,
  nonNegativeIntSchema,
  positiveIntSchema,
  positiveNumberSchema,
  safeParseWithError,
  unitIntervalSchema,
  cssColorSchema,
  type SafeParseOutcome,
} from '@/shared/validation';

const baseEnvelopeShape = {
  protocolVersion: z.literal(PROTOCOL_VERSION),
  requestId: idSchema,
};

const overlayModeSchema = z.enum([
  'region',
  'multi-region',
  'element',
  'container',
  'clean-capture',
]);

const dataUrlSchema = z
  .string()
  .max(64 * 1024 * 1024)
  .regex(/^data:image\/(?:png|jpeg|webp);base64,/i, 'Expected image data URL.');

const offscreenTileInputSchema = z.object({
  assetId: idSchema.optional(),
  dataUrl: dataUrlSchema.optional(),
  sourceCropRect: rectangleSchema,
  destRect: rectangleSchema,
  segmentIndex: nonNegativeIntSchema,
});

const redactionMaskRegionSchema = z.object({
  rect: rectangleSchema,
  mode: z.enum(['blur', 'pixelate', 'mask']),
  color: cssColorSchema.optional(),
  intensity: positiveNumberSchema.max(100).optional(),
});

const extensionThemeSchema = z.enum(['dark', 'light', 'system']);

const privacyDetectorFlagsSchema = z
  .object({
    email: z.boolean(),
    phone: z.boolean(),
    card: z.boolean(),
    ip: z.boolean(),
    formField: z.boolean(),
  })
  .strict();

const privacyScanCategorySchema = z.enum([
  'email',
  'phone',
  'card',
  'ipv4',
  'ipv6',
  'form-field',
  'custom',
]);

const extensionSettingsPatchSchema = z
  .object({
    theme: extensionThemeSchema.optional(),
    defaultExportFormat: exportImageFormatSchema.optional(),
    defaultExportQuality: z.number().finite().min(0.1).max(1).optional(),
    defaultDelayMs: nonNegativeIntSchema.max(60000).optional(),
    defaultFilenamePattern: z.string().trim().min(1).max(160).optional(),
    storageBudgetMb: z.number().int().min(50).max(102400).optional(),
    enableSnapGuides: z.boolean().optional(),
    includeCursor: z.boolean().optional(),
    privacyAutoScan: z.boolean().optional(),
    exportScale: z.number().finite().min(0.5).max(4).optional(),
    customPrivacyPatterns: z.array(z.string().min(1).max(200)).max(50).optional(),
    privacyDetectors: privacyDetectorFlagsSchema.optional(),
    preferredCaptureDestination: captureDestinationSchema.optional(),
    autoCopyToClipboard: z.boolean().optional(),
    cleanCaptureFreezeAnimations: z.boolean().optional(),
    defaultScaleFactor: z.number().finite().min(0.5).max(4).optional(),
    storageWarningThresholdPct: z.number().int().min(50).max(99).optional(),
  })
  .strict();

const settingsKeySchema = z.enum([
  'theme',
  'defaultExportFormat',
  'defaultExportQuality',
  'defaultDelayMs',
  'defaultFilenamePattern',
  'storageBudgetMb',
  'enableSnapGuides',
  'includeCursor',
  'privacyAutoScan',
  'exportScale',
  'customPrivacyPatterns',
  'privacyDetectors',
  'preferredCaptureDestination',
  'autoCopyToClipboard',
  'cleanCaptureFreezeAnimations',
  'defaultScaleFactor',
  'storageWarningThresholdPct',
]);

function makeMsgSchema<TType extends MessageType, TPayload extends z.ZodTypeAny>(
  type: TType,
  payload: TPayload,
) {
  return z.object({
    ...baseEnvelopeShape,
    type: z.literal(type),
    payload,
  });
}

export const messagePayloadSchemas = {
  'capture:start': z.object({ request: captureRequestSchema }),
  'capture:cancel': z.object({ jobId: idSchema, reason: z.string().max(256).optional() }),
  'capture:status': z.object({
    jobId: idSchema.optional(),
    tabId: nonNegativeIntSchema.optional(),
  }),

  'overlay:start': z.object({
    jobId: idSchema,
    tabId: nonNegativeIntSchema,
    mode: overlayModeSchema,
    aspectRatio: positiveNumberSchema.max(20).optional(),
    showRulers: z.boolean().optional(),
    showMagnifier: z.boolean().optional(),
  }),
  'overlay:select': z.object({
    jobId: idSchema,
    regions: z.array(rectangleSchema).min(1).max(50),
    viewport: dimensionsSchema,
    devicePixelRatio: positiveNumberSchema.max(8),
  }),
  'overlay:pick-element': z.object({
    jobId: idSchema,
    selector: z.string().trim().min(1).max(512),
    rect: rectangleSchema,
    viewport: dimensionsSchema,
    devicePixelRatio: positiveNumberSchema.max(8),
    scrollable: z.boolean().optional(),
  }),
  'overlay:clean-capture': z.object({
    jobId: idSchema,
    hiddenSelectors: z.array(z.string().trim().min(1).max(256)).max(100),
    freezeAnimations: z.boolean(),
  }),
  'overlay:cancel': z.object({ jobId: idSchema, reason: z.string().max(256).optional() }),

  'offscreen:stitch': z.object({
    jobId: idSchema,
    pixelDimensions: dimensionsSchema,
    tiles: z.array(offscreenTileInputSchema).min(1).max(2000),
    format: exportImageFormatSchema,
    quality: unitIntervalSchema.optional(),
  }),
  'offscreen:crop': z.object({
    jobId: idSchema,
    sourceDataUrl: dataUrlSchema.optional(),
    sourceAssetId: idSchema.optional(),
    cropRect: rectangleSchema,
    format: exportImageFormatSchema,
    quality: unitIntervalSchema.optional(),
  }),
  'offscreen:encode': z.object({
    jobId: idSchema,
    sourceDataUrl: dataUrlSchema.optional(),
    sourceAssetId: idSchema.optional(),
    format: exportImageFormatSchema,
    quality: unitIntervalSchema.optional(),
    targetDimensions: dimensionsSchema.optional(),
  }),
  'offscreen:sanitize': z.object({
    jobId: idSchema,
    sourceDataUrl: dataUrlSchema.optional(),
    sourceAssetId: idSchema.optional(),
    regions: z.array(redactionMaskRegionSchema).max(500),
    format: exportImageFormatSchema,
    quality: unitIntervalSchema.optional(),
  }),
  'offscreen:diff': z.object({
    jobId: idSchema,
    beforeAssetId: idSchema.optional(),
    afterAssetId: idSchema.optional(),
    beforeDataUrl: dataUrlSchema.optional(),
    afterDataUrl: dataUrlSchema.optional(),
    threshold: unitIntervalSchema.optional(),
  }),
  'offscreen:thumbnail': z.object({
    assetId: idSchema,
    sourceDataUrl: dataUrlSchema.optional(),
    maxWidth: positiveIntSchema.max(2048),
    maxHeight: positiveIntSchema.max(2048),
    format: exportImageFormatSchema.optional(),
  }),
  'offscreen:clipboard': z.object({
    dataUrl: dataUrlSchema,
  }),

  'preview:download': z.object({
    captureId: idSchema,
    dataUrl: dataUrlSchema,
    filename: z.string().trim().min(1).max(200).optional(),
  }),
  'preview:open-studio': z.object({
    captureId: idSchema,
    assetId: idSchema,
    sourceTabId: nonNegativeIntSchema.optional(),
    annotations: z.array(quickPreviewAnnotationSchema).max(500),
  }),
  'preview:copy': z.object({
    dataUrl: dataUrlSchema,
  }),

  'studio:open': z.object({
    projectId: idSchema.optional(),
    captureId: idSchema.optional(),
    assetIds: z.array(idSchema).max(50).optional(),
  }),
  'studio:save': z.object({
    projectId: idSchema.optional(),
    document: studioDocumentSchema,
    thumbnailAssetId: idSchema.optional(),
  }),

  'library:query': z.object({
    tab: z.enum(['assets', 'projects', 'favorites', 'collections']),
    search: z.string().max(200).optional(),
    domain: z.string().max(128).optional(),
    mode: captureModeSchema.optional(),
    collectionId: idSchema.optional(),
    limit: positiveIntSchema.max(500).optional(),
    offset: nonNegativeIntSchema.optional(),
  }),

  'privacy:scan': z.object({
    tabId: nonNegativeIntSchema,
    customPatterns: z.array(z.string().min(1).max(200)).max(50).optional(),
    enabledCategories: z.array(privacyScanCategorySchema).max(20).optional(),
    includeFormFields: z.boolean().optional(),
  }),

  'devlens:inspect': z.object({
    tabId: nonNegativeIntSchema,
    selector: z.string().trim().min(1).max(512).optional(),
    point: pointSchema.optional(),
    interactive: z.boolean().optional(),
  }),

  'recipe:run': z.object({
    recipeId: idSchema,
    tabId: nonNegativeIntSchema,
  }),

  'permission:check': z.object({
    permissions: z.array(z.string().min(1).max(64)).max(20),
    origins: z.array(z.string().min(1).max(256)).max(20).optional(),
  }),

  'settings:get': z.object({
    keys: z.array(settingsKeySchema).max(20).optional(),
  }),
  'settings:set': z.object({
    patch: extensionSettingsPatchSchema,
  }),
} as const;

export const pSnapMessageSchema = z.discriminatedUnion('type', [
  makeMsgSchema('capture:start', messagePayloadSchemas['capture:start']),
  makeMsgSchema('capture:cancel', messagePayloadSchemas['capture:cancel']),
  makeMsgSchema('capture:status', messagePayloadSchemas['capture:status']),
  makeMsgSchema('overlay:start', messagePayloadSchemas['overlay:start']),
  makeMsgSchema('overlay:select', messagePayloadSchemas['overlay:select']),
  makeMsgSchema('overlay:pick-element', messagePayloadSchemas['overlay:pick-element']),
  makeMsgSchema('overlay:clean-capture', messagePayloadSchemas['overlay:clean-capture']),
  makeMsgSchema('overlay:cancel', messagePayloadSchemas['overlay:cancel']),
  makeMsgSchema('offscreen:stitch', messagePayloadSchemas['offscreen:stitch']),
  makeMsgSchema('offscreen:crop', messagePayloadSchemas['offscreen:crop']),
  makeMsgSchema('offscreen:encode', messagePayloadSchemas['offscreen:encode']),
  makeMsgSchema('offscreen:sanitize', messagePayloadSchemas['offscreen:sanitize']),
  makeMsgSchema('offscreen:diff', messagePayloadSchemas['offscreen:diff']),
  makeMsgSchema('offscreen:thumbnail', messagePayloadSchemas['offscreen:thumbnail']),
  makeMsgSchema('offscreen:clipboard', messagePayloadSchemas['offscreen:clipboard']),
  makeMsgSchema('preview:download', messagePayloadSchemas['preview:download']),
  makeMsgSchema('preview:open-studio', messagePayloadSchemas['preview:open-studio']),
  makeMsgSchema('preview:copy', messagePayloadSchemas['preview:copy']),
  makeMsgSchema('studio:open', messagePayloadSchemas['studio:open']),
  makeMsgSchema('studio:save', messagePayloadSchemas['studio:save']),
  makeMsgSchema('library:query', messagePayloadSchemas['library:query']),
  makeMsgSchema('privacy:scan', messagePayloadSchemas['privacy:scan']),
  makeMsgSchema('devlens:inspect', messagePayloadSchemas['devlens:inspect']),
  makeMsgSchema('recipe:run', messagePayloadSchemas['recipe:run']),
  makeMsgSchema('permission:check', messagePayloadSchemas['permission:check']),
  makeMsgSchema('settings:get', messagePayloadSchemas['settings:get']),
  makeMsgSchema('settings:set', messagePayloadSchemas['settings:set']),
]);

export const messageResponseSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    requestId: idSchema,
    data: z.unknown(),
  }),
  z.object({
    ok: z.literal(false),
    requestId: idSchema,
    error: serializedErrorSchema,
  }),
]);

const UI_ROLES: readonly MessageSenderRole[] = ['popup', 'studio', 'library', 'options'];
const BG_ONLY: readonly MessageSenderRole[] = ['background'];
const UI_AND_BG: readonly MessageSenderRole[] = [...UI_ROLES, 'background'];

export const MESSAGE_SENDER_ALLOWLIST: Readonly<Record<MessageType, readonly MessageSenderRole[]>> =
  {
    'capture:start': UI_ROLES,
    'capture:cancel': [...UI_ROLES, 'content'],
    'capture:status': UI_ROLES,
    'overlay:start': BG_ONLY,
    'overlay:select': ['content'],
    'overlay:pick-element': ['content'],
    'overlay:clean-capture': ['content', ...UI_ROLES],
    'overlay:cancel': ['content', ...UI_ROLES, 'background'],
    'offscreen:stitch': BG_ONLY,
    'offscreen:crop': BG_ONLY,
    'offscreen:encode': [...BG_ONLY, 'studio'],
    'offscreen:sanitize': [...BG_ONLY, 'studio'],
    'offscreen:diff': [...BG_ONLY, 'studio'],
    'offscreen:thumbnail': [...BG_ONLY, 'library', 'studio'],
    'offscreen:clipboard': BG_ONLY,
    'preview:download': ['content', ...UI_ROLES],
    'preview:open-studio': ['content', ...UI_ROLES],
    'preview:copy': ['content', ...UI_ROLES],
    'studio:open': UI_AND_BG,
    'studio:save': ['studio', 'library'],
    'library:query': UI_ROLES,
    'privacy:scan': [...UI_ROLES, 'background'],
    'devlens:inspect': [...UI_ROLES, 'background'],
    'recipe:run': UI_ROLES,
    'permission:check': UI_ROLES,
    'settings:get': UI_AND_BG,
    'settings:set': UI_ROLES,
  };

export function isSenderAllowed(type: MessageType, role: MessageSenderRole): boolean {
  return MESSAGE_SENDER_ALLOWLIST[type].includes(role);
}

export function validateMessage(raw: unknown): SafeParseOutcome<PSnapMessage> {
  return safeParseWithError(
    pSnapMessageSchema as unknown as z.ZodType<PSnapMessage>,
    raw,
    PSNAP_ERROR_CODES.INVALID_MESSAGE,
  );
}

export function validateMessageResponse(
  raw: unknown,
): SafeParseOutcome<z.infer<typeof messageResponseSchema>> {
  return safeParseWithError(messageResponseSchema, raw, PSNAP_ERROR_CODES.INVALID_MESSAGE);
}
