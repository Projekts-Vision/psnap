import { describe, expect, it } from 'vitest';
import {
  isValidIpv4,
  isValidIpv6,
  luhnCheck,
  maskSensitiveValue,
  scanForPrivacyCandidates,
  validateCustomPattern,
} from '@/features/privacy-shield/PiiScanner';

// Standard Luhn-valid test vector (synthetic, not a real card).
const LUHN_VALID_CARD = '4532 0151 1283 0366';
const LUHN_INVALID_CARD = '4532 0151 1283 0367';

describe('Privacy Shield — PiiScanner', () => {
  it('validates payment cards via Luhn checksum and rejects invalid/repeated digits', () => {
    expect(luhnCheck(LUHN_VALID_CARD)).toBe(true);
    expect(luhnCheck(LUHN_INVALID_CARD)).toBe(false);
    expect(luhnCheck('4111111111111111')).toBe(true);
    expect(luhnCheck('0000000000000000')).toBe(false);
    expect(luhnCheck('123456')).toBe(false);
    expect(luhnCheck('12345678901234567890')).toBe(false);
  });

  it('validates IPv4 octets strictly (0–255, no leading zeros)', () => {
    expect(isValidIpv4('192.168.1.42')).toBe(true);
    expect(isValidIpv4('0.0.0.0')).toBe(true);
    expect(isValidIpv4('255.255.255.255')).toBe(true);
    expect(isValidIpv4('256.0.0.1')).toBe(false);
    expect(isValidIpv4('192.168.01.1')).toBe(false);
    expect(isValidIpv4('1.2.3')).toBe(false);
  });

  it('validates full and compressed IPv6 addresses and rejects time strings', () => {
    expect(isValidIpv6('2001:0db8:85a3:0000:0000:8a2e:0370:7334')).toBe(true);
    expect(isValidIpv6('2001:db8::1')).toBe(true);
    expect(isValidIpv6('::1')).toBe(true);
    expect(isValidIpv6('::ffff:192.0.2.128')).toBe(true);
    expect(isValidIpv6('12:34:56')).toBe(false);
    expect(isValidIpv6('::')).toBe(false);
    expect(isValidIpv6('2001:::1')).toBe(false);
    expect(isValidIpv6('2001::db8::1')).toBe(false);
  });

  it('detects email, phone, Luhn card, IPv4, IPv6, form fields, and never exposes raw values in maskedPreview', () => {
    const email = 'alice.smith@example.org';
    const phone = '+1 (415) 555-0199';
    const ipv4 = '10.24.8.15';
    const ipv6 = '2001:db8::42';

    const result = scanForPrivacyCandidates({
      textNodes: [
        { text: `Contact ${email}`, rect: { x: 10, y: 10, width: 180, height: 20 } },
        { text: `Phone: ${phone}`, rect: { x: 10, y: 40, width: 180, height: 20 } },
        { text: `Card: ${LUHN_VALID_CARD}`, rect: { x: 10, y: 70, width: 180, height: 20 } },
        { text: `Bad card: ${LUHN_INVALID_CARD}`, rect: { x: 10, y: 100, width: 180, height: 20 } },
        { text: `IPs ${ipv4} and ${ipv6}`, rect: { x: 10, y: 130, width: 220, height: 20 } },
        {
          text: 'Released 2026-12-24 v1.2.34 price 19.99',
          rect: { x: 10, y: 160, width: 220, height: 20 },
        },
      ],
      formFields: [
        {
          tagName: 'input',
          type: 'password',
          name: 'user_pw',
          rect: { x: 10, y: 200, width: 200, height: 32 },
        },
        {
          tagName: 'input',
          type: 'text',
          autocomplete: 'cc-csc',
          rect: { x: 10, y: 240, width: 100, height: 32 },
        },
        {
          tagName: 'input',
          type: 'text',
          name: 'ssn_number',
          rect: { x: 10, y: 280, width: 140, height: 32 },
        },
      ],
    });

    const categories = result.candidates.map((c) => c.category);
    expect(categories).toContain('email');
    expect(categories).toContain('phone');
    expect(categories).toContain('card');
    expect(categories).toContain('ipv4');
    expect(categories).toContain('ipv6');
    expect(categories.filter((c) => c === 'card')).toHaveLength(1);
    expect(categories.filter((c) => c === 'form-field')).toHaveLength(3);

    // Ensure no unmasked sensitive literals survive in maskedPreview.
    const joinedPreviews = result.candidates.map((c) => c.maskedPreview).join(' | ');
    expect(joinedPreviews).not.toContain('alice.smith');
    expect(joinedPreviews).not.toContain('4532');
    expect(joinedPreviews).not.toContain('415');
    expect(joinedPreviews).not.toContain('10.24.8.15');
    expect(joinedPreviews).not.toContain('2001:db8::42');
    expect(result.patternErrors).toHaveLength(0);
    expect(result.scannedNodes).toBe(6);
    expect(result.scannedFormFields).toBe(3);
  });

  it('guards custom regex patterns against empty, oversized, ReDoS nested quantifiers, backreferences, and syntax errors', () => {
    expect(validateCustomPattern('').valid).toBe(false);
    expect(validateCustomPattern('a'.repeat(201)).valid).toBe(false);
    expect(validateCustomPattern('(a+)+$').valid).toBe(false);
    expect(validateCustomPattern('([a-z])\\1').valid).toBe(false);
    expect(validateCustomPattern('[unclosed').valid).toBe(false);

    const ok = validateCustomPattern('ACME-\\d{4}', 'i');
    expect(ok.valid).toBe(true);

    const scan = scanForPrivacyCandidates({
      textNodes: [
        { text: 'Ticket ACME-9042 assigned', rect: { x: 0, y: 0, width: 120, height: 18 } },
      ],
      formFields: [],
      customPatterns: [
        { id: 'r1', label: 'Ticket ID', pattern: 'ACME-\\d{4}', enabled: true },
        { id: 'r2', label: 'Unsafe', pattern: '(a+)+', enabled: true },
      ],
    });
    expect(scan.candidates.some((c) => c.category === 'custom')).toBe(true);
    expect(scan.patternErrors).toHaveLength(1);
    expect(scan.patternErrors[0]?.id).toBe('r2');
  });

  it('masks values cleanly across every category', () => {
    expect(maskSensitiveValue('alice@domain.com', 'email')).toBe('a***@d***.com');
    expect(maskSensitiveValue(LUHN_VALID_CARD, 'card')).toBe('•••• •••• •••• 0366');
    expect(maskSensitiveValue('192.168.10.20', 'ipv4')).toBe('192.•••.•••.20');
    expect(maskSensitiveValue('secret-token', 'custom')).toContain('••••');
  });

  it('honors disabled categories cleanly', () => {
    const result = scanForPrivacyCandidates({
      textNodes: [
        { text: 'alice@example.com 10.0.0.1', rect: { x: 0, y: 0, width: 100, height: 16 } },
      ],
      formFields: [],
      enabledCategories: { email: false, ipv4: true },
    });
    expect(result.candidates.every((c) => c.category === 'ipv4')).toBe(true);
  });
});
