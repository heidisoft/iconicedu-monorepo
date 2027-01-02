import { currentAndScheduled } from './billing-adjustments.service';

describe('currentAndScheduled (TASK-027 settings screen)', () => {
  it('keeps the row in effect today and later scheduled rows for each key', () => {
    const rows = [
      { key: 'a', effectiveFrom: '2026-10-01' },
      { key: 'a', effectiveFrom: '2026-12-01' },
      { key: 'a', effectiveFrom: '2027-01-01' },
      { key: 'b', effectiveFrom: '2027-02-01' },
    ];
    expect(currentAndScheduled(rows, (row) => row.key, '2026-12-07')).toEqual([
      { key: 'a', effectiveFrom: '2027-01-01', current: false },
      { key: 'a', effectiveFrom: '2026-12-01', current: true },
      { key: 'b', effectiveFrom: '2027-02-01', current: false },
    ]);
  });
});
