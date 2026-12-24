import { Unzip, UnzipInflate } from 'fflate';
import { ARCHIVE_LIMITS, isSafeArchivePath, type PSnapArchiveManifest } from '@/domain/assets';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared/errors';

export interface ArchiveSecurityLimits {
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
  maxCompressionRatio: number;
}

export const DEFAULT_ARCHIVE_SECURITY_LIMITS: Readonly<ArchiveSecurityLimits> = {
  maxFiles: ARCHIVE_LIMITS.maxFiles,
  maxFileBytes: ARCHIVE_LIMITS.maxFileBytes,
  maxTotalBytes: ARCHIVE_LIMITS.maxTotalBytes,
  maxCompressionRatio: ARCHIVE_LIMITS.maxCompressionRatio,
};

const FORBIDDEN_SVG_PATTERNS: readonly RegExp[] = [
  /<script\b/i,
  /<\/script\b/i,
  /\bon[a-z]+\s*=/i,
  /javascript\s*:/i,
  /vbscript\s*:/i,
  /<foreignObject\b/i,
  /<iframe\b/i,
  /<embed\b/i,
  /<object\b/i,
  /data\s*:\s*text\/html/i,
  /<!ENTITY\b/i,
  /<!DOCTYPE\b[^>]*\[/i,
];

const FORBIDDEN_TEXT_START_PATTERNS: readonly RegExp[] = [
  /^\s*<!doctype\s+html/i,
  /^\s*<html\b/i,
  /^\s*<\?php\b/i,
  /^\s*#!/,
  /^\s*<script\b/i,
];

export function assertSafeArchiveEntryPath(rawPath: string): void {
  if (!isSafeArchivePath(rawPath)) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
      message: `Blocked unsafe archive entry path: "${rawPath.slice(0, 120)}".`,
      recoverable: false,
    });
  }
}

export function isExecutableMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 2) return false;
  // Windows PE / DOS MZ
  if (bytes[0] === 0x4d && bytes[1] === 0x5a) return true;
  // ELF
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x7f &&
    bytes[1] === 0x45 &&
    bytes[2] === 0x4c &&
    bytes[3] === 0x46
  ) {
    return true;
  }
  // Mach-O (32/64-bit, BE/LE) & Fat binary
  if (bytes.length >= 4) {
    const header =
      ((bytes[0] ?? 0) << 24) | ((bytes[1] ?? 0) << 16) | ((bytes[2] ?? 0) << 8) | (bytes[3] ?? 0);
    const machoHeaders = [0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe, 0xcafebabe];
    if (machoHeaders.includes(header >>> 0)) return true;
  }
  // Nested ZIP/JAR/XPI/CRX (`PK\x03\x04`)
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  ) {
    return true;
  }
  // WebAssembly (`\0asm`)
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x61 &&
    bytes[2] === 0x73 &&
    bytes[3] === 0x6d
  ) {
    return true;
  }
  // Shebang (`#!`)
  if (bytes[0] === 0x23 && bytes[1] === 0x21) return true;
  return false;
}

export function detectImageMimeFromMagicBytes(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  const headText = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 512));
  if (/^\s*(?:<\?xml[^>]*>\s*)?<svg\b/i.test(headText)) {
    return 'image/svg+xml';
  }
  return null;
}

export function assertSafeSvgContent(bytes: Uint8Array, entryPath: string): void {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (!/<svg\b/i.test(text) || !/<\/svg>/i.test(text)) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
      message: `SVG entry "${entryPath}" is malformed.`,
      recoverable: false,
    });
  }
  for (const pattern of FORBIDDEN_SVG_PATTERNS) {
    if (pattern.test(text)) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
        message: `SVG entry "${entryPath}" contains forbidden active content.`,
        recoverable: false,
      });
    }
  }
}

export function verifyEntryContentMatchesMime(
  entryPath: string,
  declaredMime: string,
  bytes: Uint8Array,
): void {
  if (isExecutableMagicBytes(bytes)) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
      message: `Archive entry "${entryPath}" contains forbidden executable/binary header.`,
      recoverable: false,
    });
  }

  if (declaredMime === 'application/json') {
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
        message: `JSON entry "${entryPath}" is not valid UTF-8.`,
        recoverable: false,
      });
    }
    for (const pattern of FORBIDDEN_TEXT_START_PATTERNS) {
      if (pattern.test(text)) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
          message: `Archive entry "${entryPath}" contains forbidden script/HTML content.`,
          recoverable: false,
        });
      }
    }
    try {
      JSON.parse(text);
    } catch {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
        message: `Archive entry "${entryPath}" contains invalid JSON.`,
        recoverable: false,
      });
    }
    return;
  }

  const detectedMime = detectImageMimeFromMagicBytes(bytes);
  if (!detectedMime) {
    const sample = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 256));
    for (const pattern of FORBIDDEN_TEXT_START_PATTERNS) {
      if (pattern.test(sample)) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
          message: `Archive entry "${entryPath}" contains forbidden HTML/script payload disguised as ${declaredMime}.`,
          recoverable: false,
        });
      }
    }
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
      message: `Archive entry "${entryPath}" magic bytes do not match any allowed image format.`,
      recoverable: false,
    });
  }

  if (detectedMime !== declaredMime) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
      message: `MIME spoofing detected in "${entryPath}": declared "${declaredMime}", actual "${detectedMime}".`,
      recoverable: false,
    });
  }

  if (detectedMime === 'image/svg+xml') {
    assertSafeSvgContent(bytes, entryPath);
  }
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string | undefined> {
  if (typeof globalThis.crypto?.subtle?.digest !== 'function') {
    return undefined;
  }
  const view = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', view as ArrayBuffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function concatChunks(chunks: readonly Uint8Array[], totalBytes: number): Uint8Array {
  const output = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

/**
 * Safely inflates a `.psnap` ZIP buffer using streaming Unzip with real-time
 * decompression bomb guards (entry count, single-entry bytes, total bytes,
 * and actual compression ratio — never trusting header sizes alone).
 */
export function safeUnzipEntries(
  zipBytes: Uint8Array,
  limits: ArchiveSecurityLimits = DEFAULT_ARCHIVE_SECURITY_LIMITS,
): Map<string, Uint8Array> {
  if (zipBytes.byteLength === 0) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
      message: 'Archive buffer is empty.',
      recoverable: false,
    });
  }

  // Validate overall archive signature (`PK\x03\x04` or empty archive `PK\x05\x06`).
  const isZipSig =
    zipBytes.length >= 4 &&
    zipBytes[0] === 0x50 &&
    zipBytes[1] === 0x4b &&
    (zipBytes[2] === 0x03 || zipBytes[2] === 0x05);
  if (!isZipSig) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
      message: 'Invalid .psnap archive: missing ZIP file header.',
      recoverable: false,
    });
  }

  const files = new Map<string, Uint8Array>();
  const lowerNames = new Set<string>();
  let totalUncompressed = 0;
  let entryCount = 0;
  let abortedError: PSnapError | null = null;

  const unzipper = new Unzip((file) => {
    if (abortedError) return;

    const entryPath = file.name;
    try {
      assertSafeArchiveEntryPath(entryPath);
    } catch (error) {
      abortedError =
        error instanceof PSnapError
          ? error
          : new PSnapError({
              code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
              message: `Invalid entry path "${entryPath}".`,
              recoverable: false,
            });
      return;
    }

    const lowered = entryPath.toLowerCase();
    if (files.has(entryPath) || lowerNames.has(lowered)) {
      abortedError = new PSnapError({
        code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
        message: `Duplicate or case-colliding archive entry: "${entryPath}".`,
        recoverable: false,
      });
      return;
    }
    lowerNames.add(lowered);

    entryCount += 1;
    if (entryCount > limits.maxFiles) {
      abortedError = new PSnapError({
        code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
        message: `Archive exceeds maximum entry count (${limits.maxFiles}).`,
        recoverable: false,
      });
      return;
    }

    const declaredSize = typeof file.originalSize === 'number' ? file.originalSize : 0;
    const compressedSize = typeof file.size === 'number' ? Math.max(file.size, 1) : 1;
    if (declaredSize > limits.maxFileBytes) {
      abortedError = new PSnapError({
        code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
        message: `Archive entry "${entryPath}" exceeds maximum file size (${limits.maxFileBytes} bytes).`,
        recoverable: false,
      });
      return;
    }
    if (
      declaredSize > 0 &&
      compressedSize > 0 &&
      declaredSize / compressedSize > limits.maxCompressionRatio
    ) {
      abortedError = new PSnapError({
        code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
        message: `Compression bomb detected in "${entryPath}": header ratio exceeds ${limits.maxCompressionRatio}x.`,
        recoverable: false,
      });
      return;
    }

    const chunks: Uint8Array[] = [];
    let entryBytes = 0;

    file.ondata = (err, data, final) => {
      if (abortedError) return;
      if (err) {
        abortedError = new PSnapError({
          code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
          message: `Failed to decompress archive entry "${entryPath}": ${err.message}`,
          recoverable: false,
        });
        return;
      }

      entryBytes += data.byteLength;
      totalUncompressed += data.byteLength;

      if (entryBytes > limits.maxFileBytes) {
        abortedError = new PSnapError({
          code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
          message: `Decompressed entry "${entryPath}" exceeds maximum file size (${limits.maxFileBytes} bytes).`,
          recoverable: false,
        });
        return;
      }
      if (totalUncompressed > limits.maxTotalBytes) {
        abortedError = new PSnapError({
          code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
          message: `Archive total decompressed size exceeds limit (${limits.maxTotalBytes} bytes).`,
          recoverable: false,
        });
        return;
      }

      // Guard against spoofed header sizes using actual archive byte budget as floor.
      const ratioBase = Math.max(compressedSize, 1);
      if (entryBytes > 16 * 1024 && entryBytes / ratioBase > limits.maxCompressionRatio) {
        abortedError = new PSnapError({
          code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
          message: `Compression bomb detected in "${entryPath}": actual inflation ratio exceeds ${limits.maxCompressionRatio}x.`,
          recoverable: false,
        });
        return;
      }

      chunks.push(data);
      if (final) {
        files.set(entryPath, concatChunks(chunks, entryBytes));
      }
    };

    file.start();
  });

  unzipper.register(UnzipInflate);
  try {
    unzipper.push(zipBytes, true);
  } catch (error) {
    if (abortedError) throw abortedError;
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
      message: `Corrupted ZIP archive: ${error instanceof Error ? error.message : 'parse error'}.`,
      recoverable: false,
    });
  }

  if (abortedError) {
    throw abortedError;
  }

  // Overall archive-level ratio guard (catches many-small-compressed-zeros bombs).
  const overallRatio = totalUncompressed / Math.max(zipBytes.byteLength, 1);
  if (totalUncompressed > 64 * 1024 && overallRatio > limits.maxCompressionRatio) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
      message: `Archive overall compression ratio (${overallRatio.toFixed(1)}x) exceeds limit (${limits.maxCompressionRatio}x).`,
      recoverable: false,
    });
  }

  return files;
}

export function assertManifestSanitizedInvariant(manifest: PSnapArchiveManifest): void {
  if (!manifest.sanitizedExport) return;
  for (const entry of manifest.entries) {
    if (entry.path.startsWith('assets/') && entry.sanitized !== true) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.REDACTION_FAILED,
        message: `Sanitized archive "${entry.path}" contains an unredacted or unmarked source asset.`,
        recoverable: false,
      });
    }
  }
}
