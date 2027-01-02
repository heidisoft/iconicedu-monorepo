import type { MessageReportPayload, MessageReportReceipt } from '@iconicedu/shared-types';
import { apiPost } from '@/lib/api/http-client';

/** Reports a message to the academy; anyone who can read it may. */
export function reportMessage(payload: MessageReportPayload) {
  return apiPost<MessageReportReceipt>('/message-reports', payload);
}
