import { Logger } from '@nestjs/common';

const logger = new Logger('NotificationProvider');

/** Returned instead of a delivery, so the job is recorded as suppressed rather than sent. */
export type NotificationNotConnected = { suppressed: true; reason: string };

/**
 * A channel with no provider yet (#184). It says so in the API logs and on the
 * job; the notification's text is not logged.
 */
export function notificationNotConnected(
  channel: 'email' | 'sms',
  target: { orgId: string; recipientProfileId: string; prefKey: string },
): NotificationNotConnected {
  logger.warn(
    `No ${channel} provider is connected; ${target.prefKey} not sent to profile ${target.recipientProfileId} in org ${target.orgId}`,
  );
  return { suppressed: true, reason: `${channel}_not_connected` };
}
