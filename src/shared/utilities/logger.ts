const SENSITIVE_KEY_PATTERN =
  /^(?:authorization|cookie|set-cookie|token|access_?token|refresh_?token|secret|password|passwd|api_?key|page_?text|ocr_?text|inner_?html|outer_?html|raw_?html|data_?url|image_?data|bytes|pixels|buffer|blob|raw|text|body|content|query)$/i;

const DATA_URL_PATTERN = /^data:[a-z0-9/+.-]+(?:;[a-z0-9=-]+)*,/i;
const BASE64_LONG_PATTERN = /^[A-Za-z0-9+/=_-]{128,}$/;
const MAX_DEPTH = 5;
const MAX_STRING_LENGTH = 300;

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  level: LogLevel;
  scope: string;
  message: string;
  timestamp: number;
  data?: unknown;
}

export type LogSink = (entry: LogEntry) => void;

export interface Logger {
  debug(message: string, data?: unknown): void;
  info(message: string, data?: unknown): void;
  warn(message: string, data?: unknown): void;
  error(message: string, data?: unknown): void;
}

export function redactUrlString(value: string): string {
  if (!/^https?:\/\//i.test(value)) {
    return value;
  }
  try {
    const parsed = new URL(value);
    const hasQuery = parsed.search.length > 0;
    const hasHash = parsed.hash.length > 0;
    if (!hasQuery && !hasHash) {
      return value;
    }
    const suffix = [hasQuery ? '?[REDACTED]' : '', hasHash ? '#[REDACTED]' : ''].join('');
    return `${parsed.origin}${parsed.pathname}${suffix}`;
  } catch {
    return '[REDACTED_URL]';
  }
}

function redactString(value: string): string {
  if (DATA_URL_PATTERN.test(value)) {
    return '[REDACTED_DATA_URL]';
  }
  if (BASE64_LONG_PATTERN.test(value.trim())) {
    return `[REDACTED_BASE64:${value.length}]`;
  }
  const urlRedacted = redactUrlString(value);
  if (urlRedacted.length > MAX_STRING_LENGTH) {
    return `${urlRedacted.slice(0, MAX_STRING_LENGTH)}...[TRUNCATED:${urlRedacted.length}]`;
  }
  return urlRedacted;
}

function redactRecord(
  value: Record<string, unknown>,
  seen: WeakSet<object>,
  depth: number,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    result[key] = SENSITIVE_KEY_PATTERN.test(key)
      ? '[REDACTED]'
      : redactInternal(entry, seen, depth + 1);
  }
  return result;
}

function redactInternal(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (
    value === null ||
    value === undefined ||
    typeof value === 'boolean' ||
    typeof value === 'number'
  ) {
    return value;
  }
  if (typeof value === 'string') {
    return redactString(value);
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value !== 'object') {
    return `[${typeof value}]`;
  }
  if (value instanceof Uint8Array || value instanceof ArrayBuffer) {
    return `[REDACTED_BINARY:${value.byteLength}]`;
  }
  if (ArrayBuffer.isView(value)) {
    return `[REDACTED_BINARY:${value.byteLength}]`;
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
    };
  }
  if (seen.has(value)) {
    return '[CIRCULAR]';
  }
  if (depth >= MAX_DEPTH) {
    return '[MAX_DEPTH]';
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((item) => redactInternal(item, seen, depth + 1));
  }
  return redactRecord(value as Record<string, unknown>, seen, depth);
}

export function redactLogValue(value: unknown): unknown {
  return redactInternal(value, new WeakSet<object>(), 0);
}

function consoleSink(entry: LogEntry): void {
  const prefix = `[P-Snap:${entry.scope}]`;
  const args =
    entry.data !== undefined ? [prefix, entry.message, entry.data] : [prefix, entry.message];
  if (entry.level === 'error') {
    console.error(...args);
  } else if (entry.level === 'warn') {
    console.warn(...args);
  }
}

export function createLogger(scope: string, sink: LogSink = consoleSink): Logger {
  const emit = (level: LogLevel, message: string, data?: unknown): void => {
    sink({
      level,
      scope,
      message: redactString(message),
      timestamp: Date.now(),
      data: data !== undefined ? redactLogValue(data) : undefined,
    });
  };
  return {
    debug: (message, data) => emit('debug', message, data),
    info: (message, data) => emit('info', message, data),
    warn: (message, data) => emit('warn', message, data),
    error: (message, data) => emit('error', message, data),
  };
}

export const defaultLogger = createLogger('app');
