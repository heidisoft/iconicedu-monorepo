import { getActivityEventDefinition } from '@iconicedu/api/lib/activity-feed/definitions/activity-definitions';
import { parseBillingNoticeEvent } from './billing-notice-event';
import {
  notifyCancellationTermsDecided,
  notifyCancellationTermsSubmitted,
} from './tutor-cancellation-terms-notices';

const terms = {
  id: 'terms-1',
  tutorProfileId: 'tutor-1',
  lateCancelAllowancePerMonth: 2,
  lateMovesCount: true,
};
/** The event JSON given to `enqueue_event_outbox`. */
const queued = (query: jest.Mock) => {
  const call = query.mock.calls.find(([sql]) => sql.join('').includes('enqueue_event'));
  return call ? parseBillingNoticeEvent(JSON.parse(call[4])) : null;
};

describe('tutor cancellation terms notices', () => {
  it('tells the staff who can approve them', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        {
          accountId: 'account-owner',
          profileId: 'profile-owner',
          roles: ['owner'],
          customPermissions: null,
          billingGranted: false,
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ name: 'Sam Tutor' }])
      .mockResolvedValue([]);
    await notifyCancellationTermsSubmitted(
      { $queryRaw: query } as never,
      'org',
      terms,
      'account-tutor',
    );
    expect(queued(query)).toMatchObject({
      verb: 'billing.cancellation_terms.submitted',
      recipientProfileIds: ['profile-owner'],
      tutorName: 'Sam Tutor',
      lateCancelAllowancePerMonth: 2,
      lateMovesCount: true,
    });
  });

  it('writes nothing when no staff member can approve', async () => {
    const query = jest.fn().mockResolvedValue([]);
    await notifyCancellationTermsSubmitted(
      { $queryRaw: query } as never,
      'org',
      terms,
      'account-tutor',
    );
    expect(queued(query)).toBeNull();
  });

  it.each([
    ['approved', null],
    ['declined', 'Too many'],
  ] as const)('tells the tutor alone the terms were %s', async (decision, reason) => {
    const query = jest.fn().mockResolvedValue([]);
    await notifyCancellationTermsDecided(
      { $queryRaw: query } as never,
      'org',
      terms,
      decision,
      'Too many',
    );
    expect(queued(query)).toMatchObject({
      verb: `billing.cancellation_terms.${decision}`,
      recipientProfileIds: ['tutor-1'],
      declineReason: reason,
    });
  });

  it.each([
    [
      'submitted',
      '/acme/admin/billing/tutor-rates',
      'Sam Tutor asked for new cancellation terms',
      '2 late cancellations forgiven each month. Late moves count toward it.',
    ],
    [
      'approved',
      '/acme/teaching?tab=cancellations',
      'Your cancellation terms were approved',
      'Classes already booked keep their terms.',
    ],
    [
      'declined',
      '/acme/teaching?tab=cancellations',
      'Your cancellation terms weren’t approved',
      'Reason: Too many',
    ],
  ])(
    'opens the right screen for %s terms',
    (cancellationTerms, href, headline, summary) => {
      const item = getActivityEventDefinition(
        `billing.cancellation_terms.${cancellationTerms}`,
      )!.render({
        payload: {
          ...terms,
          tutorName: 'Sam Tutor',
          declineReason: 'Too many',
          orgSlug: 'acme',
          cancellationTerms,
        },
      } as never);
      expect(item.headline.primary).toBe(headline);
      expect(item.summary).toContain(summary);
      expect(item.actionButton?.href).toBe(href);
      expect(item.metadata).toMatchObject({
        billingQuery: `?cancellationTerms=${cancellationTerms}`,
      });
    },
  );
});
