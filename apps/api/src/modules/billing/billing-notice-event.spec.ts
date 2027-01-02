import { getActivityEventDefinition } from '@iconicedu/api/lib/activity-feed/definitions/activity-definitions';
import {
  BILLING_NOTICE_VERBS,
  formatBillingAmount,
} from '@iconicedu/api/lib/activity-feed/definitions/billing-notice-definitions';
import { publishActivityEvent } from '@iconicedu/api/lib/activity-feed/activity-publisher';
import { buildPersonalizedSessionCopy } from '@iconicedu/api/lib/notifications/push-copy';
import {
  parseBillingNoticeEvent,
  publishBillingNoticeActivity,
  type BillingNoticeEventV1,
} from './billing-notice-event';

jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: jest.fn().mockResolvedValue(null),
}));

const notice: BillingNoticeEventV1 = {
  version: 1,
  verb: 'billing.statement.ready',
  familyId: 'family-1',
  familyName: 'The Lees',
  recipientProfileIds: ['guardian-a', 'guardian-b'],
  amountMinor: 12500,
  currency: 'USD',
  documentId: 'doc-1',
  documentNumber: '42',
  dueDate: '2027-01-10',
};

const render = (verb: string, payload: Record<string, unknown>) =>
  getActivityEventDefinition(verb)!.render({ payload } as never);

describe('billing notices', () => {
  it('registers every verb in the Payments tab under the billing preference', () => {
    for (const verb of BILLING_NOTICE_VERBS) {
      const definition = getActivityEventDefinition(verb)!;
      expect(definition.tabKey).toBe('payment');
      expect(definition.notification?.prefKey).toBe('billing');
    }
    const mandatory = BILLING_NOTICE_VERBS.filter(
      (verb) => getActivityEventDefinition(verb)!.notification?.mandatoryChannels?.length,
    ).sort();
    expect(mandatory).toEqual([
      'billing.booking.past_due_approved',
      'billing.booking.past_due_declined',
      'billing.booking.payment_request',
      'billing.classroom.changed',
      'billing.classroom.price_changed',
      'billing.payment.due_today',
      'billing.payment.failed',
      'billing.payment.past_due',
      'billing.payment.received',
      'billing.payment_option.changed',
      'billing.refund.sent',
      'billing.statement.ready',
      'billing.top_up.issued',
    ]);
  });

  it('gives the old price, the new price and the date of a class price change', () => {
    const item = render('billing.classroom.price_changed', {
      familyId: 'family-1',
      classroomTitle: 'Algebra',
      amountMinor: 5500,
      previousAmountMinor: 4500,
      currency: 'USD',
      effectiveFrom: '2027-01-12',
    });
    expect(item.headline.primary).toBe('The lesson price for Algebra is changing');
    expect(item.summary).toContain(
      'From 2027-01-12, each lesson goes from $45.00 to $55.00.',
    );
  });

  it('says who booked an extra lesson, and what the family still has to add', () => {
    const lesson = {
      classroomTitle: 'Algebra',
      lessonAt: 'Tue 5 Jan, 10:00',
      currency: 'USD',
    };
    expect(
      render('billing.extra_lesson.booked', { ...lesson, bookedBy: 'staff' }).summary,
    ).toContain('The academy booked one more lesson on Tue 5 Jan, 10:00.');
    expect(render('billing.extra_lesson.booked', lesson).summary).toContain(
      'The family booked one more lesson',
    );
    const added = render('billing.extra_lesson.added', {
      ...lesson,
      familyId: 'family-1',
    });
    expect(added.headline.primary).toBe('Extra lesson added for Algebra');
    expect(added.summary).toContain('It is paid like your weekly lessons.');
    expect(
      render('billing.extra_lesson.added', {
        ...lesson,
        familyId: 'family-1',
        amountMinor: 4500,
      }).summary,
    ).toContain('we’ll ask you to add $45.00 before the lesson');
  });

  it('sends a tutor pay request to staff and the decision back to the tutor (ADR-026)', () => {
    const asked = render('billing.tutor_pay_request.submitted', {
      orgSlug: 'acme',
      tutorName: 'Nimal',
      amountMinor: 200000,
      currency: 'LKR',
      tutorRate: 'submitted',
    });
    expect(asked.headline.primary).toMatch(
      /^Nimal asked to be paid LKR\s?2,000\.00 an hour$/,
    );
    expect(asked.actionButton?.href).toBe('/acme/admin/billing/tutor-rates');
    const approved = render('billing.tutor_pay_request.approved', {
      orgSlug: 'acme',
      amountMinor: 180000,
      currency: 'LKR',
      effectiveFrom: '2038-01-01',
      tutorRate: 'approved',
    });
    expect(approved.summary).toContain('from 2038-01-01');
    expect(approved.actionButton?.href).toBe('/acme/teaching/rates');
    expect(
      render('billing.tutor_pay_request.declined', {
        amountMinor: 200000,
        currency: 'LKR',
        declineReason: 'Above the range',
        tutorRate: 'declined',
      }).summary,
    ).toContain('Reason: Above the range');
  });

  it('tells a tutor a payment was recorded, or corrected (TASK-031)', () => {
    const payout = {
      orgSlug: 'acme',
      amountMinor: 8000,
      currency: 'USD',
      effectiveFrom: '2038-02-01',
      earningsMonth: '2038-01',
    };
    const recorded = render('billing.tutor_payout.recorded', payout);
    expect(recorded.headline.primary).toBe('Your payment of $80.00 was recorded');
    expect(recorded.summary).toContain('Paid on 2038-02-01.');
    expect(recorded.actionButton?.href).toBe('/acme/earnings?month=2038-01');
    expect(recorded.metadata).toMatchObject({ billingQuery: '?earningsMonth=2038-01' });
    expect(
      render('billing.tutor_payout.recorded', { ...payout, changeKind: 'corrected' })
        .headline.primary,
    ).toBe('Your payment was corrected to $80.00');
  });

  it.each([
    [
      1,
      1,
      '1 bill is ready to review',
      'It won’t go to families until someone approves it.',
    ],
    [
      3,
      3,
      '3 bills are ready to review',
      'They won’t go to families until someone approves them.',
    ],
    [
      3,
      1,
      '3 bills are ready to review',
      '1 won’t go to families until someone approves it.',
    ],
    [2, 0, '2 bills are ready to review', 'sent automatically'],
  ])(
    'tells staff %i bills wait, %i of them held',
    (total, flagged, headline, summary) => {
      const item = render('billing.bills_to_review', {
        orgSlug: 'acme',
        billsToReview: total,
        billsFlagged: flagged,
      });
      expect(item.headline.primary).toBe(headline);
      expect(item.summary).toContain(summary);
      expect(item.actionButton?.href).toBe('/acme/admin/billing/review');
      expect(item.metadata).toMatchObject({ billingQuery: '?billsToReview=1' });
    },
  );

  it('tells staff a parent wants to pay in a currency that isn’t offered (ADR-043 §3)', () => {
    const item = render('billing.family_currency.unavailable', {
      orgSlug: 'acme',
      fromName: 'Dilani',
      currency: 'LKR',
      familyCurrency: 'unavailable',
    });
    expect(item.headline.primary).toBe('Dilani would like to pay in LKR');
    expect(item.summary).toContain('only request classes until families can pay in LKR');
    expect(item.actionButton?.href).toBe('/acme/admin/settings/payments/currencies');
  });

  it('tells an approved family to choose another time after their hold ended', () => {
    const item = render('billing.booking.past_due_approved', {
      ...notice,
      orgSlug: 'acme',
      holdId: 'hold-1',
    });
    expect(item.headline.primary).toBe('Pay-after booking approved');
    expect(item.summary).toContain('Choose another time within 7 days');
  });

  it('tells a declined family the time was released and links to billing', () => {
    const item = render('billing.booking.past_due_declined', {
      ...notice,
      orgSlug: 'acme',
    });
    expect(item.headline.primary).toBe('We could not confirm your pay-after booking');
    expect(item.summary).toContain('the time was released');
  });

  it('renders the amount, bill number and due date, linking to the family’s billing', () => {
    const item = render('billing.statement.ready', {
      ...notice,
      orgSlug: 'acme',
    });
    expect(item.headline.primary).toBe('Your bill 42 is ready');
    expect(item.summary).toBe(
      '$125.00 is due by 2027-01-10. One payment covers every learner and classroom.',
    );
    expect(item.actionButton?.href).toBe('/acme/billing?family=family-1&items=doc-1');
    expect(render('billing.statement.ready', { ...notice, amountMinor: 0 }).summary).toBe(
      'Every classroom is covered. There is nothing to pay.',
    );
  });

  it('renders the combined family statement with Pay all due and its items preselected', () => {
    const item = render('billing.statement.ready', {
      ...notice,
      documentId: null,
      documentIds: ['doc-1', 'doc-2'],
      statementMonth: 'December 2026',
      orgSlug: 'acme',
    });
    expect(item.headline.primary).toBe('Your December 2026 family statement is ready');
    expect(item.actionButton).toMatchObject({
      label: 'Pay all due',
      href: '/acme/billing?family=family-1&items=doc-1%2Cdoc-2',
    });
    expect(item.metadata.billingQuery).toBe('?family=family-1&items=doc-1%2Cdoc-2');
    expect(
      render('billing.payment.past_due', { ...notice, documentIds: ['a', 'b'] }).summary,
    ).toContain('Pay all due');
  });

  it('renders the coming-up notice and the card expiry reminder', () => {
    expect(
      render('billing.coming_up', {
        ...notice,
        amountMinor: 8000,
        dueDate: '2027-01-01',
        estimateMinor: 16000,
      }),
    ).toMatchObject({
      headline: { primary: 'Coming up: $80.00 top-up for next month’s lessons' },
      summary:
        'Next month’s top-up is due by 2027-01-01. Pay-after lessons this month come to about $160.00 so far; that bill follows after the month ends.',
    });
    expect(
      render('billing.coming_up', { ...notice, amountMinor: 0, estimateMinor: null })
        .headline.primary,
    ).toBe('Coming up: your credit covers next month');
    expect(
      render('billing.card.expiring', {
        ...notice,
        cardLast4: '4242',
        cardExpiry: '01/2027',
      }),
    ).toMatchObject({
      headline: { primary: 'Your card ending 4242 expires soon' },
      actionButton: { label: 'Update card' },
    });
  });

  it('gives push and email the same copy as the inbox', () => {
    expect(
      buildPersonalizedSessionCopy('billing.payment.failed', notice, 'guardian-a'),
    ).toEqual({
      title: 'Payment of $125.00 didn’t go through',
      summary: 'Update your payment method or pay another way.',
    });
  });

  it('formats zero-decimal currencies in their own precision', () => {
    expect(formatBillingAmount(1500, 'jpy')).toBe('¥1,500');
    expect(formatBillingAmount(null, 'USD')).toBe(null);
  });

  it('refuses an unknown verb or a malformed payload', () => {
    expect(() => parseBillingNoticeEvent({ ...notice, verb: 'billing.nope' })).toThrow();
    expect(() =>
      parseBillingNoticeEvent({ ...notice, recipientProfileIds: 'x' }),
    ).toThrow();
    expect(parseBillingNoticeEvent(notice)).toBe(notice);
  });

  it('publishes one activity per guardian, deduped on the outbox key', async () => {
    await publishBillingNoticeActivity(
      {} as never,
      'org-1',
      'billing_notice:doc-1:issued',
      notice,
    );
    const calls = jest.mocked(publishActivityEvent).mock.calls.map(([input]) => input);
    expect(calls.map((input) => [input.scope, input.dedupeKey])).toEqual([
      [{ kind: 'user', userId: 'guardian-a' }, 'billing_notice:doc-1:issued:guardian-a'],
      [{ kind: 'user', userId: 'guardian-b' }, 'billing_notice:doc-1:issued:guardian-b'],
    ]);
    expect(calls[0]).toMatchObject({
      eventType: 'billing.statement.ready',
      audienceRules: [{ kind: 'users_only', userIds: ['guardian-a'] }],
      throwOnError: true,
    });
  });
});
