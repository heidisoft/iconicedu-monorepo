import {
  planCardExpiryReminder,
  planFamilyReminders,
  planPaymentReminder,
} from './billing-reminders';

const base = {
  localTime: '10:00',
  dueDate: '2026-12-15',
  gracePeriodDays: 7,
  autopay: false,
};

describe('planPaymentReminder', () => {
  it.each([
    ['2026-12-11', null],
    ['2026-12-12', 'due_soon'],
    ['2026-12-13', null],
    ['2026-12-15', 'due_today'],
    ['2026-12-16', 'past_due'],
    ['2026-12-17', null],
    ['2026-12-22', 'past_due_final'],
    ['2026-12-23', null],
  ])('on %s sends %s', (today, key) => {
    expect(planPaymentReminder({ ...base, today })?.key ?? null).toBe(key);
  });

  it('waits for 09:00 in the billing timezone', () => {
    expect(
      planPaymentReminder({ ...base, today: '2026-12-15', localTime: '08:59' }),
    ).toBe(null);
    expect(
      planPaymentReminder({ ...base, today: '2026-12-15', localTime: '09:00' })?.key,
    ).toBe('due_today');
  });

  it('with autopay, warns the day before the charge instead of due soon or due today', () => {
    const autopay = { ...base, autopay: true };
    expect(planPaymentReminder({ ...autopay, today: '2026-12-12' })).toBe(null);
    expect(planPaymentReminder({ ...autopay, today: '2026-12-14' })?.verb).toBe(
      'billing.autopay.upcoming',
    );
    expect(planPaymentReminder({ ...autopay, today: '2026-12-15' })).toBe(null);
    // A charge that did not clear still leaves the bill past due.
    expect(planPaymentReminder({ ...autopay, today: '2026-12-16' })?.key).toBe(
      'past_due',
    );
  });

  it('sends only one past-due notice when the grace period is a single day', () => {
    const short = { ...base, gracePeriodDays: 1 };
    expect(planPaymentReminder({ ...short, today: '2026-12-16' })?.key).toBe('past_due');
    expect(planPaymentReminder({ ...short, today: '2026-12-17' })).toBe(null);
  });
});

describe('planFamilyReminders (TASK-017)', () => {
  const family = { localTime: '10:00', gracePeriodDays: 7, autopay: false };
  const documents = [
    { id: 'bill-dec', dueDate: '2027-01-10', outstandingMinor: 16000 },
    { id: 'topup-jan', dueDate: '2027-01-01', outstandingMinor: 8000 },
    { id: 'catch-up', dueDate: '2027-01-10', outstandingMinor: 4000 },
  ];

  it('sends one reminder per event for the family, covering everything due by then', () => {
    const [reminder, ...rest] = planFamilyReminders({
      ...family,
      today: '2027-01-10',
      documents,
    });
    expect(rest).toEqual([]);
    expect(reminder).toEqual({
      verb: 'billing.payment.due_today',
      key: 'due_today:2027-01-10',
      // The top-up due on the 1st is still open: Pay all due includes it.
      documentIds: ['topup-jan', 'bill-dec', 'catch-up'],
      amountMinor: 28000,
      dueDate: '2027-01-10',
    });
  });

  it('keeps different events apart on the same day, past due first', () => {
    const reminders = planFamilyReminders({
      ...family,
      today: '2027-01-02',
      documents: [
        ...documents,
        { id: 'later', dueDate: '2027-01-05', outstandingMinor: 1000 },
      ],
    });
    expect(reminders.map((row) => [row.verb, row.documentIds])).toEqual([
      ['billing.payment.past_due', ['topup-jan']],
      ['billing.payment.due_soon', ['topup-jan', 'later']],
    ]);
  });

  it('stops once items are paid, and the key is stable within a day', () => {
    const paid = documents.map((row) => ({ ...row, outstandingMinor: 0 }));
    expect(
      planFamilyReminders({ ...family, today: '2027-01-10', documents: paid }),
    ).toEqual([]);
    const morning = planFamilyReminders({ ...family, today: '2027-01-10', documents });
    const evening = planFamilyReminders({
      ...family,
      localTime: '19:00',
      today: '2027-01-10',
      documents,
    });
    expect(evening.map((row) => row.key)).toEqual(morning.map((row) => row.key));
  });
});

describe('planCardExpiryReminder (REQ-015)', () => {
  const at = (today: string) =>
    planCardExpiryReminder({ today, localTime: '10:00', expMonth: 1, expYear: 2027 });

  it('reminds the month before and in the expiry month, with distinct keys', () => {
    expect(at('2026-11-30')).toBe(null);
    expect(at('2026-12-07')).toEqual({ key: '2027-01:next_month', expiry: '01/2027' });
    expect(at('2027-01-03')).toEqual({ key: '2027-01:this_month', expiry: '01/2027' });
    expect(at('2027-02-01')).toBe(null);
  });

  it('waits for 09:00 and ignores a card without an expiry', () => {
    expect(
      planCardExpiryReminder({
        today: '2026-12-07',
        localTime: '08:00',
        expMonth: 1,
        expYear: 2027,
      }),
    ).toBe(null);
    expect(
      planCardExpiryReminder({
        today: '2026-12-07',
        localTime: '10:00',
        expMonth: null,
        expYear: null,
      }),
    ).toBe(null);
  });
});
