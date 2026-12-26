/** Rows a billing sweep reads at a time; it keeps reading until a batch comes back short. */
export const SWEEP_BATCH = 200;

/**
 * Yields every row of a keyset-paged query, one batch in memory at a time.
 * `read` gets the key of the last row seen (undefined first) and returns the
 * next batch in key order; a batch shorter than `size` is the last.
 */
export async function* inBatches<Row>(
  read: (after: string | undefined) => Promise<Row[]>,
  keyOf: (row: Row) => string,
  size = SWEEP_BATCH,
) {
  let after: string | undefined;
  for (;;) {
    const batch = await read(after);
    yield* batch;
    if (batch.length < size) return;
    after = keyOf(batch[batch.length - 1]!);
  }
}
