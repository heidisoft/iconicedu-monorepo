import { describe, expect, it } from 'vitest';

import { nextAutopayCharge, type FamilyOpenItemVM } from './family-billing';

const item = (
  id: string,
  dueDate: string,
  outstandingMinor: number,
): FamilyOpenItemVM => ({
  kind: 'document',
  id,
  dueDate,
  outstandingMinor,
  description: id,
});

describe('nextAutopayCharge', () => {
  it('is null when nothing is owed', () => {
    expect(nextAutopayCharge([], '2026-12-16')).toBeNull();
  });

  it('adds up everything due on the next due date', () => {
    const items = [
      item('late', '2027-02-01', 9_000),
      item('a', '2027-01-01', 4_000),
      item('b', '2027-01-01', 1_000),
    ];
    expect(nextAutopayCharge(items, '2026-12-16')).toEqual({
      amountMinor: 5_000,
      dueDate: '2027-01-01',
      dueNow: false,
    });
  });

  it('charges everything due by today together', () => {
    const items = [
      item('a', '2026-12-01', 4_000),
      item('b', '2026-12-16', 1_000),
      item('c', '2027-01-01', 7_000),
    ];
    expect(nextAutopayCharge(items, '2026-12-16')).toEqual({
      amountMinor: 5_000,
      dueDate: '2026-12-01',
      dueNow: true,
    });
  });
});
