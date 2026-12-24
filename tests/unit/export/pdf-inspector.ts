export interface PdfInspectionResult {
  validHeader: boolean;
  headerVersion: string | null;
  hasEof: boolean;
  startXrefOffset: number | null;
  hasXrefAtOffset: boolean;
  objectCount: number;
  verifiedXrefEntries: number;
  brokenXrefEntries: Array<{ objNum: number; offset: number; actual: string }>;
  pageCount: number;
  hasCatalog: boolean;
  hasPagesRoot: boolean;
  imageXObjectCount: number;
  errors: string[];
}

const DECODER = new TextDecoder('latin1');

/**
 * Parses and validates raw PDF 1.4 binary bytes without external libraries.
 * Verifies header, startxref, xref byte offsets, catalog/pages tree, and image XObjects.
 */
export function inspectPdfBinary(bytes: Uint8Array): PdfInspectionResult {
  const errors: string[] = [];
  const text = DECODER.decode(bytes);

  const headerMatch = /^%PDF-(\d+\.\d+)/.exec(text);
  const validHeader = headerMatch !== null;
  const headerVersion = headerMatch ? headerMatch[1] : null;
  if (!validHeader) {
    errors.push('Missing %PDF-x.y header at byte 0');
  } else if (headerVersion !== '1.4') {
    errors.push(`Expected PDF version 1.4, got ${headerVersion}`);
  }

  const tail = text.slice(Math.max(0, text.length - 128));
  const hasEof = /%%EOF\s*$/.test(tail);
  if (!hasEof) {
    errors.push('Missing %%EOF trailer marker');
  }

  const startXrefMatch = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail);
  const startXrefOffset = startXrefMatch ? Number(startXrefMatch[1]) : null;
  let hasXrefAtOffset = false;
  let verifiedXrefEntries = 0;
  const brokenXrefEntries: Array<{ objNum: number; offset: number; actual: string }> = [];

  if (startXrefOffset === null || !Number.isInteger(startXrefOffset)) {
    errors.push('Missing or invalid startxref offset');
  } else if (startXrefOffset < 0 || startXrefOffset >= bytes.length) {
    errors.push(`startxref offset ${startXrefOffset} out of bounds (size ${bytes.length})`);
  } else {
    const xrefSlice = text.slice(startXrefOffset);
    hasXrefAtOffset = xrefSlice.startsWith('xref');
    if (!hasXrefAtOffset) {
      errors.push(`Byte offset ${startXrefOffset} does not start with "xref"`);
    } else {
      const xrefBodyMatch = /^xref\r?\n([\s\S]*?)trailer/.exec(xrefSlice);
      if (!xrefBodyMatch) {
        errors.push('Malformed xref table or missing trailer keyword');
      } else {
        const lines = xrefBodyMatch[1]
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean);
        let currentObj = 0;
        for (const line of lines) {
          const header = /^(\d+)\s+(\d+)$/.exec(line);
          if (header) {
            currentObj = Number(header[1]);
            continue;
          }
          const entry = /^(\d{10})\s+(\d{5})\s+([nf])$/.exec(line);
          if (!entry) {
            errors.push(`Unrecognized xref entry line: "${line}"`);
            continue;
          }
          const offset = Number(entry[1]);
          const status = entry[3];
          if (status === 'n') {
            const actual = text.slice(offset, offset + 24).replace(/\r?\n/g, ' ');
            const expectedPrefix = `${currentObj} ${Number(entry[2])} obj`;
            if (actual.startsWith(expectedPrefix)) {
              verifiedXrefEntries += 1;
            } else {
              brokenXrefEntries.push({ objNum: currentObj, offset, actual });
              errors.push(
                `xref mismatch for obj ${currentObj} at offset ${offset}: expected "${expectedPrefix}", got "${actual}"`,
              );
            }
          }
          currentObj += 1;
        }
      }
    }
  }

  const objectMatches = text.match(/\b\d+\s+\d+\s+obj\b/g) ?? [];
  const hasCatalog = /\/Type\s*\/Catalog\b/.test(text);
  const hasPagesRoot = /\/Type\s*\/Pages\b/.test(text);
  const pageMatches = text.match(/\/Type\s*\/Page\b(?!s)/g) ?? [];
  const imageMatches = text.match(/\/Subtype\s*\/Image\b/g) ?? [];

  if (!hasCatalog) errors.push('Missing /Type /Catalog object');
  if (!hasPagesRoot) errors.push('Missing /Type /Pages object');
  if (pageMatches.length === 0) errors.push('PDF contains zero /Type /Page objects');

  return {
    validHeader,
    headerVersion,
    hasEof,
    startXrefOffset,
    hasXrefAtOffset,
    objectCount: objectMatches.length,
    verifiedXrefEntries,
    brokenXrefEntries,
    pageCount: pageMatches.length,
    hasCatalog,
    hasPagesRoot,
    imageXObjectCount: imageMatches.length,
    errors,
  };
}
