const RESERVED_WINDOWS_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);

export interface SanitizeFilenameOptions {
  fallback?: string;
  maxLength?: number;
}

function splitExtension(name: string): { stem: string; ext: string } {
  const lastDot = name.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === name.length - 1) {
    return { stem: name, ext: '' };
  }
  const ext = name.slice(lastDot);
  if (ext.length > 10 || /[^a-zA-Z0-9.]/.test(ext)) {
    return { stem: name, ext: '' };
  }
  return { stem: name.slice(0, lastDot), ext };
}

function stripControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      out += input[i];
    }
  }
  return out;
}

export function sanitizeFilename(input: string, options: SanitizeFilenameOptions = {}): string {
  const fallback = options.fallback ?? 'psnap-capture';
  const maxLength = Math.max(16, options.maxLength ?? 120);

  let cleaned = stripControlChars(input)
    .replace(/[/\\]+/g, '-')
    .replace(/\.\.+/g, '.')
    .replace(/[<>:"|?*]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.\s-]+/, '')
    .replace(/[.\s-]+$/, '');

  if (cleaned.length === 0) {
    cleaned = fallback;
  }

  const parts = splitExtension(cleaned);
  let stem = parts.stem.replace(/[.\s-]+$/, '');
  const ext = parts.ext;
  if (stem.length === 0) {
    stem = fallback;
  }

  if (RESERVED_WINDOWS_NAMES.has(stem.toUpperCase())) {
    stem = `_${stem}`;
  }

  const maxStemLength = Math.max(1, maxLength - ext.length);
  if (stem.length > maxStemLength) {
    stem = stem.slice(0, maxStemLength).replace(/[.\s-]+$/, '') || fallback.slice(0, maxStemLength);
  }

  if (RESERVED_WINDOWS_NAMES.has(stem.toUpperCase())) {
    stem = `_${stem}`.slice(0, maxStemLength);
  }

  return `${stem}${ext}`;
}

export function ensureExtension(filename: string, extension: string): string {
  const normalizedExt = extension.startsWith('.')
    ? extension.toLowerCase()
    : `.${extension.toLowerCase()}`;
  const lower = filename.toLowerCase();
  const base = lower.endsWith(normalizedExt) ? filename : `${filename}${normalizedExt}`;
  return sanitizeFilename(base);
}

export function extractDomain(url?: string): string {
  if (!url) {
    return 'page';
  }
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, '');
    return host ? sanitizeFilename(host, { fallback: 'page', maxLength: 64 }) : 'page';
  } catch {
    return 'page';
  }
}
