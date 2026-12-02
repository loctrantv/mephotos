import { useEffect, useState } from 'react';

const memoryCache = new Map<string, unknown>();

export function getCached<T>(key: string): T | undefined {
  return memoryCache.get(key) as T | undefined;
}

export function setCached<T>(key: string, value: T): void {
  memoryCache.set(key, value);
}

export function clearAppCache(): void {
  memoryCache.clear();
}

/**
 * Only return `true` if `loading` persists beyond `delayMs`.
 * Prevents jarring skeleton flashes on fast (<200ms) local/LAN responses.
 */
export function useDelayedLoading(loading: boolean, delayMs = 200): boolean {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!loading) {
      setVisible(false);
      return;
    }
    const timer = setTimeout(() => setVisible(true), delayMs);
    return () => clearTimeout(timer);
  }, [loading, delayMs]);

  return visible;
}
