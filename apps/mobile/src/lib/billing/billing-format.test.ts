import {
  addWeeks,
  formatMinor,
  operationKey,
  webReturnPath,
  searchStartOf,
  sevenDaysLabel,
  weeklyLabel,
} from './billing-format';

describe('billing format', () => {
  it('formats minor units in the currency', () => {
    expect(formatMinor(4500, 'USD')).toBe('$45.00');
  });

  it('starts a search today and moves 7 days at a time', () => {
    // A Sunday: the search covers Sunday to Saturday, not just the rest of the week.
    expect(searchStartOf(new Date(2026, 11, 13, 20))).toBe('2026-12-13');
    expect(sevenDaysLabel('2026-12-13')).toBe('Dec 13 – Dec 19');
    expect(addWeeks('2026-12-07', 1)).toBe('2026-12-14');
    expect(addWeeks('2026-12-07', -1)).toBe('2026-11-30');
  });

  it('labels a weekly time', () => {
    expect(weeklyLabel('MO', '17:05')).toBe('Mondays at 5:05 PM');
    expect(weeklyLabel('SU', '00:30')).toBe('Sundays at 12:30 AM');
  });

  it('builds web return paths and operation keys', () => {
    expect(webReturnPath('iconic-academy', 'billing')).toBe('/iconic-academy/billing');
    expect(operationKey('hold')).toMatch(/^hold:.{8,}/);
  });
});
