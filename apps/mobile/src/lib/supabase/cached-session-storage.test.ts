import { createCachedSessionStorage } from './cached-session-storage';

function createBackingStore(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: jest.fn(async (key: string) => values.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      values.set(key, value);
    }),
    removeItem: jest.fn(async (key: string) => {
      values.delete(key);
    }),
  };
}

describe('createCachedSessionStorage', () => {
  it('reads the persistent store once and serves later reads from memory', async () => {
    const backing = createBackingStore({ session: 'stored' });
    const storage = createCachedSessionStorage(backing);

    await expect(storage.getItem('session')).resolves.toBe('stored');
    await expect(storage.getItem('session')).resolves.toBe('stored');

    expect(backing.getItem).toHaveBeenCalledTimes(1);
  });

  it('shares one persistent read between concurrent callers', async () => {
    const backing = createBackingStore({ session: 'stored' });
    const storage = createCachedSessionStorage(backing);

    const reads = await Promise.all([
      storage.getItem('session'),
      storage.getItem('session'),
      storage.getItem('session'),
    ]);

    expect(reads).toEqual(['stored', 'stored', 'stored']);
    expect(backing.getItem).toHaveBeenCalledTimes(1);
  });

  it('remembers a missing key so signed-out launches do not reread it', async () => {
    const backing = createBackingStore();
    const storage = createCachedSessionStorage(backing);

    await expect(storage.getItem('session')).resolves.toBeNull();
    await expect(storage.getItem('session')).resolves.toBeNull();

    expect(backing.getItem).toHaveBeenCalledTimes(1);
  });

  it('writes through and serves the new value without a persistent read', async () => {
    const backing = createBackingStore();
    const storage = createCachedSessionStorage(backing);

    await storage.setItem('session', 'fresh');

    await expect(storage.getItem('session')).resolves.toBe('fresh');
    expect(backing.setItem).toHaveBeenCalledWith('session', 'fresh');
    expect(backing.getItem).not.toHaveBeenCalled();
  });

  it('forgets a removed value in memory and in the persistent store', async () => {
    const backing = createBackingStore({ session: 'stored' });
    const storage = createCachedSessionStorage(backing);
    await storage.getItem('session');

    await storage.removeItem('session');

    await expect(storage.getItem('session')).resolves.toBeNull();
    expect(backing.removeItem).toHaveBeenCalledWith('session');
  });

  it('lets a write that lands during an in-flight read win', async () => {
    let resolveRead: (value: string | null) => void = () => {};
    const backing = createBackingStore();
    backing.getItem.mockImplementationOnce(
      () =>
        new Promise<string | null>((resolve) => {
          resolveRead = resolve;
        }),
    );
    const storage = createCachedSessionStorage(backing);

    const read = storage.getItem('session');
    await storage.setItem('session', 'fresh');
    resolveRead('stale');

    await expect(read).resolves.toBe('fresh');
    await expect(storage.getItem('session')).resolves.toBe('fresh');
  });
});
