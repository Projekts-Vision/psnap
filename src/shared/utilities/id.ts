interface CryptoLike {
  randomUUID?: () => string;
  getRandomValues?: (array: Uint8Array) => Uint8Array;
}

function getCrypto(): CryptoLike | undefined {
  const candidate = (globalThis as { crypto?: CryptoLike }).crypto;
  return candidate && typeof candidate === 'object' ? candidate : undefined;
}

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  const cryptoApi = getCrypto();
  if (cryptoApi?.getRandomValues) {
    return cryptoApi.getRandomValues(bytes);
  }
  for (let i = 0; i < length; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytes;
}

function bytesToUuidV4(bytes: Uint8Array): string {
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function createId(prefix?: string): string {
  const cryptoApi = getCrypto();
  const rawId = cryptoApi?.randomUUID ? cryptoApi.randomUUID() : bytesToUuidV4(randomBytes(16));
  if (!prefix) {
    return rawId;
  }
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  return cleanPrefix.length > 0 ? `${cleanPrefix}_${rawId}` : rawId;
}
