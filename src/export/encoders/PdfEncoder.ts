import { zlibSync } from 'fflate';

export type PdfPageSizePreset = 'fit' | 'a4' | 'a4-landscape' | 'letter' | 'letter-landscape';

export interface PdfCustomPageSize {
  readonly widthPt: number;
  readonly heightPt: number;
}

export type PdfPageSize = PdfPageSizePreset | PdfCustomPageSize;

export interface PdfImagePage {
  /** Encoded JPEG bytes (preferred, embedded via DCTDecode) OR raw RGB/RGBA pixels. */
  readonly format: 'jpeg' | 'rgb' | 'rgba';
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly pageSize?: PdfPageSize;
  readonly marginPt?: number;
  readonly backgroundColor?: readonly [number, number, number];
}

export interface PdfEncoderOptions {
  readonly title?: string;
  readonly author?: string;
  readonly creator?: string;
  readonly defaultPageSize?: PdfPageSize;
  readonly defaultMarginPt?: number;
  /** Dots per inch used when pageSize is 'fit' (default 96px -> 72pt). */
  readonly dpi?: number;
  /** Compress raw RGB streams with FlateDecode (default true). */
  readonly compressRgb?: boolean;
  readonly createdAt?: Date;
}

const PRESET_SIZES: Record<Exclude<PdfPageSizePreset, 'fit'>, PdfCustomPageSize> = {
  a4: { widthPt: 595.28, heightPt: 841.89 },
  'a4-landscape': { widthPt: 841.89, heightPt: 595.28 },
  letter: { widthPt: 612, heightPt: 792 },
  'letter-landscape': { widthPt: 792, heightPt: 612 },
};

const encoder = new TextEncoder();

function escapePdfString(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[^\x20-\x7e]/g, ' ');
}

function formatPdfDate(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return (
    `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

/**
 * Inspects SOF markers in a JPEG byte array to confirm valid header and dimensions.
 */
export function readJpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1] ?? 0;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    const segmentLength = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
    if (segmentLength < 2) return null;
    // Baseline/progressive/extended Start Of Frame markers carrying image dimensions.
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const height = ((bytes[offset + 5] ?? 0) << 8) | (bytes[offset + 6] ?? 0);
      const width = ((bytes[offset + 7] ?? 0) << 8) | (bytes[offset + 8] ?? 0);
      if (width > 0 && height > 0) return { width, height };
      return null;
    }
    offset += 2 + segmentLength;
  }
  return null;
}

function rgbaToRgb(
  rgba: Uint8Array,
  width: number,
  height: number,
  bg: readonly [number, number, number],
): Uint8Array {
  const pixels = width * height;
  const rgb = new Uint8Array(pixels * 3);
  for (let i = 0; i < pixels; i += 1) {
    const si = i * 4;
    const di = i * 3;
    const alpha = (rgba[si + 3] ?? 255) / 255;
    rgb[di] = Math.round((rgba[si] ?? 0) * alpha + bg[0] * (1 - alpha));
    rgb[di + 1] = Math.round((rgba[si + 1] ?? 0) * alpha + bg[1] * (1 - alpha));
    rgb[di + 2] = Math.round((rgba[si + 2] ?? 0) * alpha + bg[2] * (1 - alpha));
  }
  return rgb;
}

function resolvePageMetrics(
  page: PdfImagePage,
  defaultSize: PdfPageSize,
  defaultMargin: number,
  dpi: number,
): {
  pageW: number;
  pageH: number;
  drawW: number;
  drawH: number;
  offsetX: number;
  offsetY: number;
} {
  const size = page.pageSize ?? defaultSize;
  const margin = page.marginPt ?? defaultMargin;

  if (size === 'fit') {
    const scale = 72 / Math.max(1, dpi);
    const drawW = page.width * scale;
    const drawH = page.height * scale;
    return {
      pageW: drawW + margin * 2,
      pageH: drawH + margin * 2,
      drawW,
      drawH,
      offsetX: margin,
      offsetY: margin,
    };
  }

  const box = typeof size === 'string' ? PRESET_SIZES[size] : size;
  const availW = Math.max(1, box.widthPt - margin * 2);
  const availH = Math.max(1, box.heightPt - margin * 2);
  const fitScale = Math.min(availW / page.width, availH / page.height);
  const drawW = page.width * fitScale;
  const drawH = page.height * fitScale;
  return {
    pageW: box.widthPt,
    pageH: box.heightPt,
    drawW,
    drawH,
    offsetX: (box.widthPt - drawW) / 2,
    offsetY: (box.heightPt - drawH) / 2,
  };
}

class PdfByteBuilder {
  private readonly chunks: Uint8Array[] = [];
  private offset = 0;

  get byteLength(): number {
    return this.offset;
  }

  writeBytes(bytes: Uint8Array): void {
    this.chunks.push(bytes);
    this.offset += bytes.byteLength;
  }

  writeAscii(text: string): void {
    this.writeBytes(encoder.encode(text));
  }

  toUint8Array(): Uint8Array {
    const out = new Uint8Array(this.offset);
    let pos = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, pos);
      pos += chunk.byteLength;
    }
    return out;
  }
}

/**
 * Encodes one or more JPEG/RGB/RGBA images into a valid offline PDF 1.4 binary document.
 */
export function encodePdf(
  pages: readonly PdfImagePage[],
  options: PdfEncoderOptions = {},
): Uint8Array {
  if (pages.length === 0) {
    throw new Error('Cannot encode a PDF with zero pages');
  }

  const defaultSize = options.defaultPageSize ?? 'fit';
  const defaultMargin = options.defaultMarginPt ?? (defaultSize === 'fit' ? 0 : 36);
  const dpi = options.dpi ?? 96;
  const compressRgb = options.compressRgb ?? true;

  const builder = new PdfByteBuilder();
  const offsets: number[] = [0]; // index 0 is reserved for the free xref entry

  const startObj = (id: number): void => {
    offsets[id] = builder.byteLength;
    builder.writeAscii(`${id} 0 obj\n`);
  };

  const endObj = (): void => {
    builder.writeAscii('\nendobj\n');
  };

  // Header + binary marker bytes so tools treat this file as binary.
  builder.writeAscii('%PDF-1.4\n');
  builder.writeBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  // Reserve Catalog (1) and Pages (2); each page emits 3 objects (image, content, page).
  const catalogId = 1;
  const pagesId = 2;
  const pageObjIds: number[] = [];
  let nextObjId = 3;

  startObj(catalogId);
  builder.writeAscii(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  endObj();

  // Compute page object IDs up front so Pages node can be written before page bodies.
  const entries = pages.map((page, idx) => {
    const imgObjId = nextObjId++;
    const contentObjId = nextObjId++;
    const pageObjId = nextObjId++;
    pageObjIds.push(pageObjId);
    return { page, idx, imgObjId, contentObjId, pageObjId };
  });

  startObj(pagesId);
  builder.writeAscii(
    `<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`,
  );
  endObj();

  for (const { page, idx, imgObjId, contentObjId, pageObjId } of entries) {
    if (
      !Number.isInteger(page.width) ||
      page.width <= 0 ||
      !Number.isInteger(page.height) ||
      page.height <= 0
    ) {
      throw new RangeError(`Page ${idx + 1} has invalid dimensions ${page.width}x${page.height}`);
    }

    let streamBytes: Uint8Array;
    let filterDecl = '';
    if (page.format === 'jpeg') {
      if (page.data.length < 4 || page.data[0] !== 0xff || page.data[1] !== 0xd8) {
        throw new Error(`Page ${idx + 1} JPEG stream is invalid`);
      }
      streamBytes = page.data;
      filterDecl = ' /Filter /DCTDecode';
    } else {
      const expected = page.width * page.height * (page.format === 'rgba' ? 4 : 3);
      if (page.data.length !== expected) {
        throw new RangeError(
          `Page ${idx + 1} expected ${expected} ${page.format.toUpperCase()} bytes, got ${page.data.length}`,
        );
      }
      const rgb =
        page.format === 'rgba'
          ? rgbaToRgb(page.data, page.width, page.height, page.backgroundColor ?? [255, 255, 255])
          : page.data;
      if (compressRgb) {
        streamBytes = zlibSync(rgb, { level: 6 });
        filterDecl = ' /Filter /FlateDecode';
      } else {
        streamBytes = rgb;
      }
    }

    startObj(imgObjId);
    builder.writeAscii(
      `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8${filterDecl} /Length ${streamBytes.byteLength} >>\nstream\n`,
    );
    builder.writeBytes(streamBytes);
    builder.writeAscii('\nendstream');
    endObj();

    const m = resolvePageMetrics(page, defaultSize, defaultMargin, dpi);
    const imgName = `Im${idx}`;
    const contentStream = `q ${fmt(m.drawW)} 0 0 ${fmt(m.drawH)} ${fmt(m.offsetX)} ${fmt(m.offsetY)} cm /${imgName} Do Q`;
    const contentBytes = encoder.encode(contentStream);

    startObj(contentObjId);
    builder.writeAscii(`<< /Length ${contentBytes.byteLength} >>\nstream\n`);
    builder.writeBytes(contentBytes);
    builder.writeAscii('\nendstream');
    endObj();

    startObj(pageObjId);
    builder.writeAscii(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${fmt(m.pageW)} ${fmt(m.pageH)}] ` +
        `/Resources << /XObject << /${imgName} ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>`,
    );
    endObj();
  }

  let infoObjId: number | null = null;
  if (options.title || options.author || options.creator || options.createdAt) {
    infoObjId = nextObjId++;
    const parts: string[] = [];
    if (options.title) parts.push(`/Title (${escapePdfString(options.title)})`);
    if (options.author) parts.push(`/Author (${escapePdfString(options.author)})`);
    parts.push(`/Creator (${escapePdfString(options.creator ?? 'P-Snap')})`);
    parts.push('/Producer (P-Snap Offline PDF Encoder)');
    parts.push(`/CreationDate (${formatPdfDate(options.createdAt ?? new Date())})`);
    startObj(infoObjId);
    builder.writeAscii(`<< ${parts.join(' ')} >>`);
    endObj();
  }

  const xrefStart = builder.byteLength;
  const totalObjects = nextObjId;
  builder.writeAscii(`xref\n0 ${totalObjects}\n`);
  builder.writeAscii('0000000000 65535 f \n');
  for (let id = 1; id < totalObjects; id += 1) {
    const off = offsets[id] ?? 0;
    builder.writeAscii(`${String(off).padStart(10, '0')} 00000 n \n`);
  }

  const infoRef = infoObjId !== null ? ` /Info ${infoObjId} 0 R` : '';
  builder.writeAscii(
    `trailer\n<< /Size ${totalObjects} /Root ${catalogId} 0 R${infoRef} >>\n` +
      `startxref\n${xrefStart}\n%%EOF\n`,
  );

  return builder.toUint8Array();
}

export function encodePdfBlob(
  pages: readonly PdfImagePage[],
  options: PdfEncoderOptions = {},
): Blob {
  const bytes = encodePdf(pages, options);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: 'application/pdf' });
}
