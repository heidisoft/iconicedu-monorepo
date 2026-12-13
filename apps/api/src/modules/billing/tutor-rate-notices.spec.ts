import { getActivityEventDefinition } from '@iconicedu/api/lib/activity-feed/definitions/activity-definitions';
import { parseBillingNoticeEvent } from './billing-notice-event';
import { notifyTutorRateDecided, notifyTutorRateSubmitted } from './tutor-rate-notices';

const rate = {
  tutorProfileId: 'tutor-1',
  tutorName: 'Sam Tutor',
  rateFor: 'Math',
  amountMinor: 4500,
  currency: 'USD',
  effectiveFrom: '2027-01-01',
  declineReason: null,
};
const member = (id: string, roles: string[], extra = {}) => ({
  accountId: `account-${id}`,
  profileId: `profile-${id}`,
  roles,
  customPermissions: null,
  billingGranted: false,
  ...extra,
});
/** The event JSON given to `enqueue_event_outbox`. */
const queued = (query: jest.Mock) => {
  const call = query.mock.calls.find(([sql]) => sql.join('').includes('enqueue_event'));
  return call ? parseBillingNoticeEvent(JSON.parse(call[4])) : null;
};

describe('tutor rate notices', () => {
  it('tells only the staff who can approve, and never the person who asked', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        member('owner', ['owner']),
        member('asker', ['owner']),
        member('staff', ['staff'], { customPermissions: ['billing.view'] }),
        member('closer', ['staff'], {
          customPermissions: ['billing.view', 'billing.close'],
        }),
        member('granted', ['staff'], { customPermissions: [], billingGranted: true }),
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([rate])
      .mockResolvedValue([]);
    await notifyTutorRateSubmitted(
      { $queryRaw: query } as never,
      'org',
      'r1',
      'account-asker',
    );
    expect(queued(query)).toMatchObject({
      verb: 'billing.tutor_rate.submitted',
      recipientProfileIds: ['profile-closer', 'profile-granted', 'profile-owner'],
      tutorName: 'Sam Tutor',
      rateFor: 'Math',
    });
  });

  it('writes nothing when no staff member can approve', async () => {
    const query = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([rate]);
    await notifyTutorRateSubmitted({ $queryRaw: query } as never, 'org', 'r1', 'x');
    expect(queued(query)).toBeNull();
  });

  it('tells the tutor alone why a rate was declined', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ ...rate, declineReason: 'Too high.' }])
      .mockResolvedValue([]);
    await notifyTutorRateDecided({ $queryRaw: query } as never, 'org', 'r1', 'declined');
    expect(queued(query)).toMatchObject({
      verb: 'billing.tutor_rate.declined',
      recipientProfileIds: ['tutor-1'],
      declineReason: 'Too high.',
    });
  });

  it.each([
    ['submitted', '/acme/admin/billing/tutor-rates', 'Sam Tutor asked for a new rate'],
    ['approved', '/acme/teaching?tab=rates', 'Your rate for Math was approved'],
    ['declined', '/acme/teaching?tab=rates', 'Your rate for Math wasn’t approved'],
  ])('opens the right screen for a %s rate', (tutorRate, href, headline) => {
    const item = getActivityEventDefinition(`billing.tutor_rate.${tutorRate}`)!.render({
      payload: { ...rate, declineReason: 'Too high.', orgSlug: 'acme', tutorRate },
    } as never);
    expect(item.headline.primary).toBe(headline);
    expect(item.summary).toContain('$45.00 per lesson');
    expect(item.actionButton?.href).toBe(href);
    expect(item.metadata).toMatchObject({ billingQuery: `?tutorRate=${tutorRate}` });
  });
});
