interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const store = new Map<string, CacheEntry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();

export async function cachedFetch<T>(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>,
  forceRefresh = false,
): Promise<{ data: T; fromCache: boolean }> {
  const now = Date.now();
  const existing = store.get(key) as CacheEntry<T> | undefined;

  if (!forceRefresh && existing && existing.expiresAt > now) {
    return { data: existing.value, fromCache: true };
  }

  const pending = inflight.get(key) as Promise<T> | undefined;
  if (pending) {
    const data = await pending;
    return { data, fromCache: false };
  }

  const promise = fetcher()
    .then((result) => {
      store.set(key, { value: result, expiresAt: Date.now() + ttlMs });
      inflight.delete(key);
      return result;
    })
    .catch((err) => {
      inflight.delete(key);
      if (existing) {
        return existing.value;
      }
      throw err;
    });

  inflight.set(key, promise);
  const data = await promise;
  return { data, fromCache: false };
}

export function clearQuoteCaches(): void {
  store.delete('market_data_v1');
  store.delete('tinvest_ng_futures_v1');
}

export function clearAllCaches(): void {
  store.clear();
}
