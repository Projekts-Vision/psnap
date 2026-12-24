import { interpolateFilenamePattern } from '@/domain/recipes';

export interface RegexValidationResult {
  valid: boolean;
  error?: string;
}

const MAX_REGEX_LENGTH = 120;
const NESTED_QUANTIFIER_RE = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)[+*?]/;
const BACKREF_RE = /\\[1-9]/;
const QUANTIFIED_ALT_RE = /\((?:[^()\\|]|\\.)+\|(?:[^()\\|]|\\.)+\)[+*]{1,2}/;

export function validateSafeRegexPattern(pattern: string): RegexValidationResult {
  const trimmed = pattern.trim();
  if (trimmed.length === 0) {
    return { valid: false, error: 'Pattern cannot be empty.' };
  }
  if (trimmed.length > MAX_REGEX_LENGTH) {
    return {
      valid: false,
      error: `Pattern exceeds the ${MAX_REGEX_LENGTH}-character safety limit.`,
    };
  }
  if (BACKREF_RE.test(trimmed)) {
    return {
      valid: false,
      error: 'Backreferences are disallowed to prevent catastrophic backtracking.',
    };
  }
  if (NESTED_QUANTIFIER_RE.test(trimmed)) {
    return {
      valid: false,
      error: 'Nested quantifiers are disallowed to prevent ReDoS slowdowns.',
    };
  }
  if (QUANTIFIED_ALT_RE.test(trimmed)) {
    return {
      valid: false,
      error: 'Repeated alternation groups are disallowed for safety.',
    };
  }
  try {
    new RegExp(trimmed, 'g');
    return { valid: true };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Invalid regular expression.',
    };
  }
}

export interface ShortcutConflict {
  shortcut: string;
  commandNames: string[];
}

export interface CommandEntry {
  name?: string;
  description?: string;
  shortcut?: string;
}

export function detectShortcutConflicts(commands: readonly CommandEntry[]): ShortcutConflict[] {
  const byShortcut = new Map<string, string[]>();
  for (const cmd of commands) {
    const key = cmd.shortcut?.trim();
    if (!key) continue;
    const label = cmd.description || cmd.name || 'Unnamed command';
    const existing = byShortcut.get(key);
    if (existing) {
      existing.push(label);
    } else {
      byShortcut.set(key, [label]);
    }
  }
  return [...byShortcut.entries()]
    .filter(([, names]) => names.length > 1)
    .map(([shortcut, commandNames]) => ({ shortcut, commandNames }));
}

export interface FilenamePreviewInput {
  pattern: string;
  format: 'png' | 'jpeg' | 'webp';
  domain?: string;
  mode?: string;
  preset?: string;
  title?: string;
  width?: number;
  height?: number;
  date?: Date;
}

export function previewExportFilename(input: FilenamePreviewInput): string {
  const sampleDate = input.date ?? new Date(Date.UTC(2026, 0, 15, 14, 30, 5));
  return interpolateFilenamePattern(
    input.pattern.trim() || 'psnap-{domain}-{date}-{time}',
    {
      domain: input.domain ?? 'example.com',
      date: sampleDate,
      time: sampleDate,
      width: input.width ?? 1440,
      height: input.height ?? 900,
      mode: input.mode ?? 'viewport',
      preset: input.preset ?? 'desktop-1440',
      title: input.title ?? 'dashboard',
    },
    input.format,
  );
}
