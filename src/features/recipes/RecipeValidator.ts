import {
  RECIPE_SCHEMA_VERSION,
  captureRecipeSchema,
  interpolateFilenamePattern,
  type CaptureRecipe,
  type FilenameTokenValues,
} from '@/domain/recipes';
import { createId } from '@/shared/utilities';

export const MAX_RECIPE_SELECTORS = 50;
export const MAX_SELECTOR_LENGTH = 256;

const FORBIDDEN_ARBITRARY_JS_KEYS = new Set([
  'script',
  'scripts',
  'code',
  'js',
  'javascript',
  'eval',
  'exec',
  'execute',
  'callback',
  'fn',
  'function',
  'handler',
  'hook',
  'html',
  'innerhtml',
  'outerhtml',
  'webhook',
  'endpoint',
  'remoteurl',
]);

const DISALLOWED_CONTENT_PATTERN =
  /(?:<script|<\/script|javascript:|vbscript:|data:|expression\s*\(|@import\b|url\s*\(|https?:\/\/|\/\/[a-z0-9.-]+\.[a-z]{2,}|\bon[a-z]+\s*=)/i;

const UNSAFE_SELECTOR_CHAR_PATTERN = /[<>`{};]/;

export interface SelectorSanitizeSuccess {
  ok: true;
  selector: string;
}

export interface SelectorSanitizeFailure {
  ok: false;
  reason: string;
}

export type SelectorSanitizeResult = SelectorSanitizeSuccess | SelectorSanitizeFailure;

export interface RecipeValidationSuccess {
  ok: true;
  recipe: CaptureRecipe;
  warnings: string[];
}

export interface RecipeValidationFailure {
  ok: false;
  errors: string[];
}

export type RecipeValidationResult = RecipeValidationSuccess | RecipeValidationFailure;

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function hasBalancedDelimiters(selector: string): boolean {
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote: '"' | "'" | null = null;
  let escaped = false;

  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      parenDepth -= 1;
      if (parenDepth < 0) return false;
    } else if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']') {
      bracketDepth -= 1;
      if (bracketDepth < 0) return false;
    }
  }

  return quote === null && parenDepth === 0 && bracketDepth === 0 && !escaped;
}

export function sanitizeCssSelector(raw: string): SelectorSanitizeResult {
  const selector = raw.trim();
  if (selector.length === 0) {
    return { ok: false, reason: 'Selector cannot be empty.' };
  }
  if (selector.length > MAX_SELECTOR_LENGTH) {
    return {
      ok: false,
      reason: `Selector exceeds maximum length of ${MAX_SELECTOR_LENGTH} characters.`,
    };
  }
  if (hasControlChars(selector)) {
    return { ok: false, reason: 'Selector contains control or null characters.' };
  }
  if (UNSAFE_SELECTOR_CHAR_PATTERN.test(selector)) {
    return { ok: false, reason: 'Selector contains disallowed syntax characters.' };
  }
  if (DISALLOWED_CONTENT_PATTERN.test(selector)) {
    return {
      ok: false,
      reason: 'Selector contains disallowed script, URL, or CSS injection pattern.',
    };
  }
  if (!hasBalancedDelimiters(selector)) {
    return { ok: false, reason: 'Selector has unbalanced quotes, brackets, or parentheses.' };
  }
  return { ok: true, selector };
}

export interface SelectorListResult {
  selectors: string[];
  errors: string[];
  truncated: boolean;
}

export function sanitizeSelectorList(rawSelectors: readonly string[]): SelectorListResult {
  const seen = new Set<string>();
  const selectors: string[] = [];
  const errors: string[] = [];
  let truncated = false;

  for (let i = 0; i < rawSelectors.length; i += 1) {
    const raw = rawSelectors[i] ?? '';
    if (raw.trim().length === 0) {
      continue;
    }
    const result = sanitizeCssSelector(raw);
    if (!result.ok) {
      errors.push(`Selector #${i + 1}: ${result.reason}`);
      continue;
    }
    if (seen.has(result.selector)) {
      continue;
    }
    if (selectors.length >= MAX_RECIPE_SELECTORS) {
      truncated = true;
      errors.push(`Selector limit exceeded (max ${MAX_RECIPE_SELECTORS}).`);
      break;
    }
    seen.add(result.selector);
    selectors.push(result.selector);
  }

  return { selectors, errors, truncated };
}

export function validateFilenamePattern(pattern: string): string | null {
  const trimmed = pattern.trim();
  if (trimmed.length === 0) {
    return 'Filename pattern cannot be empty.';
  }
  if (hasControlChars(trimmed)) {
    return 'Filename pattern contains control or null characters.';
  }
  if (/(?:\.\.[/\\]|^[/\\]|^[a-zA-Z]:)/.test(trimmed)) {
    return 'Filename pattern cannot contain path traversal or absolute paths.';
  }
  if (DISALLOWED_CONTENT_PATTERN.test(trimmed)) {
    return 'Filename pattern cannot contain scripts or remote URLs.';
  }
  return null;
}

function findForbiddenKeys(value: unknown, path = 'recipe'): string[] {
  const found: string[] = [];
  if (value === null || typeof value !== 'object') {
    return found;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      found.push(...findForbiddenKeys(value[i], `${path}[${i}]`));
    }
    return found;
  }
  const record = value as Record<string, unknown>;
  for (const [key, entry] of Object.entries(record)) {
    if (typeof entry === 'function') {
      found.push(`Field "${path}.${key}" cannot be a function.`);
      continue;
    }
    if (FORBIDDEN_ARBITRARY_JS_KEYS.has(key.toLowerCase())) {
      found.push(`Field "${path}.${key}" is not allowed in declarative recipes.`);
      continue;
    }
    found.push(...findForbiddenKeys(entry, `${path}.${key}`));
  }
  return found;
}

function checkTextFieldSafety(label: string, value: string | undefined): string | null {
  if (value === undefined) return null;
  if (hasControlChars(value)) {
    return `${label} contains control or null characters.`;
  }
  if (DISALLOWED_CONTENT_PATTERN.test(value)) {
    return `${label} contains disallowed script or remote URL content.`;
  }
  return null;
}

export function validateCaptureRecipe(raw: unknown): RecipeValidationResult {
  const forbiddenErrors = findForbiddenKeys(raw);
  if (forbiddenErrors.length > 0) {
    return { ok: false, errors: forbiddenErrors };
  }

  const parsed = captureRecipeSchema.safeParse(raw);
  if (!parsed.success) {
    const errors = parsed.error.issues.map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : 'recipe';
      return `${path}: ${issue.message}`;
    });
    return { ok: false, errors };
  }

  const recipe = parsed.data;
  const errors: string[] = [];
  const warnings: string[] = [];

  const textChecks = [
    checkTextFieldSafety('name', recipe.name),
    checkTextFieldSafety('description', recipe.description),
    checkTextFieldSafety('capture.viewportPresetId', recipe.capture.viewportPresetId),
    checkTextFieldSafety('composition.templateId', recipe.composition.templateId),
    checkTextFieldSafety('composition.brandKitId', recipe.composition.brandKitId),
    checkTextFieldSafety('composition.canvasPresetId', recipe.composition.canvasPresetId),
  ];
  for (const issue of textChecks) {
    if (issue) errors.push(issue);
  }

  const filenameError = validateFilenamePattern(recipe.export.filenamePattern);
  if (filenameError) {
    errors.push(`export.filenamePattern: ${filenameError}`);
  }

  if (recipe.pageAdjustments.hiddenSelectors.length > MAX_RECIPE_SELECTORS) {
    errors.push(
      `pageAdjustments.hiddenSelectors: Maximum ${MAX_RECIPE_SELECTORS} selectors allowed.`,
    );
  }

  const sanitizedSelectors: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < recipe.pageAdjustments.hiddenSelectors.length; i += 1) {
    const rawSelector = recipe.pageAdjustments.hiddenSelectors[i] ?? '';
    const check = sanitizeCssSelector(rawSelector);
    if (!check.ok) {
      errors.push(`pageAdjustments.hiddenSelectors[${i}]: ${check.reason}`);
      continue;
    }
    if (seen.has(check.selector)) {
      warnings.push(`Duplicate selector removed: "${check.selector}".`);
      continue;
    }
    seen.add(check.selector);
    sanitizedSelectors.push(check.selector);
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const normalized: CaptureRecipe = {
    ...recipe,
    pageAdjustments: {
      ...recipe.pageAdjustments,
      hiddenSelectors: sanitizedSelectors,
    },
  };

  if (normalized.export.format === 'png' && normalized.export.quality !== undefined) {
    warnings.push('PNG export is lossless; quality setting will be ignored.');
  }

  return { ok: true, recipe: normalized, warnings };
}

export function parseCaptureRecipeJson(json: string): RecipeValidationResult {
  if (json.length > 200_000) {
    return { ok: false, errors: ['Recipe JSON exceeds maximum allowed size (200 KB).'] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json) as unknown;
  } catch (err) {
    return {
      ok: false,
      errors: [err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON syntax.'],
    };
  }
  return validateCaptureRecipe(parsed);
}

export function serializeCaptureRecipe(recipe: CaptureRecipe): string {
  const result = validateCaptureRecipe(recipe);
  if (!result.ok) {
    throw new Error(`Cannot serialize invalid recipe: ${result.errors.join('; ')}`);
  }
  return JSON.stringify(result.recipe, null, 2);
}

export function createDefaultRecipe(
  overrides: Partial<Omit<CaptureRecipe, 'schemaVersion'>> = {},
): CaptureRecipe {
  const now = Date.now();
  return {
    schemaVersion: RECIPE_SCHEMA_VERSION,
    id: overrides.id ?? createId('recipe'),
    name: overrides.name ?? 'Untitled Recipe',
    ...(overrides.description !== undefined ? { description: overrides.description } : {}),
    capture: overrides.capture ?? {
      mode: 'viewport',
      delayMs: 0,
      scaleFactor: 2,
    },
    pageAdjustments: overrides.pageAdjustments ?? {
      hiddenSelectors: [],
      freezeAnimations: true,
    },
    composition: overrides.composition ?? {},
    export: overrides.export ?? {
      format: 'png',
      filenamePattern: '{domain}-{mode}-{date}',
    },
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  };
}

export function duplicateRecipe(recipe: CaptureRecipe, now = Date.now()): CaptureRecipe {
  const baseName = recipe.name.trim();
  const suffix = ' (Copy)';
  const maxBase = Math.max(1, 100 - suffix.length);
  const name = `${baseName.slice(0, maxBase)}${suffix}`;
  return {
    ...recipe,
    id: createId('recipe'),
    name,
    capture: { ...recipe.capture },
    pageAdjustments: {
      ...recipe.pageAdjustments,
      hiddenSelectors: [...recipe.pageAdjustments.hiddenSelectors],
    },
    composition: { ...recipe.composition },
    export: { ...recipe.export },
    createdAt: now,
    updatedAt: now,
  };
}

export function previewRecipeFilename(
  recipe: Pick<CaptureRecipe, 'name' | 'capture' | 'composition' | 'export'>,
  sample: FilenameTokenValues = {},
): string {
  const ext = recipe.export.format === 'jpeg' ? 'jpg' : recipe.export.format;
  return interpolateFilenamePattern(
    recipe.export.filenamePattern,
    {
      url: sample.url ?? 'https://example.com/product',
      domain: sample.domain ?? 'example.com',
      date: sample.date ?? new Date(Date.UTC(2026, 0, 15, 14, 30, 0)),
      time: sample.time ?? new Date(Date.UTC(2026, 0, 15, 14, 30, 0)),
      width: sample.width ?? 2880,
      height: sample.height ?? 1800,
      mode: sample.mode ?? recipe.capture.mode,
      preset:
        sample.preset ??
        recipe.capture.viewportPresetId ??
        recipe.composition.canvasPresetId ??
        'custom',
      title: sample.title ?? recipe.name,
    },
    ext,
  );
}
