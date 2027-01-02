import { inBatches } from './sweep-batches';

const rows = Array.from({ length: 7 }, (_, index) => ({ id: `r${index}` }));
const page = (size: number) =>
  jest.fn(async (after: string | undefined) => {
    const start = after ? rows.findIndex((row) => row.id === after) + 1 : 0;
    return rows.slice(start, start + size);
  });

async function all<Row>(source: AsyncIterable<Row>) {
  const out: Row[] = [];
  for await (const row of source) out.push(row);
  return out;
}

describe('inBatches', () => {
  it('reaches every row past the first batch, resuming after the last key', async () => {
    const read = page(3);
    expect(await all(inBatches(read, (row) => row.id, 3))).toEqual(rows);
    expect(read.mock.calls.map(([after]) => after)).toEqual([undefined, 'r2', 'r5']);
  });

  it('reads once more when the rows fill the last batch exactly', async () => {
    const read = page(7);
    expect(await all(inBatches(read, (row) => row.id, 7))).toHaveLength(7);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('stops after one short batch', async () => {
    const read = page(10);
    expect(await all(inBatches(read, (row) => row.id, 10))).toHaveLength(7);
    expect(read).toHaveBeenCalledTimes(1);
  });
});
