import { describe, expect, it } from 'vitest';
import {
  ARCHIVE_LIMITS,
  isSafeArchivePath,
  PSNAP_ARCHIVE_FORMAT,
  PSNAP_ARCHIVE_VERSION,
  validateArchiveManifest,
} from '@/domain/assets';

describe('domain/assets archive manifest security', () => {
  it('accepts safe allowlisted paths and rejects traversal, absolute, drive, and executable paths', () => {
    expect(isSafeArchivePath('manifest.json')).toBe(true);
    expect(isSafeArchivePath('document.json')).toBe(true);
    expect(isSafeArchivePath('assets/capture-1.png')).toBe(true);
    expect(isSafeArchivePath('previews/thumb.webp')).toBe(true);

    expect(isSafeArchivePath('../evil.png')).toBe(false);
    expect(isSafeArchivePath('assets/../../evil.png')).toBe(false);
    expect(isSafeArchivePath('/etc/passwd')).toBe(false);
    expect(isSafeArchivePath('C:\\Windows\\system32\\cmd.exe')).toBe(false);
    expect(isSafeArchivePath('assets/evil.js')).toBe(false);
    expect(isSafeArchivePath('assets/payload.html')).toBe(false);
    expect(isSafeArchivePath('assets/bad\x00.png')).toBe(false);
    expect(isSafeArchivePath('unknown/file.png')).toBe(false);
  });

  it('validates a well-formed manifest and rejects duplicates or oversized totals', () => {
    const valid = validateArchiveManifest({
      format: PSNAP_ARCHIVE_FORMAT,
      version: PSNAP_ARCHIVE_VERSION,
      kind: 'project',
      createdAt: 1000,
      appVersion: '0.1.0',
      entries: [
        { path: 'manifest.json', mimeType: 'application/json', byteSize: 512 },
        { path: 'assets/shot.png', mimeType: 'image/png', byteSize: 4096 },
      ],
    });
    expect(valid.ok).toBe(true);

    const dup = validateArchiveManifest({
      format: PSNAP_ARCHIVE_FORMAT,
      version: PSNAP_ARCHIVE_VERSION,
      kind: 'project',
      createdAt: 1000,
      appVersion: '0.1.0',
      entries: [
        { path: 'assets/shot.png', mimeType: 'image/png', byteSize: 100 },
        { path: 'assets/shot.png', mimeType: 'image/png', byteSize: 100 },
      ],
    });
    expect(dup.ok).toBe(false);

    const tooBig = validateArchiveManifest({
      format: PSNAP_ARCHIVE_FORMAT,
      version: PSNAP_ARCHIVE_VERSION,
      kind: 'project',
      createdAt: 1000,
      appVersion: '0.1.0',
      entries: Array.from({ length: 6 }, (_, i) => ({
        path: `assets/chunk-${i}.png`,
        mimeType: 'image/png',
        byteSize: ARCHIVE_LIMITS.maxFileBytes,
      })),
    });
    expect(tooBig.ok).toBe(false);
  });
});
