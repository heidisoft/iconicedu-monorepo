import { eraseQueuedFiles } from './erase-queued-files';

type File = { id: number; bucket_id: string; path: string; attempts: number };

function setup(queue: File[], removeError: string | null = null) {
  const remove = jest.fn(async (_paths: string[]) => ({
    error: removeError ? { message: removeError } : null,
  }));
  const client = {
    storage: { from: () => ({ remove }) },
    from: () => ({
      select: () => ({
        lt: (_key: string, max: number) => ({
          order: () => ({
            limit: () => ({
              returns: async () => ({
                data: queue.filter((file) => file.attempts < max),
                error: null,
              }),
            }),
          }),
        }),
      }),
      update: (value: Partial<File>) => ({
        eq: async (_key: string, id: number) =>
          Object.assign(queue.find((file) => file.id === id)!, value),
      }),
      delete: () => ({
        in: async (_key: string, ids: number[]) => {
          queue.splice(0, queue.length, ...queue.filter((f) => !ids.includes(f.id)));
          return { error: null };
        },
      }),
    }),
  };
  return { client: client as never, remove, queue };
}

const file = (id: number, attempts = 0) => ({
  id,
  bucket_id: 'channel-files',
  path: `file-${id}`,
  attempts,
});

it('erases the queued files and forgets them', async () => {
  const { client, remove, queue } = setup([file(1), file(2)]);
  await expect(eraseQueuedFiles(client)).resolves.toBe(2);
  expect(remove).toHaveBeenCalledWith(['file-1', 'file-2']);
  expect(queue).toEqual([]);
});

it('keeps files it could not erase, stops after ten tries, and never throws', async () => {
  const failing = setup([file(1), file(2, 10)], 'storage is down');
  await expect(eraseQueuedFiles(failing.client)).resolves.toBe(0);
  expect(failing.queue.map((item) => item.attempts)).toEqual([1, 10]);
  await expect(eraseQueuedFiles({} as never)).resolves.toBe(0);
});
