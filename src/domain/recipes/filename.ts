import { ensureExtension, extractDomain, sanitizeFilename } from '@/shared/utilities';

export const SUPPORTED_FILENAME_TOKENS = [
  'domain',
  'date',
  'time',
  'width',
  'height',
  'mode',
  'preset',
  'title',
] as const;

export type FilenameToken = (typeof SUPPORTED_FILENAME_TOKENS)[number];

export interface FilenameTokenValues {
  domain?: string;
  url?: string;
  date?: string | Date;
  time?: string | Date;
  width?: number;
  height?: number;
  mode?: string;
  preset?: string;
  title?: string;
}

function formatDatePart(value: string | Date | undefined): string {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  const d = value instanceof Date ? value : new Date();
  const year = String(d.getUTCFullYear());
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatTimePart(value: string | Date | undefined): string {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  const d = value instanceof Date ? value : new Date();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${hh}-${mm}-${ss}`;
}

export function extractFilenameTokens(pattern: string): FilenameToken[] {
  const matches = pattern.matchAll(/\{([a-z]+)\}/gi);
  const found: FilenameToken[] = [];
  const allowed = new Set<string>(SUPPORTED_FILENAME_TOKENS);
  for (const match of matches) {
    const token = (match[1] ?? '').toLowerCase();
    if (allowed.has(token) && !found.includes(token as FilenameToken)) {
      found.push(token as FilenameToken);
    }
  }
  return found;
}

export function interpolateFilenamePattern(
  pattern: string,
  values: FilenameTokenValues,
  extension?: string,
): string {
  const replacements: Record<FilenameToken, string> = {
    domain: values.domain
      ? sanitizeFilename(values.domain, { fallback: 'page', maxLength: 48 })
      : extractDomain(values.url),
    date: formatDatePart(values.date),
    time: formatTimePart(values.time),
    width: values.width !== undefined ? String(Math.max(0, Math.round(values.width))) : '0',
    height: values.height !== undefined ? String(Math.max(0, Math.round(values.height))) : '0',
    mode: values.mode ? values.mode.trim() : 'capture',
    preset: values.preset ? values.preset.trim() : 'custom',
    title: values.title ? values.title.trim() : 'untitled',
  };

  const interpolated = pattern.replace(/\{([a-z]+)\}/gi, (full, key: string) => {
    const lower = key.toLowerCase() as FilenameToken;
    return lower in replacements ? replacements[lower] : '';
  });

  const sanitized = sanitizeFilename(interpolated, { fallback: 'psnap-capture' });
  return extension ? ensureExtension(sanitized, extension) : sanitized;
}
