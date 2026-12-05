type AsyncKeyValueStore = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

/**
 * Write-through in-memory cache in front of the persistent session store.
 *
 * supabase-js reads its storage on every `auth.getSession()` call, and the API
 * client calls `getSession()` for every request's auth header. With SecureStore
 * behind it, each read decrypts through the Android Keystore / iOS Keychain,
 * and a cold start's burst of parallel queries queues those reads behind the
 * auth lock. After the first read the value lives in memory; writes and
 * removals update memory first and then persist, so the two never disagree
 * within a process.
 */
export function createCachedSessionStorage(
  store: AsyncKeyValueStore,
): AsyncKeyValueStore {
  const cache = new Map<string, string | null>();
  const pendingReads = new Map<string, Promise<string | null>>();

  return {
    getItem(key) {
      if (cache.has(key)) return Promise.resolve(cache.get(key) ?? null);

      const pending = pendingReads.get(key);
      if (pending) return pending;

      const read = store
        .getItem(key)
        .then((value) => {
          // A write or removal that landed while the read was in flight wins.
          if (!cache.has(key)) cache.set(key, value);
          return cache.get(key) ?? null;
        })
        .finally(() => {
          pendingReads.delete(key);
        });
      pendingReads.set(key, read);
      return read;
    },
    setItem(key, value) {
      cache.set(key, value);
      return store.setItem(key, value);
    },
    removeItem(key) {
      cache.set(key, null);
      return store.removeItem(key);
    },
  };
}
