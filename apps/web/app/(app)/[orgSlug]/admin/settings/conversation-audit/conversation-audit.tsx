'use client';

import * as React from 'react';
import {
  AUDIT_REASON_MAX_LENGTH,
  AUDIT_REASON_MIN_LENGTH,
  type AuditableConversation,
  type AuditableConversationsResponse,
  type AuditedMessage,
  type ConversationAuditPage,
} from '@iconicedu/shared-types';
import { Badge, Button, Input, Textarea } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { Eye } from 'lucide-react';
import {
  AdminField,
  AdminFormActions,
  AdminFormStatus,
  AdminSubmitButton,
} from '@iconicedu/web/components/admin/admin-form';
import { AdminEditorCard } from '@iconicedu/web/components/admin/admin-editor-tabs';
import { AdminEmptyState } from '@iconicedu/web/components/admin/admin-table-card';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function namesOf(conversation: AuditableConversation) {
  return (
    conversation.participants.map((person) => person.displayName).join(', ') ||
    'Nobody left in it'
  );
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}

/** Find a conversation by person, say why, then read it. */
export function ConversationAudit({ orgId }: { orgId: string }) {
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const base = `/conversation-audit/${encodeURIComponent(orgId)}`;
  const [search, setSearch] = React.useState('');
  const [found, setFound] = React.useState<AuditableConversationsResponse | null>(null);
  const [chosen, setChosen] = React.useState<AuditableConversation | null>(null);
  const [reason, setReason] = React.useState('');
  const [page, setPage] = React.useState<ConversationAuditPage | null>(null);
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

  const find = () =>
    run(async () => {
      setFound(
        await api.get<AuditableConversationsResponse>(
          base,
          { search: search.trim() },
          { cache: 'no-store' },
        ),
      );
    });

  const read = (before: string | null) =>
    run(async () => {
      if (!chosen) return;
      const next = await api.post<ConversationAuditPage>(
        `${base}/${encodeURIComponent(chosen.channelId)}/messages`,
        { reason: reason.trim(), before },
      );
      setPage((current) =>
        before && current
          ? { ...next, messages: [...next.messages, ...current.messages] }
          : next,
      );
    });

  const close = () => {
    setChosen(null);
    setPage(null);
    // Each conversation needs its own reason.
    setReason('');
    setError('');
  };

  if (chosen && page) {
    return (
      <section className="flex flex-col gap-4" aria-label="Conversation being audited">
        <div
          role="note"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm"
        >
          <Eye className="size-4 shrink-0" aria-hidden />
          <p className="min-w-0 flex-1">
            <strong>Read-only audit</strong> of the conversation between{' '}
            {namesOf(page.conversation)}. This audit has been recorded.
          </p>
          <Button type="button" size="sm" variant="outline" onClick={close}>
            Close
          </Button>
        </div>
        <AdminFormStatus error={error} />
        {page.nextCursor ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="self-center"
            disabled={busy}
            onClick={() => void read(page.nextCursor)}
          >
            {busy ? 'Loading…' : 'Show older messages'}
          </Button>
        ) : null}
        {page.messages.length ? (
          <ol className="flex flex-col gap-3" aria-label="Messages">
            {page.messages.map((message) => (
              <AuditedMessageItem key={message.id} message={message} />
            ))}
          </ol>
        ) : (
          <AdminEmptyState title="Nothing was ever sent here" />
        )}
      </section>
    );
  }

  if (chosen) {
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
        <AdminEditorCard title={namesOf(chosen)}>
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
          <Button type="button" variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <AdminSubmitButton pending={busy} disabled={!ready} pendingLabel="Opening…">
            Record and open
          </AdminSubmitButton>
        </AdminFormActions>
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <form
        role="search"
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (search.trim()) void find();
        }}
      >
        <AdminField id="audit-search" label="Person’s name" className="w-full max-w-sm">
          <Input
            id="audit-search"
            type="search"
            value={search}
            maxLength={100}
            onChange={(event) => setSearch(event.target.value)}
          />
        </AdminField>
        <AdminSubmitButton
          pending={busy}
          disabled={!search.trim()}
          pendingLabel="Finding…"
        >
          Find conversations
        </AdminSubmitButton>
      </form>
      <AdminFormStatus error={error} />
      {found && !found.conversations.length ? (
        <AdminEmptyState
          title="No direct or group messages found"
          description="Check the spelling, or search for the other person."
        />
      ) : null}
      {found?.conversations.length ? (
        <ul className="divide-y rounded-xl border bg-card" aria-label="Conversations">
          {found.conversations.map((conversation) => (
            <li
              key={conversation.channelId}
              className="flex flex-wrap items-center gap-3 px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <p className="font-medium">{namesOf(conversation)}</p>
                <p className="text-sm text-muted-foreground">
                  {conversation.kind === 'dm' ? 'Direct message' : 'Group message'}
                  {' · '}
                  {conversation.lastMessageAt
                    ? `Last message ${when(conversation.lastMessageAt)}`
                    : 'No messages'}
                </p>
              </div>
              {conversation.status === 'archived' ? (
                <Badge variant="secondary">Archived</Badge>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Audit the conversation between ${namesOf(conversation)}`}
                onClick={() => {
                  setError('');
                  setChosen(conversation);
                }}
              >
                Audit
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {found?.hasMore ? (
        <p className="text-sm text-muted-foreground">
          There are more. Search for a fuller name to narrow it down.
        </p>
      ) : null}
    </div>
  );
}

function AuditedMessageItem({ message }: { message: AuditedMessage }) {
  return (
    <li
      className={cn(
        'flex flex-col gap-2 rounded-lg border bg-card px-4 py-3 text-sm',
        message.threadParentId && 'ml-8',
        message.deletedAt && 'border-destructive/40',
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium">{message.sender.displayName}</span>
        <time className="text-muted-foreground" dateTime={message.createdAt}>
          {when(message.createdAt)}
        </time>
        {message.threadParentId ? <Badge variant="outline">Thread reply</Badge> : null}
        {message.isHidden ? <Badge variant="outline">Hidden by sender</Badge> : null}
        {message.deletedAt ? (
          <Badge variant="destructive">
            Deleted {when(message.deletedAt)}
            {message.deletedByName ? ` by ${message.deletedByName}` : ''}
          </Badge>
        ) : null}
      </div>
      {message.isErased ? (
        <p className="text-muted-foreground italic">
          The content has been erased, as Settings → Messaging sets.
        </p>
      ) : message.text ? (
        <p className="break-words whitespace-pre-wrap">{message.text}</p>
      ) : message.attachments.length ? null : (
        <p className="text-muted-foreground italic">{message.type.replace(/-/g, ' ')}</p>
      )}
      {message.attachments.length ? (
        <ul className="flex flex-col gap-1">
          {message.attachments.map((file, index) => (
            <li key={index}>
              {file.url ? (
                <a
                  className="underline underline-offset-2"
                  href={file.url}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  {file.name}
                </a>
              ) : (
                `${file.name} (file no longer available)`
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {message.reactions.length ? (
        <p className="text-muted-foreground">
          {message.reactions.map(({ emoji, count }) => `${emoji} ${count}`).join('  ')}
        </p>
      ) : null}
      {message.earlierVersions.length ? (
        <details>
          <summary className="cursor-pointer text-muted-foreground">
            {message.earlierVersions.length === 1
              ? 'Edited once'
              : `Edited ${message.earlierVersions.length} times`}
          </summary>
          <ol className="mt-2 flex flex-col gap-2 border-l pl-3">
            {message.earlierVersions.map((version) => (
              <li key={version.replacedAt}>
                <p className="break-words whitespace-pre-wrap">{version.text}</p>
                <p className="text-xs text-muted-foreground">
                  Until {when(version.replacedAt)}
                </p>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </li>
  );
}
