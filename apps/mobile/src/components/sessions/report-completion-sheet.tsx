import React from 'react';
import type {
  SessionCompletionConfirmedBy,
  SessionCompletionVM,
} from '@iconicedu/shared-types';
import { SessionProblemSheet } from '@/components/sessions/session-problem-sheet';
import { reportSessionCompletion } from '@/lib/api/session-completions';
import type { AppColors } from '@/lib/theme';

type Props = {
  completion: SessionCompletionVM | null;
  confirmedBy: SessionCompletionConfirmedBy | null;
  colors: AppColors;
  onClose: () => void;
  onReported: (completionId: string) => void;
};

export function ReportCompletionSheet({
  completion,
  confirmedBy,
  colors,
  onClose,
  onReported,
}: Props) {
  const explanation =
    confirmedBy === 'staff'
      ? 'Staff marked this session as complete for you.'
      : 'This session was marked complete automatically after the confirmation window closed.';
  return (
    <SessionProblemSheet
      sessionId={completion?.id ?? null}
      explanation={`${explanation} If that's wrong, tell us what happened. Staff will review it; the session stays completed until they do.`}
      colors={colors}
      testID="report-completion-sheet"
      onClose={onClose}
      onSubmit={async (reportCategory, reportReason) => {
        if (!completion) return;
        await reportSessionCompletion({
          orgId: completion.orgId,
          sessionCompletionId: completion.id,
          reportCategory,
          reportReason,
        });
        onReported(completion.id);
      }}
    />
  );
}
