import { thumbHashToDataURL } from 'thumbhash';

const cache = new Map<string, string>();

/**
 * Decode a base64-encoded ~25-byte ThumbHash string into an instant PNG Data URL.
 */
export function decodeThumbHash(base64Hash?: string | null): string | null {
  if (!base64Hash) return null;
  const cached = cache.get(base64Hash);
  if (cached) return cached;

  try {
    const binary = atob(base64Hash);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const dataUrl = thumbHashToDataURL(bytes);
    cache.set(base64Hash, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}
