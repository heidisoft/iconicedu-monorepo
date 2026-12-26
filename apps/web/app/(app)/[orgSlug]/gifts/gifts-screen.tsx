'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Gift, MessageSquareHeart } from 'lucide-react';
import type { GiftOptionsVM, TutorGiftVM } from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Label,
  Loader2,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  toast,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { CONTACT_DETAILS_MESSAGE, findContactDetails } from '@iconicedu/utils';
import { GiftCard } from '@iconicedu/web/components/gifts/gift-card';
import {
  PendingCheckoutDialog,
  useCheckout,
} from '@iconicedu/web/components/payments/use-checkout';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import {
  giftsApi,
  newGiftOperationKey,
  type GiftsApi,
} from '@iconicedu/web/lib/gifts/gifts.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { SendGiftDialog, type GiftDraft } from './send-gift-dialog';

type Tab = 'sent' | 'received';

function errorMessage(error: unknown, fallback: string) {
  return error instanceof ApiHttpError && error.status < 500 && error.message
    ? error.message
    : fallback;
}

/** A notification links to one gift: bring it into view once the list is there. */
function useScrollToGift(highlight: string | null, loaded: boolean) {
  React.useEffect(() => {
    if (!highlight || !loaded) return;
    document
      .getElementById(`gift-${highlight}`)
      ?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }, [highlight, loaded]);
}

function formatDay(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/**
 * ADR-033: families send a card and a gift to a tutor through the academy, and
 * read the thank-you notes that come back; tutors open their cards and reply.
 * No one's phone number or address is ever shared.
 */
export function GiftsScreen({
  orgId,
  orgSlug,
  api: injectedApi,
  navigate = (url) => window.location.assign(url),
}: {
  orgId: string;
  orgSlug: string;
  api?: GiftsApi;
  navigate?: (url: string) => void;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const api = React.useMemo(
    () => injectedApi ?? giftsApi(createApiClient(createSupabaseBrowserClient()), orgId),
    [injectedApi, orgId],
  );
  const tab: Tab = searchParams.get('tab') === 'received' ? 'received' : 'sent';
  const highlight = searchParams.get('gift');
  const returned = searchParams.get('payment');

  React.useEffect(() => {
    if (returned === 'success') toast.success('Your gift is on its way. Thank you!');
    if (returned === 'cancelled') toast('The gift wasn’t sent. Nothing was charged.');
  }, [returned]);

  return (
    <Tabs
      value={tab}
      onValueChange={(next) =>
        router.replace(
          next === 'received' ? `/${orgSlug}/gifts?tab=received` : `/${orgSlug}/gifts`,
        )
      }
    >
      <TabsList>
        <TabsTrigger value="sent">Sent</TabsTrigger>
        <TabsTrigger value="received">Received</TabsTrigger>
      </TabsList>
      <TabsContent value="sent" className="mt-4">
        {tab === 'sent' ? (
          <SentGifts
            api={api}
            orgSlug={orgSlug}
            highlight={highlight}
            navigate={navigate}
          />
        ) : null}
      </TabsContent>
      <TabsContent value="received" className="mt-4">
        {tab === 'received' ? <ReceivedGifts api={api} highlight={highlight} /> : null}
      </TabsContent>
    </Tabs>
  );
}

function SentGifts({
  api,
  orgSlug,
  highlight,
  navigate,
}: {
  api: GiftsApi;
  orgSlug: string;
  highlight: string | null;
  navigate: (url: string) => void;
}) {
  const [gifts, setGifts] = React.useState<TutorGiftVM[] | null>(null);
  const [options, setOptions] = React.useState<GiftOptionsVM | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [dialogTutor, setDialogTutor] = React.useState<string | null | undefined>();
  const [busy, setBusy] = React.useState(false);
  const checkout = useCheckout(navigate);
  useScrollToGift(highlight, gifts !== null);

  const load = React.useCallback(async () => {
    try {
      // Only parents may send; children read the cards and the notes that come back.
      const [sent, opts] = await Promise.all([
        api.sent(),
        api.options().catch((caught: unknown) => {
          if (caught instanceof ApiHttpError && caught.status === 403) return null;
          throw caught;
        }),
      ]);
      setGifts(sent);
      setOptions(opts);
      setError(null);
    } catch (caught) {
      setError(errorMessage(caught, 'Gifts couldn’t load. Try again.'));
    }
  }, [api]);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function send(draft: GiftDraft) {
    setBusy(true);
    const returnUrl = `/${orgSlug}/gifts`;
    try {
      const result = await api.send({
        ...draft,
        operationKey: newGiftOperationKey(),
        ui: 'in_page',
        returnUrl,
      });
      setDialogTutor(undefined);
      checkout.open(result.checkout, {
        purpose: 'payment',
        title: `Gift for ${options?.tutors.find((t) => t.tutorProfileId === draft.tutorProfileId)?.displayName ?? 'your tutor'}`,
        submitLabel: `Pay ${formatMinor(result.totalMinor, result.currency)}`,
        // Stripe's own page is a new attempt; the one left open simply lapses.
        hosted: async () =>
          (
            await api.send({
              ...draft,
              operationKey: newGiftOperationKey(),
              ui: 'hosted',
              returnUrl,
            })
          ).checkout,
        onSettled: (state) => {
          if (state.state === 'settled')
            toast.success('Your gift is on its way. Thank you!');
          void load();
        },
      });
    } catch (caught) {
      toast.error(errorMessage(caught, 'The gift couldn’t start. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!gifts) return <Loading />;

  const canSend = Boolean(options?.settings.enabled && options.tutors.length);
  const shown = gifts.filter((gift) => gift.status === 'paid' || gift.status === 'open');

  return (
    <div className="flex flex-col gap-6">
      {options && !options.settings.enabled ? (
        <p className="rounded-2xl bg-muted p-4 text-sm text-muted-foreground">
          Gifts are switched off at this academy right now.
        </p>
      ) : null}
      {options?.moment && canSend ? (
        <section className="flex flex-col gap-2 rounded-3xl bg-accent-peach p-6 text-accent-peach-foreground shadow-soft">
          <p className="font-serif text-xl">{options.moment.title}</p>
          {options.moment.prompt ? (
            <p className="text-sm">{options.moment.prompt}</p>
          ) : null}
        </section>
      ) : null}

      {options && canSend ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">Thank a tutor</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {options.tutors.map((tutor) => (
              <div
                key={tutor.tutorProfileId}
                className="flex items-center justify-between gap-3 rounded-2xl bg-card p-4 shadow-soft"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">{tutor.displayName}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    Teaches {tutor.learners.map((l) => l.displayName).join(', ')}
                    {tutor.classroomTitles[0] ? ` · ${tutor.classroomTitles[0]}` : ''}
                  </p>
                </div>
                <Button size="sm" onClick={() => setDialogTutor(tutor.tutorProfileId)}>
                  <Gift className="size-4" aria-hidden="true" />
                  Send a gift
                </Button>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Gifts go through the academy with your tutor&apos;s pay, so no one needs to
            share a phone number or address.
          </p>
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Your cards</h2>
        {shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Cards your family sends, and the notes tutors write back, appear here.
          </p>
        ) : (
          <ul className="flex flex-col gap-6">
            {shown.map((gift) => (
              <li
                key={gift.id}
                id={`gift-${gift.id}`}
                className={cn(
                  'grid gap-4 md:grid-cols-2',
                  highlight === gift.id && 'rounded-3xl ring-2 ring-action ring-offset-4',
                )}
              >
                <GiftCard
                  design={gift.cardDesign}
                  toName={gift.tutorName}
                  fromName={gift.fromName}
                  message={gift.message}
                  amountLabel={formatMinor(gift.giftMinor, gift.currency)}
                />
                <div className="flex flex-col gap-3 self-center">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <GiftStatus gift={gift} />
                    {gift.momentTitle ? <span>{gift.momentTitle}</span> : null}
                    <span>{formatDay(gift.paidAt ?? gift.createdAt)}</span>
                  </div>
                  {gift.thankYouNote ? (
                    <ThankYouNote gift={gift} />
                  ) : gift.status === 'paid' ? (
                    <p className="text-sm text-muted-foreground">
                      {gift.tutorName} has your card. Their thank-you note will appear
                      here.
                    </p>
                  ) : null}
                  {gift.feeMinor !== null && gift.status === 'paid' ? (
                    <p className="text-xs text-muted-foreground">
                      Paid {formatMinor(gift.giftMinor + gift.feeMinor, gift.currency)},
                      including {formatMinor(gift.feeMinor, gift.currency)} processing.
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {options && dialogTutor !== undefined ? (
        <SendGiftDialog
          open
          onOpenChange={(open) => !open && setDialogTutor(undefined)}
          options={options}
          initialTutorId={dialogTutor}
          busy={busy}
          onSubmit={(draft) => void send(draft)}
        />
      ) : null}
      <PendingCheckoutDialog
        pending={checkout.pending}
        close={() => {
          checkout.close();
          void load();
        }}
        navigate={navigate}
        readState={api.checkoutState}
      />
    </div>
  );
}

function GiftStatus({ gift }: { gift: TutorGiftVM }) {
  if (gift.status === 'open') return <Badge variant="outline">Waiting for payment</Badge>;
  if (gift.thankedAt) return <Badge variant="secondary">Thanked</Badge>;
  if (gift.passedOnAt) return <Badge variant="secondary">With their pay</Badge>;
  return <Badge variant="secondary">Delivered</Badge>;
}

function ThankYouNote({ gift }: { gift: TutorGiftVM }) {
  return (
    <figure className="flex flex-col gap-2 rounded-2xl bg-card p-4 shadow-soft">
      <div className="flex items-center gap-2 text-sm font-medium">
        <MessageSquareHeart className="size-4 text-primary" aria-hidden="true" />A note
        from {gift.tutorName}
      </div>
      <blockquote className="whitespace-pre-line text-sm leading-relaxed">
        {gift.thankYouNote}
      </blockquote>
      {gift.thankedAt ? (
        <figcaption className="text-xs text-muted-foreground">
          {formatDay(gift.thankedAt)}
        </figcaption>
      ) : null}
    </figure>
  );
}

function ReceivedGifts({ api, highlight }: { api: GiftsApi; highlight: string | null }) {
  const [gifts, setGifts] = React.useState<TutorGiftVM[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  useScrollToGift(highlight, gifts !== null);

  const load = React.useCallback(async () => {
    try {
      setGifts(await api.received());
      setError(null);
    } catch (caught) {
      setError(
        caught instanceof ApiHttpError && caught.status === 403
          ? 'Cards from families appear here for tutors.'
          : errorMessage(caught, 'Gifts couldn’t load. Try again.'),
      );
    }
  }, [api]);

  React.useEffect(() => {
    void load();
  }, [load]);

  if (error) return <p className="text-sm text-muted-foreground">{error}</p>;
  if (!gifts) return <Loading />;
  if (gifts.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        When a family sends you a card, it appears here, and you can write back.
      </p>
    );

  const owed = gifts.filter((gift) => !gift.passedOnAt);
  const currency = gifts[0]!.currency;
  const owedMinor = owed.reduce((sum, gift) => sum + gift.giftMinor, 0);

  return (
    <div className="flex flex-col gap-6">
      {owedMinor > 0 ? (
        <p className="rounded-2xl bg-primary-subtle p-4 text-sm">
          {formatMinor(owedMinor, currency)} in gifts will come with your next pay.
          Families paid the processing fee, so you receive every gift in full.
        </p>
      ) : null}
      <ul className="flex flex-col gap-6">
        {gifts.map((gift) => (
          <li
            key={gift.id}
            id={`gift-${gift.id}`}
            className={cn(
              'grid gap-4 md:grid-cols-2',
              highlight === gift.id && 'rounded-3xl ring-2 ring-action ring-offset-4',
            )}
          >
            <GiftCard
              design={gift.cardDesign}
              toName="you"
              fromName={gift.fromName}
              message={gift.message}
              amountLabel={formatMinor(gift.giftMinor, gift.currency)}
            />
            <div className="flex flex-col gap-3 self-center">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {gift.passedOnAt ? (
                  <Badge variant="secondary">Paid with your pay</Badge>
                ) : (
                  <Badge variant="outline">Coming with your next pay</Badge>
                )}
                {gift.momentTitle ? <span>{gift.momentTitle}</span> : null}
                {gift.paidAt ? <span>{formatDay(gift.paidAt)}</span> : null}
              </div>
              {gift.thankYouNote ? (
                <ThankYouNote gift={gift} />
              ) : (
                <ThankYouForm
                  gift={gift}
                  onSend={async (note) => {
                    const updated = await api.thank(gift.id, note);
                    setGifts(
                      (current) =>
                        current?.map((row) => (row.id === updated.id ? updated : row)) ??
                        null,
                    );
                  }}
                />
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ThankYouForm({
  gift,
  onSend,
}: {
  gift: TutorGiftVM;
  onSend: (note: string) => Promise<void>;
}) {
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const contactKinds = findContactDetails(note);
  const fieldId = `thank-you-${gift.id}`;
  const firstName = gift.fromName.split(' ')[0] ?? gift.fromName;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!note.trim() || contactKinds.length || busy) return;
    setBusy(true);
    try {
      await onSend(note.trim());
      toast.success(`Your note is on its way to ${firstName}.`);
    } catch (caught) {
      toast.error(errorMessage(caught, 'Your note couldn’t be sent. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <Label htmlFor={fieldId}>Write back to {firstName}</Label>
      <Textarea
        id={fieldId}
        rows={4}
        maxLength={1000}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder={`What has teaching ${firstName} meant to you?`}
        aria-invalid={contactKinds.length > 0}
        aria-describedby={`${fieldId}-help`}
      />
      <p
        id={`${fieldId}-help`}
        className={cn(
          'text-xs',
          contactKinds.length ? 'text-destructive' : 'text-muted-foreground',
        )}
        role={contactKinds.length ? 'alert' : undefined}
      >
        {contactKinds.length
          ? CONTACT_DETAILS_MESSAGE
          : 'You can send one note. The family sees it here and in their notifications.'}
      </p>
      <Button
        type="submit"
        className="self-start"
        disabled={!note.trim() || contactKinds.length > 0 || busy}
      >
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
        Send thank-you note
      </Button>
    </form>
  );
}

function Loading() {
  return (
    <div className="flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      Loading gifts…
    </div>
  );
}
