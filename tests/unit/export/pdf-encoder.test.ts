// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { encodePdf, encodePdfBlob, readJpegDimensions } from '@/export/encoders/PdfEncoder';
import { inspectPdfBinary } from './pdf-inspector';

function makeMinimalJpeg(width = 16, height = 12): Uint8Array {
  // Valid SOI + SOF0 marker header carrying width/height + SOS + EOI
  return new Uint8Array([
    0xff,
    0xd8, // SOI
    0xff,
    0xc0,
    0x00,
    0x11, // SOF0, length 17
    0x08, // 8-bit precision
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x03, // 3 components
    0x01,
    0x22,
    0x00,
    0x02,
    0x11,
    0x01,
    0x03,
    0x11,
    0x01,
    0xff,
    0xda,
    0x00,
    0x0c, // SOS
    0x03,
    0x01,
    0x00,
    0x02,
    0x11,
    0x03,
    0x11,
    0x00,
    0x3f,
    0x00,
    0x00,
    0xff,
    0xd9, // EOI
  ]);
}

describe('PdfEncoder', () => {
  it('reads dimensions from JPEG SOF0 markers and rejects non-JPEG bytes', () => {
    expect(readJpegDimensions(makeMinimalJpeg(320, 240))).toEqual({ width: 320, height: 240 });
    expect(readJpegDimensions(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
  });

  it('produces valid PDF 1.4 multi-page binary with verified xref offsets and page count', async () => {
    const rgb = new Uint8Array(4 * 4 * 3);
    rgb.fill(185);
    const rgba = new Uint8Array(4 * 4 * 4);
    for (let i = 0; i < 4 * 4; i += 1) {
      rgba[i * 4] = 185;
      rgba[i * 4 + 1] = 166;
      rgba[i * 4 + 2] = 255;
      rgba[i * 4 + 3] = 128;
    }

    const pdfBytes = encodePdf(
      [
        { format: 'jpeg', data: makeMinimalJpeg(64, 48), width: 64, height: 48, pageSize: 'a4' },
        { format: 'rgb', data: rgb, width: 4, height: 4, pageSize: 'letter-landscape' },
        {
          format: 'rgba',
          data: rgba,
          width: 4,
          height: 4,
          pageSize: 'fit',
          backgroundColor: [5, 5, 7],
        },
      ],
      {
        title: 'P-Snap Guide (v1)',
        author: 'Projekts Vision',
        createdAt: new Date('2026-01-15T12:00:00Z'),
      },
    );

    const inspection = inspectPdfBinary(pdfBytes);
    expect(inspection.errors).toEqual([]);
    expect(inspection.validHeader).toBe(true);
    expect(inspection.headerVersion).toBe('1.4');
    expect(inspection.hasEof).toBe(true);
    expect(inspection.hasXrefAtOffset).toBe(true);
    expect(inspection.hasCatalog).toBe(true);
    expect(inspection.hasPagesRoot).toBe(true);
    expect(inspection.pageCount).toBe(3);
    expect(inspection.imageXObjectCount).toBe(3);
    expect(inspection.brokenXrefEntries).toEqual([]);
    // 1 Catalog + 1 Pages + (3 pages * 3 objs) + 1 Info = 12 in-use objects
    expect(inspection.verifiedXrefEntries).toBe(12);

    const blob = encodePdfBlob([{ format: 'rgb', data: rgb, width: 4, height: 4 }], {
      compressRgb: false,
    });
    expect(blob.type).toBe('application/pdf');
    expect(inspectPdfBinary(new Uint8Array(await blob.arrayBuffer())).errors).toEqual([]);
  });

  it('rejects empty pages, invalid dimensions, bad JPEG headers, and mismatched buffer lengths', () => {
    expect(() => encodePdf([])).toThrow(/zero pages/i);
    expect(() =>
      encodePdf([{ format: 'rgb', data: new Uint8Array(12), width: 0, height: 2 }]),
    ).toThrow(RangeError);
    expect(() =>
      encodePdf([{ format: 'jpeg', data: new Uint8Array([1, 2, 3, 4]), width: 4, height: 4 }]),
    ).toThrow(/JPEG stream is invalid/i);
    expect(() =>
      encodePdf([{ format: 'rgb', data: new Uint8Array(5), width: 4, height: 4 }]),
    ).toThrow(RangeError);
  });
});
