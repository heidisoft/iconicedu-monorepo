import { ConflictException } from '@nestjs/common';
import type { AnalyticsService } from '@iconicedu/api/analytics/analytics.service';
import { BOOKING_FUNNEL_EVENTS, BookingFunnel, rejectionCodeOf } from './booking-funnel';

describe('BookingFunnel', () => {
  it('attributes family actions to the user and worker outcomes to the organization', () => {
    const analytics = { captureForUser: jest.fn() };
    const funnel = new BookingFunnel(analytics as unknown as AnalyticsService);
    funnel.forUser('user-a', BOOKING_FUNNEL_EVENTS.holdCreated, { orgId: 'org-a' });
    funnel.forOrg('org-a', BOOKING_FUNNEL_EVENTS.classroomProvisioned, { attempts: 1 });
    expect(analytics.captureForUser).toHaveBeenNthCalledWith(
      1,
      'user-a',
      'booking hold created',
      { orgId: 'org-a' },
    );
    expect(analytics.captureForUser).toHaveBeenNthCalledWith(
      2,
      'org:org-a',
      'booking classroom provisioned',
      { orgId: 'org-a', attempts: 1 },
    );
  });

  it('never lets an analytics failure break a booking', () => {
    const analytics = {
      captureForUser: jest.fn(() => {
        throw new Error('down');
      }),
    };
    const funnel = new BookingFunnel(analytics as unknown as AnalyticsService);
    expect(() =>
      funnel.forUser('user-a', BOOKING_FUNNEL_EVENTS.slotsSearched, {}),
    ).not.toThrow();
    expect(() =>
      new BookingFunnel().forOrg('org-a', BOOKING_FUNNEL_EVENTS.holdRejected, {}),
    ).not.toThrow();
  });

  it('reads the error code a rejected request carries', () => {
    expect(rejectionCodeOf(new ConflictException({ code: 'notice_too_short' }))).toBe(
      'notice_too_short',
    );
    expect(rejectionCodeOf(new ConflictException('plain'))).toBeNull();
    expect(rejectionCodeOf(new Error('boom'))).toBeNull();
  });
});
