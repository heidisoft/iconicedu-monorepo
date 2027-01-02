'use client';

import * as React from 'react';
import {
  AUDIT_REASON_MAX_LENGTH,
  AUDIT_REASON_MIN_LENGTH,
  type AuditableConversation,
  type ConversationAuditPage,
  type FlagAuditedMessageRequest,
} from '@iconicedu/shared-types';
import {
  MessageReportDialog,
  type ReportMessageHandler,
  Textarea,
} from '@iconicedu/ui-web';
import { Eye } from 'lucide-react';
import {
  AdminField,
  AdminFormActions,
  AdminFormStatus,
  AdminSubmitButton,
} from '@iconicedu/web/components/admin/admin-form';
import { AdminEditorCard } from '@iconicedu/web/components/admin/admin-editor-tabs';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { AuditedConversation, type AuditedThread } from './audited-conversation';

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}

/** Adds an older page in front of what is already shown. */
function joined<T extends Pick<ConversationAuditPage, 'messages' | 'nextCursor'>>(
  current: T | null | undefined,
  older: T,
): T {
  return current
    ? { ...older, messages: [...older.messages, ...current.messages] }
    : older;
}

/** Say why, then read it. Nothing here can change the conversation; a message can be flagged. */
export function ConversationAudit({
  orgId,
  conversation,
}: {
  orgId: string;
  conversation: AuditableConversation;
}) {
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const base = `/conversation-audit/${encodeURIComponent(orgId)}/${encodeURIComponent(conversation.channelId)}`;
  const [reason, setReason] = React.useState('');
  const [page, setPage] = React.useState<ConversationAuditPage | null>(null);
  /** The threads opened so far, by the message they hang from. */
  const [threads, setThreads] = React.useState<Record<string, AuditedThread>>({});
  const [flagging, setFlagging] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const load = (before: string | null, threadParentId?: string) =>
    api.post<ConversationAuditPage>(`${base}/messages`, {
      reason: reason.trim(),
      before,
      ...(threadParentId ? { threadParentId } : {}),
    });

  const read = (before: string | null) =>
    run(async () => {
      const next = await load(before);
      setPage((current) => joined(before ? current : null, next));
    });

  const readThread = (parentId: string, before: string | null) =>
    run(async () => {
      const { messages, nextCursor } = await load(before, parentId);
      setThreads((current) => ({
        ...current,
        [parentId]: joined(before ? current[parentId] : null, { messages, nextCursor }),
      }));
    });

  const flag: ReportMessageHandler = async ({ messageId, reason: why, note }) => {
    const input: FlagAuditedMessageRequest = { reason: why, note };
    try {
      await api.post(`${base}/messages/${encodeURIComponent(messageId)}/flag`, input);
    } catch (failure) {
      return { error: errorMessage(failure) };
    }
    const flagged = <T extends Pick<ConversationAuditPage, 'messages'>>(shown: T): T => ({
      ...shown,
      messages: shown.messages.map((message) =>
        message.id === messageId ? { ...message, isFlaggedByMe: true } : message,
      ),
    });
    setPage((current) => current && flagged(current));
    setThreads((current) =>
      Object.fromEntries(
        Object.entries(current).map(([parentId, thread]) => [parentId, flagged(thread)]),
      ),
    );
    return { error: null };
  };

  if (page) {
    return (
      <div className="flex flex-col gap-4">
        <div
          role="note"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm"
        >
          <Eye className="size-4 shrink-0" aria-hidden />
          <p className="min-w-0 flex-1">
            <strong>Read-only audit.</strong> It has been recorded. Flag a message to send
            it to Reported messages; the people here aren’t told.
            {conversation.isSupport
              ? ' Confidential questions, and those kept to one team, appear only if you may answer them.'
              : null}
          </p>
        </div>
        <AdminFormStatus error={error} />
        <AuditedConversation
          conversation={conversation}
          messages={page.messages}
          hasOlder={Boolean(page.nextCursor)}
          threads={threads}
          busy={busy}
          onLoadOlder={() => void read(page.nextCursor)}
          onLoadReplies={(parentId, before) => void readThread(parentId, before)}
          onFlag={setFlagging}
        />
        {flagging ? (
          <MessageReportDialog
            key={flagging}
            orgId={orgId}
            messageId={flagging}
            title="Flag for review"
            sentTitle="Flagged for review"
            reportMessage={flag}
            onClose={() => setFlagging(null)}
          />
        ) : null}
      </div>
    );
  }

  const ready = reason.trim().length >= AUDIT_REASON_MIN_LENGTH;
  return (
    <form
      className="flex flex-col gap-4"
      aria-label="Reason for the audit"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) void read(null);
      }}
    >
      <AdminEditorCard title="Before you read it">
        <AdminField
          id="audit-reason"
          label="Why do you need to read this conversation?"
          description="Kept in the admin audit log with your name and the time."
          required
        >
          <Textarea
            id="audit-reason"
            value={reason}
            maxLength={AUDIT_REASON_MAX_LENGTH}
            rows={3}
            required
            onChange={(event) => setReason(event.target.value)}
          />
        </AdminField>
      </AdminEditorCard>
      <AdminFormStatus error={error} />
      <AdminFormActions>
        <AdminSubmitButton pending={busy} disabled={!ready} pendingLabel="Opening…">
          Record and open
        </AdminSubmitButton>
      </AdminFormActions>
    </form>
  );
}
