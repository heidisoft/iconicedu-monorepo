'use client';

import * as React from 'react';
import {
  POST_HOLD_REASON_LABELS,
  PUBLICATION_BODY_MAX,
  PUBLICATION_TITLE_MAX,
  PUBLICATION_TITLE_MIN,
  contentHoldReasons,
  type PublicationCreatePayload,
  type PublicationDraftVM,
} from '@iconicedu/shared-types';
import { Button, Checkbox, Input, Label, Textarea } from '@iconicedu/ui-web';

/** Turns a question and chosen replies into the copy each author is asked about. */
export function PublishEditor({
  orgId,
  draft,
  busy,
  onPublish,
  onCancel,
}: {
  orgId: string;
  draft: PublicationDraftVM;
  busy: boolean;
  onPublish: (payload: PublicationCreatePayload) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = React.useState('');
  const [items, setItems] = React.useState(() =>
    draft.items.map((item) => ({ ...item, chosen: true })),
  );
  const change = (messageId: string, patch: { body?: string; chosen?: boolean }) =>
    setItems((all) =>
      all.map((item) => (item.messageId === messageId ? { ...item, ...patch } : item)),
    );
  const chosen = items.filter((item) => item.chosen);
  const ready =
    title.trim().length >= PUBLICATION_TITLE_MIN &&
    !contentHoldReasons(title).length &&
    chosen.length >= 2 &&
    chosen.every((item) => item.body.trim() && !contentHoldReasons(item.body).length);

  return (
    <section
      aria-label="Publish as a page"
      className="flex flex-col gap-5 rounded-xl border bg-card p-6"
    >
      <header>
        <h2 className="text-base font-semibold">Publish as a page</h2>
        <p className="text-sm text-muted-foreground">
          From {draft.channelTopic}. Everyone whose words you use is asked first, and sees
          exactly this text. The page appears when they have all said yes. Take out
          anything that could tell a stranger who a child is.
        </p>
      </header>
      <div className="flex flex-col gap-2">
        <Label htmlFor="publication-title">Title</Label>
        <Input
          id="publication-title"
          value={title}
          maxLength={PUBLICATION_TITLE_MAX}
          placeholder="How much maths practice is enough in grade 6?"
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      <ol className="flex flex-col gap-4">
        {items.map((item, index) => {
          const problems = contentHoldReasons(item.body);
          const id = `publication-${item.messageId}`;
          return (
            <li key={item.messageId} className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                {index > 0 ? (
                  <Checkbox
                    aria-label={`Include ${item.authorName}’s reply`}
                    checked={item.chosen}
                    onCheckedChange={(checked) =>
                      change(item.messageId, { chosen: checked === true })
                    }
                  />
                ) : null}
                <Label htmlFor={id}>
                  {index ? `${item.authorName}’s reply` : `${item.authorName}’s question`}
                </Label>
              </div>
              {item.chosen ? (
                <Textarea
                  id={id}
                  rows={4}
                  value={item.body}
                  maxLength={PUBLICATION_BODY_MAX}
                  aria-invalid={problems.length > 0}
                  onChange={(event) =>
                    change(item.messageId, { body: event.target.value })
                  }
                />
              ) : null}
              {item.chosen && problems.length ? (
                <p role="alert" className="text-sm text-destructive">
                  Take out:{' '}
                  {problems.map((key) => POST_HOLD_REASON_LABELS[key]).join(', ')}
                </p>
              ) : null}
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={!ready || busy}
          onClick={() =>
            onPublish({
              orgId,
              rootMessageId: draft.rootMessageId,
              title: title.trim(),
              items: chosen.map(({ messageId, body }) => ({
                messageId,
                body: body.trim(),
              })),
            })
          }
        >
          Ask the authors
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {draft.items.length < 2 ? (
        <p className="text-sm text-muted-foreground">
          It needs at least one reply before it can be a page.
        </p>
      ) : null}
    </section>
  );
}
