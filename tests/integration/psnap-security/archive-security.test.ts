// @vitest-environment node
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PSNAP_ARCHIVE_FORMAT, PSNAP_ARCHIVE_VERSION } from '@/domain/assets';
import { createStudioDocument } from '@/domain/documents';
import { PSnapDatabase } from '@/storage/database';
import { openAndRecoverDatabase } from '@/storage/migrations';
import {
  exportProjectArchive,
  importArchive,
  inspectArchive,
} from '@/storage/maintenance/PSnapArchive';
import {
  assertSafeSvgContent,
  safeUnzipEntries,
  verifyEntryContentMatchesMime,
} from '@/storage/maintenance/archiveSecurity';

const PNG_1X1 = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 240, 31, 0, 5, 0,
  1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

const JPEG_HEADER = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const enc = new TextEncoder();

let dbSeq = 0;
let db: PSnapDatabase;

function buildRawManifestZip(entries: Record<string, Uint8Array>): Uint8Array {
  return zipSync(entries, { level: 6 });
}

describe('Adversarial .psnap Archive Security Suite', () => {
  beforeEach(async () => {
    db = new PSnapDatabase(`psnap-sec-${++dbSeq}-${Date.now()}`);
    await openAndRecoverDatabase(db);
  });

  afterEach(async () => {
    const name = db.name;
    db.close();
    await Dexie.delete(name);
  });

  it('blocks path traversal (../, leading /, Windows backslash, drive letter, null bytes)', () => {
    const evilPaths = [
      '../evil.png',
      'assets/../../etc/passwd',
      '/etc/passwd',
      'C:\\evil.exe',
      'assets\\nested.png',
      'assets/bad\u0000.png',
    ];
    for (const badPath of evilPaths) {
      const zip = buildRawManifestZip({ [badPath]: PNG_1X1 });
      expect(() => safeUnzipEntries(zip), `should reject ${badPath}`).toThrow(
        /unsafe archive entry path/i,
      );
    }
  });

  it('defeats zip-bomb high compression ratio and oversized entry/archive limits', () => {
    // 512 KB of zeros compresses down to <1 KB (>500x ratio)
    const zeros = new Uint8Array(512 * 1024);
    const bomb = zipSync({ 'assets/bomb.png': zeros }, { level: 9 });
    expect(() =>
      safeUnzipEntries(bomb, {
        maxFiles: 10,
        maxFileBytes: 10 * 1024 * 1024,
        maxTotalBytes: 20 * 1024 * 1024,
        maxCompressionRatio: 50,
      }),
    ).toThrow(/compression bomb/i);

    const oversized = zipSync({ 'assets/big.png': PNG_1X1 }, { level: 0 });
    expect(() =>
      safeUnzipEntries(oversized, {
        maxFiles: 10,
        maxFileBytes: 10,
        maxTotalBytes: 1000,
        maxCompressionRatio: 50,
      }),
    ).toThrow(/exceeds maximum file size/i);

    const tooMany = zipSync(
      {
        'assets/a.png': PNG_1X1,
        'assets/b.png': PNG_1X1,
        'assets/c.png': PNG_1X1,
      },
      { level: 0 },
    );
    expect(() =>
      safeUnzipEntries(tooMany, {
        maxFiles: 2,
        maxFileBytes: 1024,
        maxTotalBytes: 1024,
        maxCompressionRatio: 50,
      }),
    ).toThrow(/entry count/i);
  });

  it('rejects spoofed MIME magic bytes, executables, HTML/PHP/shebang scripts, and SVG active content', () => {
    expect(() => verifyEntryContentMatchesMime('assets/a.png', 'image/png', JPEG_HEADER)).toThrow(
      /MIME spoofing/i,
    );
    expect(() => verifyEntryContentMatchesMime('assets/a.jpg', 'image/jpeg', PNG_1X1)).toThrow(
      /MIME spoofing/i,
    );
    expect(() =>
      verifyEntryContentMatchesMime(
        'assets/a.png',
        'image/png',
        new Uint8Array([0x4d, 0x5a, 0x90, 0x00]),
      ),
    ).toThrow(/executable/i);
    expect(() =>
      verifyEntryContentMatchesMime(
        'assets/a.png',
        'image/png',
        new Uint8Array([0x7f, 0x45, 0x4c, 0x46]),
      ),
    ).toThrow(/executable/i);
    expect(() =>
      verifyEntryContentMatchesMime('assets/a.png', 'image/png', enc.encode('#!/bin/sh\necho pwn')),
    ).toThrow(/executable/i);
    expect(() =>
      verifyEntryContentMatchesMime(
        'assets/a.png',
        'image/png',
        enc.encode('<html><script>alert(1)</script></html>'),
      ),
    ).toThrow(/HTML\/script/i);
    expect(() =>
      verifyEntryContentMatchesMime(
        'assets/a.json',
        'application/json',
        enc.encode('<?php echo 1; ?>'),
      ),
    ).toThrow(/forbidden script/i);

    expect(() =>
      assertSafeSvgContent(enc.encode('<svg><script>alert(1)</script></svg>'), 'assets/x.svg'),
    ).toThrow(/active content/i);
    expect(() =>
      assertSafeSvgContent(enc.encode('<svg onload="alert(1)"></svg>'), 'assets/x.svg'),
    ).toThrow(/active content/i);
    expect(() =>
      assertSafeSvgContent(enc.encode('<svg><foreignObject/></svg>'), 'assets/x.svg'),
    ).toThrow(/active content/i);
  });

  it('rejects missing asset references during import', async () => {
    const now = Date.now();
    const doc = createStudioDocument({
      name: 'Broken Refs',
      width: 100,
      height: 100,
      layers: [
        {
          id: 'l1',
          type: 'image',
          name: 'Missing',
          visible: true,
          locked: false,
          opacity: 1,
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0, scaleX: 1, scaleY: 1 },
          assetId: 'missing-asset-id',
          fit: 'contain',
        },
      ],
    });
    const docBytes = enc.encode(
      JSON.stringify({
        project: {
          id: 'p-broken',
          name: 'Broken Refs',
          documentId: doc.id,
          createdAt: now,
          updatedAt: now,
          favorite: false,
          assetIds: ['missing-asset-id'],
          tags: [],
          revision: 1,
        },
        document: doc,
        assets: [],
      }),
    );
    const manifestBytes = enc.encode(
      JSON.stringify({
        format: PSNAP_ARCHIVE_FORMAT,
        version: PSNAP_ARCHIVE_VERSION,
        kind: 'project',
        createdAt: now,
        appVersion: '1.0.0',
        entries: [
          { path: 'document.json', mimeType: 'application/json', byteSize: docBytes.byteLength },
        ],
      }),
    );
    const zip = buildRawManifestZip({ 'manifest.json': manifestBytes, 'document.json': docBytes });
    await expect(importArchive(db, zip)).rejects.toThrow(/missing asset/i);
  });

  it('blocks sanitized-bundle exports that contain unsanitized assets or leak unredacted sourceAssetId', async () => {
    const now = Date.now();
    const blob = new Blob([PNG_1X1], { type: 'image/png' });

    await db.assets.put({
      id: 'raw-secret',
      kind: 'image',
      mimeType: 'image/png',
      byteSize: blob.size,
      width: 1,
      height: 1,
      createdAt: now,
      updatedAt: now,
      sanitized: false,
      blob,
    });
    await db.projects.put({
      id: 'proj-leak',
      name: 'Unsanitized Project',
      documentId: 'doc-leak',
      createdAt: now,
      updatedAt: now,
      favorite: 0,
      assetIds: ['raw-secret'],
      tags: [],
      revision: 1,
    });

    await expect(exportProjectArchive(db, 'proj-leak', { sanitizedOnly: true })).rejects.toThrow(
      /unredacted asset/i,
    );

    // Now reference BOTH raw source AND sanitized copy in the same project -> MUST refuse sanitized export!
    await db.assets.put({
      id: 'sanitized-copy',
      kind: 'sanitized-image',
      mimeType: 'image/png',
      byteSize: blob.size,
      width: 1,
      height: 1,
      createdAt: now,
      updatedAt: now,
      sanitized: true,
      sourceAssetId: 'raw-secret',
      blob,
    });
    await db.projects.update('proj-leak', { assetIds: ['raw-secret', 'sanitized-copy'] });
    await expect(exportProjectArchive(db, 'proj-leak', { sanitizedOnly: true })).rejects.toThrow(
      /unredacted|not permanently sanitized/i,
    );
  });

  it('round-trips a valid sanitized project .psnap archive cleanly', async () => {
    const now = Date.now();
    const blob = new Blob([PNG_1X1], { type: 'image/png' });
    await db.assets.put({
      id: 'clean-asset',
      kind: 'sanitized-image',
      mimeType: 'image/png',
      byteSize: blob.size,
      width: 1,
      height: 1,
      createdAt: now,
      updatedAt: now,
      sanitized: true,
      blob,
    });
    const doc = createStudioDocument({
      name: 'Clean Export',
      width: 100,
      height: 100,
      layers: [
        {
          id: 'l1',
          type: 'image',
          name: 'Clean Shot',
          visible: true,
          locked: false,
          opacity: 1,
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0, scaleX: 1, scaleY: 1 },
          assetId: 'clean-asset',
          fit: 'contain',
        },
      ],
    });
    await db.projects.put({
      id: 'proj-clean',
      name: 'Clean Export',
      documentId: doc.id,
      createdAt: now,
      updatedAt: now,
      favorite: 1,
      assetIds: ['clean-asset'],
      tags: ['verified'],
      revision: 1,
      document: doc,
    });

    const archive = await exportProjectArchive(db, 'proj-clean', { sanitizedOnly: true });
    const inspected = await inspectArchive(archive);
    expect(inspected.manifest.sanitizedExport).toBe(true);
    expect(inspected.manifest.kind).toBe('project');

    const freshDb = new PSnapDatabase(`psnap-import-${Date.now()}`);
    try {
      await openAndRecoverDatabase(freshDb);
      const result = await importArchive(freshDb, archive);
      expect(result.sanitizedExport).toBe(true);
      expect(result.importedCounts.projects).toBe(1);
      expect(result.importedCounts.assets).toBe(1);
      const restored = await freshDb.projects.get('proj-clean');
      expect(restored?.name).toBe('Clean Export');
      expect(restored?.favorite).toBe(1);
    } finally {
      const n = freshDb.name;
      freshDb.close();
      await Dexie.delete(n);
    }
  });
});
