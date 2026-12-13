import { Injectable, Optional } from '@nestjs/common';
import { AnalyticsService } from '@iconicedu/api/analytics/analytics.service';

/**
 * Pilot metrics for booking (§2.1): every event a rollout slice's success and
 * stop criteria are measured from. Names are stable; dashboards depend on them.
 * Properties carry ids and options only, never names, prices or contact details.
 */
export const BOOKING_FUNNEL_EVENTS = {
  slotsSearched: 'booking slots searched',
  holdCreated: 'booking hold created',
  holdRejected: 'booking hold rejected',
  payAfterConfirmed: 'booking pay-after confirmed',
  checkoutStarted: 'booking checkout started',
  checkoutSettled: 'booking checkout settled',
  confirmationRejected: 'booking confirmation rejected',
  classroomProvisioned: 'booking classroom provisioned',
  classroomProvisioningFailed: 'booking classroom provisioning failed',
  lessonCancelled: 'booking lesson cancelled',
  lessonMoved: 'booking lesson moved',
} as const;

type FunnelEvent = (typeof BOOKING_FUNNEL_EVENTS)[keyof typeof BOOKING_FUNNEL_EVENTS];

/** Records booking funnel events; a no-op where analytics is not configured. */
@Injectable()
export class BookingFunnel {
  constructor(@Optional() private readonly analytics?: AnalyticsService) {}

  /** A family action, attributed to the signed-in user. */
  forUser(authUserId: string, event: FunnelEvent, properties: Record<string, unknown>) {
    this.safely(() => this.analytics?.captureForUser(authUserId, event, properties));
  }

  /** A worker outcome, attributed to the organization. */
  forOrg(orgId: string, event: FunnelEvent, properties: Record<string, unknown>) {
    this.safely(() =>
      this.analytics?.captureForUser(`org:${orgId}`, event, { orgId, ...properties }),
    );
  }

  /** Metrics never break a booking. */
  private safely(record: () => void) {
    try {
      record();
    } catch {
      // Analytics failures are ignored by design.
    }
  }
}

/** The error code a rejected booking request carries, for the funnel. */
export function rejectionCodeOf(error: unknown) {
  const response = (error as { getResponse?: () => unknown })?.getResponse?.();
  return response && typeof response === 'object' && 'code' in response
    ? String((response as { code: unknown }).code)
    : null;
}
