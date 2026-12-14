import { notificationNotConnected } from '@iconicedu/api/lib/notifications/providers/not-connected';

type EmailNotificationPayload = {
  orgId: string;
  recipientProfileId: string;
  prefKey: string;
  subject: string;
  summary?: string | null;
  metadata?: Record<string, unknown>;
};

/** Nothing is sent: no email provider is connected yet (#184). */
export async function sendEmailNotification(payload: EmailNotificationPayload) {
  return notificationNotConnected('email', payload);
}
