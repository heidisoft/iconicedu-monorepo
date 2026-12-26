import { notificationNotConnected } from '@iconicedu/api/lib/notifications/providers/not-connected';

type SmsNotificationPayload = {
  orgId: string;
  recipientProfileId: string;
  prefKey: string;
  message: string;
  metadata?: Record<string, unknown>;
};

/** Nothing is sent: no text message provider is connected yet (#184). */
export async function sendSmsNotification(payload: SmsNotificationPayload) {
  return notificationNotConnected('sms', payload);
}
