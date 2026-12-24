import { describe, expect, it } from 'vitest';
import {
  createId,
  createLogger,
  ensureExtension,
  extractDomain,
  isPSnapError,
  PSNAP_ERROR_CODES,
  PSnapError,
  redactLogValue,
  redactUrlString,
  sanitizeFilename,
  toPSnapError,
  type LogEntry,
} from '@/shared';

describe('shared utilities', () => {
  describe('createId', () => {
    it('creates unique UUID-like ids and sanitizes prefixes', () => {
      const a = createId();
      const b = createId();
      expect(a).not.toBe(b);
      expect(a.length).toBeGreaterThanOrEqual(32);

      const prefixed = createId('cap/..\\*123');
      expect(prefixed.startsWith('cap123_')).toBe(true);
    });

    it('omits prefix separator when prefix strips to empty', () => {
      const id = createId('///!!!');
      expect(id.includes('_')).toBe(false);
    });
  });

  describe('sanitizeFilename', () => {
    it('strips traversal, separators, invalid chars, and control bytes', () => {
      expect(sanitizeFilename('../../../etc/passwd')).toBe('etc-passwd');
      expect(sanitizeFilename('foo\\bar\x00baz:qux*?.png')).toBe('foo-barbazqux.png');
    });

    it('guards reserved Windows device names with and without extensions', () => {
      expect(sanitizeFilename('CON')).toBe('_CON');
      expect(sanitizeFilename('nul.png')).toBe('_nul.png');
      expect(sanitizeFilename('lpt1.jpeg')).toBe('_lpt1.jpeg');
    });

    it('falls back when input reduces to empty and caps length while preserving extension', () => {
      expect(sanitizeFilename('...   ///')).toBe('psnap-capture');
      expect(sanitizeFilename('///', { fallback: 'shot' })).toBe('shot');

      const longName = `${'a'.repeat(200)}.png`;
      const result = sanitizeFilename(longName, { maxLength: 40 });
      expect(result.length).toBeLessThanOrEqual(40);
      expect(result.endsWith('.png')).toBe(true);
    });

    it('ensures normalized lowercase extension without duplicating', () => {
      expect(ensureExtension('report', 'PNG')).toBe('report.png');
      expect(ensureExtension('report.png', '.png')).toBe('report.png');
      expect(ensureExtension('report', '.webp')).toBe('report.webp');
    });

    it('extracts and sanitizes domain safely', () => {
      expect(extractDomain('https://www.example.com/path?token=123')).toBe('example.com');
      expect(extractDomain('not-a-url')).toBe('page');
      expect(extractDomain(undefined)).toBe('page');
    });
  });

  describe('redacting logger', () => {
    it('redacts sensitive object keys, binary buffers, data URLs, and long base64 strings', () => {
      const fakeBase64 = 'A'.repeat(160);
      const redacted = redactLogValue({
        authorization: 'Bearer secret',
        apiKey: 'sk-test-123',
        pageText: 'private invoice',
        dataUrl: 'data:image/png;base64,abc',
        payload: fakeBase64,
        rawPayload: new Uint8Array([1, 2, 3, 4]),
        view: new Int16Array(4),
        okField: 'visible',
      }) as Record<string, unknown>;

      expect(redacted.authorization).toBe('[REDACTED]');
      expect(redacted.apiKey).toBe('[REDACTED]');
      expect(redacted.pageText).toBe('[REDACTED]');
      expect(redacted.dataUrl).toBe('[REDACTED]');
      expect(redacted.payload).toContain('[REDACTED_BASE64:');
      expect(redacted.rawPayload).toBe('[REDACTED_BINARY:4]');
      expect(redacted.view).toBe('[REDACTED_BINARY:8]');
      expect(redacted.okField).toBe('visible');
    });

    it('redacts URL query and hash parameters on standalone URLs', () => {
      expect(redactUrlString('https://example.com/app?token=abc&session=xyz#secret')).toBe(
        'https://example.com/app?[REDACTED]#[REDACTED]',
      );
      expect(redactUrlString('https://example.com/clean')).toBe('https://example.com/clean');
    });

    it('redacts circular references and caps deep recursion', () => {
      const cyclic: Record<string, unknown> = { a: 1 };
      cyclic.self = cyclic;
      const out = redactLogValue(cyclic) as Record<string, unknown>;
      expect(out.self).toBe('[CIRCULAR]');

      let deep: Record<string, unknown> = { leaf: 'end' };
      for (let i = 0; i < 8; i += 1) {
        deep = { child: deep };
      }
      expect(JSON.stringify(redactLogValue(deep))).toContain('[MAX_DEPTH]');
    });

    it('routes redacted entries through injected sink', () => {
      const entries: LogEntry[] = [];
      const logger = createLogger('capture', (entry) => entries.push(entry));
      logger.info('https://app.example.test/doc?secret=1', { password: 'pw', count: 2 });
      expect(entries).toHaveLength(1);
      expect(entries[0]?.scope).toBe('capture');
      expect(entries[0]?.message).toBe('https://app.example.test/doc?[REDACTED]');
      expect(entries[0]?.data).toEqual({ password: '[REDACTED]', count: 2 });
    });
  });

  describe('PSnapError', () => {
    it('preserves code, recoverability, and normalizes unknown errors', () => {
      const code = Object.values(PSNAP_ERROR_CODES)[0];
      const err = new PSnapError({ code, message: 'boom', recoverable: false });
      expect(isPSnapError(err)).toBe(true);
      expect(isPSnapError(new Error('other'))).toBe(false);
      expect(err.code).toBe(code);
      expect(err.recoverable).toBe(false);

      const wrapped = toPSnapError(new Error('raw failure'), code);
      expect(isPSnapError(wrapped)).toBe(true);
      expect(wrapped.message).toBe('raw failure');
    });
  });
});
