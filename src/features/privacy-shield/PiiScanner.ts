import type {
  CustomPatternValidation,
  CustomPrivacyPattern,
  FormFieldDescriptor,
  PatternScanError,
  PrivacyCandidate,
  PrivacyCategory,
  PrivacyConfidence,
  PrivacyRect,
  PrivacyScanInput,
  PrivacyScanResult,
} from './types';

export const MAX_CUSTOM_PATTERN_LENGTH = 200;
const MAX_MATCHES_PER_NODE = 50;
const ALLOWED_FLAGS = new Set(['i', 'm', 'u']);

// RFC-practical email pattern bounded to avoid catastrophic backtracking.
const EMAIL_REGEX =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9][A-Za-z0-9._%+-]{0,63}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+(?![A-Za-z0-9._%+-])/g;

// Payment card candidate: 13–19 digits with optional single spaces or hyphens.
const CARD_CANDIDATE_REGEX = /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g;

// International/US phone candidate; tightened further by digit-count and false-positive guards.
const PHONE_CANDIDATE_REGEX =
  /(?<![A-Za-z0-9/])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,4}[\s.-])?\d{3,4}[\s.-]?\d{3,4}(?:[\s.-]?\d{1,4})?(?![A-Za-z0-9/])/g;

// IPv4 candidate; each octet is validated numerically in [0, 255].
const IPV4_CANDIDATE_REGEX = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g;

// IPv6 candidate; validated strictly in isValidIpv6.
const IPV6_CANDIDATE_REGEX =
  /(?<![A-Fa-f0-9:])(?:[A-Fa-f0-9]{1,4}:){1,7}[A-Fa-f0-9]{0,4}(?::[A-Fa-f0-9]{1,4}){0,7}(?![A-Fa-f0-9:])|(?<![A-Fa-f0-9:])::(?:[A-Fa-f0-9]{1,4}:){0,6}[A-Fa-f0-9]{1,4}(?![A-Fa-f0-9:])/g;

// Common date/version patterns that can look like phone numbers.
const DATE_LIKE_REGEX = /^(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})$/;
const VERSION_LIKE_REGEX = /^\d+\.\d+\.\d+(?:\.\d+)?$/;
const DECIMAL_PRICE_REGEX = /^\d+\.\d{2}$/;
const REPEATED_NESTED_QUANTIFIER_REGEX = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)[+*{]/;
const BACKREF_REGEX = /\\[1-9]/;
const OVERLAPPING_ALTERNATION_REGEX = /\([^()]*\|[^()]*\)[+*]/;

const SENSITIVE_AUTOCOMPLETE_VALUES = new Map<
  string,
  { label: string; confidence: PrivacyConfidence }
>([
  ['current-password', { label: 'password', confidence: 'high' }],
  ['new-password', { label: 'new password', confidence: 'high' }],
  ['cc-number', { label: 'card number', confidence: 'high' }],
  ['cc-csc', { label: 'card security code', confidence: 'high' }],
  ['cc-exp', { label: 'card expiry', confidence: 'high' }],
  ['cc-exp-month', { label: 'card expiry month', confidence: 'high' }],
  ['cc-exp-year', { label: 'card expiry year', confidence: 'high' }],
  ['cc-name', { label: 'cardholder name', confidence: 'medium' }],
  ['one-time-code', { label: 'one-time code', confidence: 'high' }],
]);

const SENSITIVE_FIELD_KEYWORDS: ReadonlyArray<{
  test: RegExp;
  label: string;
  confidence: PrivacyConfidence;
}> = [
  { test: /\b(?:ssn|social[-_\s]?security)\b/i, label: 'SSN', confidence: 'high' },
  {
    test: /\b(?:cc[-_\s]?(?:num|number)|card[-_\s]?number)\b/i,
    label: 'card number',
    confidence: 'high',
  },
  {
    test: /\b(?:cvv|cvc|cc[-_\s]?csc|security[-_\s]?code)\b/i,
    label: 'card security code',
    confidence: 'high',
  },
  {
    test: /\b(?:iban|routing[-_\s]?number|bank[-_\s]?account)\b/i,
    label: 'bank account',
    confidence: 'high',
  },
  { test: /\b(?:tax[-_\s]?id|ein|tin|passport)\b/i, label: 'government ID', confidence: 'high' },
  {
    test: /\b(?:api[-_\s]?key|secret[-_\s]?key|access[-_\s]?token|private[-_\s]?key)\b/i,
    label: 'API secret',
    confidence: 'high',
  },
  {
    test: /\b(?:passwd|password|passcode|pin[-_\s]?code)\b/i,
    label: 'password/PIN',
    confidence: 'high',
  },
  {
    test: /\b(?:birth[-_\s]?date|dob|date[-_\s]?of[-_\s]?birth)\b/i,
    label: 'date of birth',
    confidence: 'medium',
  },
];

interface MatchSpan {
  start: number;
  end: number;
  value: string;
}

function createCandidateId(prefix: string, index: number, rect: PrivacyRect): string {
  return `${prefix}-${index}-${Math.round(rect.x)}-${Math.round(rect.y)}`;
}

function normalizeDigits(value: string): string {
  return value.replace(/\D/g, '');
}

/** Standard Luhn checksum validation for payment card numbers (13–19 digits). */
export function luhnCheck(raw: string): boolean {
  const digits = normalizeDigits(raw);
  if (digits.length < 13 || digits.length > 19) return false;
  if (/^(\d)\1+$/.test(digits)) return false;

  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    const code = digits.charCodeAt(i) - 48;
    if (code < 0 || code > 9) return false;
    let add = code;
    if (shouldDouble) {
      add *= 2;
      if (add > 9) add -= 9;
    }
    sum += add;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

/** Validates IPv4 dotted-quad with strict 0–255 octet bounds. */
export function isValidIpv4(value: string): boolean {
  const parts = value.split('.');
  if (parts.length !== 4) return false;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    if (part.length > 1 && part.startsWith('0')) return false;
    const num = Number(part);
    if (!Number.isInteger(num) || num < 0 || num > 255) return false;
  }
  return true;
}

/** Validates full and compressed IPv6 addresses while rejecting time strings like 12:34:56. */
export function isValidIpv6(value: string): boolean {
  if (!value.includes(':') || value.length < 3 || value.length > 45) return false;
  if (value === '::') return false;
  if (value.includes(':::')) return false;

  const doubleColonParts = value.split('::');
  if (doubleColonParts.length > 2) return false;

  const hextetRegex = /^[A-Fa-f0-9]{1,4}$/;
  const isValidGroupList = (segment: string): { valid: boolean; count: number } => {
    if (!segment) return { valid: true, count: 0 };
    const groups = segment.split(':');
    let count = 0;
    for (let i = 0; i < groups.length; i += 1) {
      const group = groups[i];
      if (!group) return { valid: false, count: 0 };
      if (i === groups.length - 1 && group.includes('.')) {
        if (!isValidIpv4(group)) return { valid: false, count: 0 };
        count += 2;
      } else if (hextetRegex.test(group)) {
        count += 1;
      } else {
        return { valid: false, count: 0 };
      }
    }
    return { valid: true, count };
  };

  if (doubleColonParts.length === 2) {
    const left = isValidGroupList(doubleColonParts[0] ?? '');
    const right = isValidGroupList(doubleColonParts[1] ?? '');
    return (
      left.valid && right.valid && left.count + right.count < 8 && left.count + right.count >= 1
    );
  }

  const full = isValidGroupList(value);
  return full.valid && full.count === 8;
}

function isLikelyPhoneNumber(raw: string): boolean {
  const trimmed = raw.trim();
  if (DATE_LIKE_REGEX.test(trimmed)) return false;
  if (VERSION_LIKE_REGEX.test(trimmed)) return false;
  if (DECIMAL_PRICE_REGEX.test(trimmed)) return false;

  // Reject pure dot-separated quads that are valid IPv4 addresses.
  if (isValidIpv4(trimmed)) return false;

  const digits = normalizeDigits(trimmed);
  if (digits.length < 7 || digits.length > 15) return false;

  // Reject all-identical digits (e.g., 0000000, 111-1111) or bare short numbers without separators.
  if (/^(\d)\1+$/.test(digits)) return false;
  const hasFormatting = /[+\s().-]/.test(trimmed);
  if (!hasFormatting && digits.length < 10) return false;

  // Avoid matching plain large numbers like timestamps (13-digit unix ms starting with 1[5-9] without formatting).
  if (!hasFormatting && digits.length === 13 && /^1[4-9]\d{11}$/.test(digits)) return false;

  return true;
}

/** Returns a safe masked preview so raw sensitive strings are never shown or logged. */
export function maskSensitiveValue(value: string, category: PrivacyCategory): string {
  const trimmed = value.trim();
  switch (category) {
    case 'email': {
      const atIdx = trimmed.indexOf('@');
      if (atIdx <= 0) return '•••@•••';
      const local = trimmed.slice(0, atIdx);
      const domain = trimmed.slice(atIdx + 1);
      const lastDot = domain.lastIndexOf('.');
      const domainHead = domain.slice(0, 1) || '•';
      const tld = lastDot >= 0 ? domain.slice(lastDot) : '';
      return `${local.slice(0, 1)}***@${domainHead}***${tld}`;
    }
    case 'card': {
      const digits = normalizeDigits(trimmed);
      const tail = digits.slice(-4);
      return `•••• •••• •••• ${tail.padStart(4, '•')}`;
    }
    case 'phone': {
      const digits = normalizeDigits(trimmed);
      const visibleCount = digits.length >= 10 ? 4 : 2;
      const tail = digits.slice(-visibleCount);
      return `••• ••• ${tail}`;
    }
    case 'ipv4': {
      const octets = trimmed.split('.');
      if (octets.length !== 4) return '•••.•••.•••.•••';
      return `${octets[0]}.•••.•••.${octets[3]}`;
    }
    case 'ipv6': {
      const segments = trimmed.split(':').filter(Boolean);
      if (segments.length === 0) return '••••:••••';
      const first = segments[0] ?? '••••';
      const last = segments.length > 1 ? (segments[segments.length - 1] ?? '••••') : '••••';
      return `${first}:••••:••••:${last}`;
    }
    case 'form-field':
      return trimmed.startsWith('[') ? trimmed : '[sensitive field]';
    case 'custom':
    default: {
      if (trimmed.length >= 6) {
        return `${trimmed.slice(0, 1)}${'•'.repeat(Math.min(8, trimmed.length - 2))}${trimmed.slice(-1)}`;
      }
      return '•'.repeat(Math.max(4, trimmed.length));
    }
  }
}

/** Validates user-supplied custom regex patterns with syntax and ReDoS complexity guards. */
export function validateCustomPattern(pattern: string, flags = 'i'): CustomPatternValidation {
  const trimmed = pattern.trim();
  if (!trimmed) {
    return { valid: false, error: 'Pattern cannot be empty.' };
  }
  if (trimmed.length > MAX_CUSTOM_PATTERN_LENGTH) {
    return {
      valid: false,
      error: `Pattern exceeds the ${MAX_CUSTOM_PATTERN_LENGTH}-character safety limit.`,
    };
  }
  if (REPEATED_NESTED_QUANTIFIER_REGEX.test(trimmed)) {
    return {
      valid: false,
      error: 'Nested quantifiers are blocked to prevent slow backtracking.',
    };
  }
  if (BACKREF_REGEX.test(trimmed)) {
    return {
      valid: false,
      error: 'Backreferences are blocked to keep local scanning bounded.',
    };
  }

  const sanitizedFlags = Array.from(
    new Set(flags.split('').filter((ch) => ALLOWED_FLAGS.has(ch))),
  ).join('');
  let warning: string | undefined;
  if (OVERLAPPING_ALTERNATION_REGEX.test(trimmed)) {
    warning = 'Repeated alternation group detected; verify this pattern runs fast on long pages.';
  }

  try {
    const compiled = new RegExp(trimmed, `${sanitizedFlags}g`);
    return { valid: true, compiled, warning };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid regular expression.';
    return { valid: false, error: message };
  }
}

function collectMatches(text: string, regex: RegExp): MatchSpan[] {
  const matches: MatchSpan[] = [];
  const clone = new RegExp(
    regex.source,
    regex.flags.includes('g') ? regex.flags : `${regex.flags}g`,
  );
  let count = 0;
  let match: RegExpExecArray | null = clone.exec(text);
  while (match !== null && count < MAX_MATCHES_PER_NODE) {
    const value = match[0];
    if (value.length === 0) {
      clone.lastIndex += 1;
    } else {
      matches.push({ start: match.index, end: match.index + value.length, value });
      count += 1;
    }
    match = clone.exec(text);
  }
  return matches;
}

function overlapsAny(start: number, end: number, spans: ReadonlyArray<MatchSpan>): boolean {
  return spans.some((span) => start < span.end && end > span.start);
}

function rectKey(category: PrivacyCategory, rect: PrivacyRect): string {
  return `${category}:${Math.round(rect.x)}:${Math.round(rect.y)}:${Math.round(rect.width)}:${Math.round(rect.height)}`;
}

function inspectFormField(field: FormFieldDescriptor, index: number): PrivacyCandidate | null {
  const type = (field.type ?? '').trim().toLowerCase();
  const autocomplete = (field.autocomplete ?? '').trim().toLowerCase().split(/\s+/).pop() ?? '';
  const combinedHint = [field.name ?? '', field.label ?? '', field.id ?? '']
    .join(' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();

  if (type === 'password') {
    return {
      id: createCandidateId('form', index, field.rect),
      category: 'form-field',
      maskedPreview: maskSensitiveValue('[password field]', 'form-field'),
      confidence: 'high',
      rect: field.rect,
      selected: true,
      reason: 'Password input field detected',
    };
  }

  const autoMatch = SENSITIVE_AUTOCOMPLETE_VALUES.get(autocomplete);
  if (autoMatch) {
    return {
      id: createCandidateId('form', index, field.rect),
      category: 'form-field',
      maskedPreview: maskSensitiveValue(`[${autoMatch.label} field]`, 'form-field'),
      confidence: autoMatch.confidence,
      rect: field.rect,
      selected: true,
      reason: `Sensitive autocomplete="${autocomplete}" attribute`,
    };
  }

  if (combinedHint && type !== 'hidden' && type !== 'button' && type !== 'submit') {
    for (const rule of SENSITIVE_FIELD_KEYWORDS) {
      if (rule.test.test(combinedHint)) {
        return {
          id: createCandidateId('form', index, field.rect),
          category: 'form-field',
          maskedPreview: maskSensitiveValue(`[${rule.label} field]`, 'form-field'),
          confidence: rule.confidence,
          rect: field.rect,
          selected: true,
          reason: `Sensitive ${rule.label} form field indicator`,
        };
      }
    }
  }

  return null;
}

function isCategoryEnabled(
  category: PrivacyCategory,
  enabled?: Partial<Record<PrivacyCategory, boolean>>,
): boolean {
  if (!enabled) return true;
  return enabled[category] !== false;
}

function compileCustomPatterns(patterns: ReadonlyArray<CustomPrivacyPattern>): {
  compiled: Array<{ id: string; label: string; regex: RegExp }>;
  errors: PatternScanError[];
} {
  const compiled: Array<{ id: string; label: string; regex: RegExp }> = [];
  const errors: PatternScanError[] = [];

  for (const entry of patterns) {
    if (!entry.enabled) continue;
    const validation = validateCustomPattern(entry.pattern, entry.flags);
    if (!validation.valid || !validation.compiled) {
      errors.push({
        id: entry.id,
        label: entry.label || 'Custom pattern',
        error: validation.error ?? 'Invalid pattern.',
      });
      continue;
    }
    compiled.push({
      id: entry.id,
      label: entry.label || 'Custom pattern',
      regex: validation.compiled,
    });
  }

  return { compiled, errors };
}

/**
 * Deterministic local PII scanner (zero cloud, zero LLM/external calls, zero WASM OCR).
 * Returns masked candidates only; raw sensitive strings are never retained or logged.
 */
export function scanForPrivacyCandidates(input: PrivacyScanInput): PrivacyScanResult {
  const candidates: PrivacyCandidate[] = [];
  const seenKeys = new Set<string>();
  let sequence = 0;

  const pushCandidate = (candidate: Omit<PrivacyCandidate, 'id'>): void => {
    const key = rectKey(candidate.category, candidate.rect);
    if (candidate.category !== 'custom' && seenKeys.has(key)) return;
    seenKeys.add(key);
    sequence += 1;
    candidates.push({
      ...candidate,
      id: createCandidateId(candidate.category, sequence, candidate.rect),
    });
  };

  const { compiled: customCompiled, errors: patternErrors } = compileCustomPatterns(
    input.customPatterns ?? [],
  );

  for (const node of input.textNodes) {
    const text = node.text;
    if (!text || text.trim().length < 3) continue;

    const cardSpans: MatchSpan[] = [];

    if (isCategoryEnabled('card', input.enabledCategories)) {
      for (const match of collectMatches(text, CARD_CANDIDATE_REGEX)) {
        if (!luhnCheck(match.value)) continue;
        cardSpans.push(match);
        pushCandidate({
          category: 'card',
          maskedPreview: maskSensitiveValue(match.value, 'card'),
          confidence: 'high',
          rect: node.rect,
          selected: true,
          reason: 'Payment card number passed Luhn checksum validation',
        });
      }
    }

    if (isCategoryEnabled('email', input.enabledCategories)) {
      for (const match of collectMatches(text, EMAIL_REGEX)) {
        if (match.value.length > 254) continue;
        pushCandidate({
          category: 'email',
          maskedPreview: maskSensitiveValue(match.value, 'email'),
          confidence: 'high',
          rect: node.rect,
          selected: true,
          reason: 'Email address pattern detected',
        });
      }
    }

    if (isCategoryEnabled('ipv4', input.enabledCategories)) {
      for (const match of collectMatches(text, IPV4_CANDIDATE_REGEX)) {
        if (!isValidIpv4(match.value)) continue;
        pushCandidate({
          category: 'ipv4',
          maskedPreview: maskSensitiveValue(match.value, 'ipv4'),
          confidence: 'medium',
          rect: node.rect,
          selected: true,
          reason: 'IPv4 address detected (octets 0–255 verified)',
        });
      }
    }

    if (isCategoryEnabled('ipv6', input.enabledCategories)) {
      for (const match of collectMatches(text, IPV6_CANDIDATE_REGEX)) {
        if (!isValidIpv6(match.value)) continue;
        pushCandidate({
          category: 'ipv6',
          maskedPreview: maskSensitiveValue(match.value, 'ipv6'),
          confidence: 'medium',
          rect: node.rect,
          selected: true,
          reason: 'IPv6 address format verified',
        });
      }
    }

    if (isCategoryEnabled('phone', input.enabledCategories)) {
      for (const match of collectMatches(text, PHONE_CANDIDATE_REGEX)) {
        if (overlapsAny(match.start, match.end, cardSpans)) continue;
        if (!isLikelyPhoneNumber(match.value)) continue;
        pushCandidate({
          category: 'phone',
          maskedPreview: maskSensitiveValue(match.value, 'phone'),
          confidence: 'medium',
          rect: node.rect,
          selected: true,
          reason: 'Phone number format detected',
        });
      }
    }

    if (isCategoryEnabled('custom', input.enabledCategories) && customCompiled.length > 0) {
      for (const custom of customCompiled) {
        for (const match of collectMatches(text, custom.regex)) {
          pushCandidate({
            category: 'custom',
            maskedPreview: maskSensitiveValue(match.value, 'custom'),
            confidence: 'medium',
            rect: node.rect,
            selected: true,
            reason: `Matched custom rule: ${custom.label}`,
            patternLabel: custom.label,
          });
        }
      }
    }
  }

  if (isCategoryEnabled('form-field', input.enabledCategories)) {
    input.formFields.forEach((field, index) => {
      const candidate = inspectFormField(field, index + 1);
      if (candidate) {
        const key = rectKey(candidate.category, candidate.rect);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          candidates.push(candidate);
        }
      }
    });
  }

  return {
    candidates,
    patternErrors,
    scannedNodes: input.textNodes.length,
    scannedFormFields: input.formFields.length,
  };
}
