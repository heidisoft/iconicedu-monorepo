import type { MessageAcknowledgementsVM } from '@iconicedu/shared-types';
import { apiGet, apiPost } from '@/lib/api/http-client';

type Target = { orgId: string; profileId: string; messageId: string };

/** "I've read this" on an announcement, or taking it back. */
export function setMessageAcknowledgement(
  { orgId, profileId, messageId }: Target,
  acknowledged: boolean,
) {
  return apiPost<{ acknowledged: boolean }>(
    `/messages/${encodeURIComponent(messageId)}/acknowledgement`,
    { orgId, profileId, acknowledged },
  );
}

/** Who confirmed reading it: the API allows its poster and moderators. */
export function fetchMessageAcknowledgements({ orgId, profileId, messageId }: Target) {
  return apiGet<MessageAcknowledgementsVM>(
    `/messages/${encodeURIComponent(messageId)}/acknowledgements`,
    { orgId, profileId },
  );
}
