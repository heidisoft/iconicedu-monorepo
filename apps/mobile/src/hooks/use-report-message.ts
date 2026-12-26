import { useCallback } from 'react';
import type { MessageReportReason } from '@iconicedu/shared-types';
import { useAccount } from '@/hooks/use-account';
import { useProfile } from '@/hooks/use-profile';
import { reportMessage } from '@/lib/api/messages/reports';

export type ReportMessageHandler = (
  messageId: string,
  reason: MessageReportReason,
  note: string,
) => Promise<void>;

/** Sends a report as the current profile; undefined while reporting is switched off. */
export function useReportMessage(): ReportMessageHandler | undefined {
  const { data: account } = useAccount();
  const { data: profile } = useProfile();
  const orgId = account?.org_id ?? '';
  const profileId =
    ((profile as Record<string, unknown> | undefined)?.id as string | undefined) ?? '';
  const report = useCallback<ReportMessageHandler>(
    async (messageId, reason, note) => {
      await reportMessage({ orgId, profileId, messageId, reason, note });
    },
    [orgId, profileId],
  );
  return orgId && profileId ? report : undefined;
}
