import { z } from 'zod';
import { PSNAP_ERROR_CODES } from '@/shared/errors';
import {
  idSchema,
  nonNegativeIntSchema,
  safeParseWithError,
  timestampSchema,
  type SafeParseOutcome,
} from '@/shared/validation';

export const PSNAP_ARCHIVE_FORMAT = 'psnap-archive' as const;
export const PSNAP_ARCHIVE_VERSION = 1 as const;

export const ALLOWED_ARCHIVE_MIME_TYPES = [
  'application/json',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/svg+xml',
] as const;

export const ARCHIVE_LIMITS = {
  maxFiles: 500,
  maxFileBytes: 100 * 1024 * 1024,
  maxTotalBytes: 500 * 1024 * 1024,
  maxCompressionRatio: 100,
} as const;

const ALLOWED_ARCHIVE_ROOT_FILES = new Set(['manifest.json', 'document.json']);
const ALLOWED_ARCHIVE_DIRS = new Set(['assets', 'previews', 'brand-kits', 'presets', 'recipes']);
const FORBIDDEN_EXTENSIONS =
  /\.(?:js|mjs|cjs|jsx|ts|tsx|html|htm|xhtml|xml|php|py|rb|sh|bat|cmd|ps1|exe|dll|so|dylib|wasm)$/i;
const SAFE_SEGMENT_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

export type ArchiveKind = 'project' | 'brand-kit' | 'preset-pack' | 'recipe-pack' | 'workspace';

export function isSafeArchivePath(archivePath: string): boolean {
  if (!archivePath || archivePath.length > 240) {
    return false;
  }
  if (archivePath.includes('\0') || archivePath.includes('\\') || archivePath.includes(':')) {
    return false;
  }
  if (archivePath.startsWith('/') || archivePath.endsWith('/')) {
    return false;
  }
  if (FORBIDDEN_EXTENSIONS.test(archivePath)) {
    return false;
  }
  const segments = archivePath.split('/');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || !SAFE_SEGMENT_PATTERN.test(segment)) {
      return false;
    }
  }
  if (segments.length === 1) {
    return ALLOWED_ARCHIVE_ROOT_FILES.has(segments[0] ?? '');
  }
  const rootDir = segments[0] ?? '';
  return ALLOWED_ARCHIVE_DIRS.has(rootDir);
}

export const archiveMimeTypeSchema = z.enum(ALLOWED_ARCHIVE_MIME_TYPES);

export const archivePathSchema = z
  .string()
  .min(1)
  .max(240)
  .refine(isSafeArchivePath, 'Archive path is invalid or violates security allowlist.');

export const psnapArchiveEntrySchema = z.object({
  path: archivePathSchema,
  mimeType: archiveMimeTypeSchema,
  byteSize: nonNegativeIntSchema.max(ARCHIVE_LIMITS.maxFileBytes),
  sha256: z
    .string()
    .regex(/^[a-fA-F0-9]{64}$/)
    .optional(),
  assetId: idSchema.optional(),
  sanitized: z.boolean().optional(),
});

export const psnapArchiveManifestSchema = z
  .object({
    format: z.literal(PSNAP_ARCHIVE_FORMAT),
    version: z.literal(PSNAP_ARCHIVE_VERSION),
    kind: z.enum(['project', 'brand-kit', 'preset-pack', 'recipe-pack', 'workspace']),
    createdAt: timestampSchema,
    appVersion: z.string().min(1).max(32),
    documentSchemaVersion: nonNegativeIntSchema.optional(),
    sanitizedExport: z.boolean().optional(),
    entries: z.array(psnapArchiveEntrySchema).min(1).max(ARCHIVE_LIMITS.maxFiles),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    const seen = new Set<string>();
    let totalBytes = 0;
    for (let i = 0; i < manifest.entries.length; i += 1) {
      const entry = manifest.entries[i];
      if (!entry) continue;
      if (seen.has(entry.path)) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', i, 'path'],
          message: `Duplicate archive entry path: ${entry.path}.`,
        });
      }
      seen.add(entry.path);
      totalBytes += entry.byteSize;
    }
    if (totalBytes > ARCHIVE_LIMITS.maxTotalBytes) {
      ctx.addIssue({
        code: 'custom',
        path: ['entries'],
        message: 'Archive total uncompressed size exceeds allowed limit.',
      });
    }
  });

export type PSnapArchiveEntry = z.infer<typeof psnapArchiveEntrySchema>;
export type PSnapArchiveManifest = z.infer<typeof psnapArchiveManifestSchema>;

export function validateArchiveManifest(input: unknown): SafeParseOutcome<PSnapArchiveManifest> {
  return safeParseWithError(psnapArchiveManifestSchema, input, PSNAP_ERROR_CODES.ARCHIVE_INVALID);
}
