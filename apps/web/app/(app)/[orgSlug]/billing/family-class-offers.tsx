'use client';

import * as React from 'react';
import {
  CLASS_OFFER_COPY as COPY,
  type ChooseClassOfferChildResultVM,
  type FamilyClassOfferVM,
  type FamilyClassOffersVM,
} from '@iconicedu/shared-types';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@iconicedu/ui-web';
import { UserPlus } from 'lucide-react';
import { ActionStatus } from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/use-staff-action';
import { formatLessonMoment } from '@iconicedu/web/lib/lessons/lesson-format';
import { BILLING_CARD } from './billing-ui';

export interface FamilyClassOffersApi {
  classOffers: (familyId: string) => Promise<FamilyClassOffersVM>;
  chooseClassOfferChild: (
    familyId: string,
    offerId: string,
    learnerProfileId: string,
  ) => Promise<ChooseClassOfferChildResultVM>;
  declineClassOffer: (
    familyId: string,
    offerId: string,
    reason?: string,
  ) => Promise<FamilyClassOfferVM>;
}

const ADD_CHILD_FINISHED = 'iconicedu:add-child-profile-finished';

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** Opens the existing add-child form (Settings → Family), as Book a class does. */
function openAddChild() {
  window.dispatchEvent(
    new CustomEvent('iconicedu:open-user-settings', {
      detail: { tab: 'family', action: 'add-child' },
    }),
  );
}

/**
 * ADR-032 §7: a tutor offered a new weekly class, for a brother or sister. The family
 * chooses which child it's for, or adds them first, and finishes in Book a class with
 * the usual price and payment. The tutor never sees the family's other children.
 */
export function FamilyClassOffers({
  api,
  familyId,
  openBooking,
}: {
  api: FamilyClassOffersApi;
  familyId: string;
  /** Book a class, opened on the booking the offer became. */
  openBooking: (holdId: string) => void;
}) {
  const [offers, setOffers] = React.useState<FamilyClassOfferVM[]>([]);
  const [failed, setFailed] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      const result = await api.classOffers(familyId);
      setOffers(
        result.offers.filter(
          (offer) => offer.canAnswer || (offer.status === 'chosen' && offer.holdId),
        ),
      );
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [api, familyId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  if (failed)
    return (
      <Card className={BILLING_CARD}>
        <CardContent className="flex items-center justify-between gap-4 py-6 text-sm">
          <span className="text-destructive">Could not load the tutor’s offers.</span>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            Try again
          </Button>
        </CardContent>
      </Card>
    );
  if (!offers.length) return null;
  return (
    <section className="flex flex-col gap-4" aria-label="New classes offered">
      {offers.map((offer) => (
        <OfferCard
          key={offer.offerId}
          offer={offer}
          resume={() => offer.holdId && openBooking(offer.holdId)}
          choose={async (learnerProfileId) => {
            const result = await api.chooseClassOfferChild(
              familyId,
              offer.offerId,
              learnerProfileId,
            );
            openBooking(result.holdId);
          }}
          decline={async () => {
            await api.declineClassOffer(familyId, offer.offerId);
            await load();
          }}
          reload={load}
        />
      ))}
    </section>
  );
}

function OfferCard({
  offer,
  resume,
  choose,
  decline,
  reload,
}: {
  offer: FamilyClassOfferVM;
  /** The family already chose a child: back to that booking. */
  resume: () => void;
  choose: (learnerProfileId: string) => Promise<void>;
  decline: () => Promise<void>;
  reload: () => Promise<void>;
}) {
  const available = offer.children.filter((child) => !child.unavailable);
  const [learnerId, setLearnerId] = React.useState(
    available.length === 1 ? available[0]!.learnerProfileId : '',
  );
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const waitingForChild = React.useRef(false);

  const book = React.useCallback(
    async (id: string) => {
      setBusy(true);
      setError(null);
      try {
        await choose(id);
      } catch (cause) {
        setError(errorMessage(cause, 'Could not start the booking.'));
        await reload();
      } finally {
        setBusy(false);
      }
    },
    [choose, reload],
  );

  // A child added from this card is chosen for it straight away.
  React.useEffect(() => {
    const finished = (event: Event) => {
      if (!waitingForChild.current) return;
      waitingForChild.current = false;
      const added = (event as CustomEvent<{ learnerProfileId?: string | null }>).detail
        ?.learnerProfileId;
      if (added) void book(added);
    };
    window.addEventListener(ADD_CHILD_FINISHED, finished);
    return () => window.removeEventListener(ADD_CHILD_FINISHED, finished);
  }, [book]);

  const chosenName = offer.children.find(
    (child) => child.learnerProfileId === learnerId,
  )?.displayName;
  const title = `${offer.tutorName ?? 'Your tutor'} offered a new ${
    offer.subjectName ?? 'weekly'
  } class`;

  if (offer.status === 'chosen' && offer.holdId)
    return (
      <Card className={BILLING_CARD}>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>
            You started booking it for {offer.learnerName ?? 'your child'}. Finish to see
            the price and pay.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button onClick={resume}>Finish booking</Button>
        </CardContent>
      </Card>
    );

  return (
    <Card className={BILLING_CARD}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>
          Weekly from {formatLessonMoment(offer.firstLessonAt)}, {offer.durationMinutes}{' '}
          minutes
          {offer.gradeLabel ? ` · ${offer.gradeLabel}` : ''}. Held for you until{' '}
          {formatLessonMoment(offer.expiresAt)}.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {offer.note ? <p className="italic">“{offer.note}”</p> : null}
        <p className="text-muted-foreground">{COPY.familyIntro}</p>
        <fieldset className="flex flex-col gap-2" disabled={busy}>
          <legend className="mb-1 font-medium">
            Who is it for?
            {offer.childNameHint ? (
              <span className="font-normal text-muted-foreground">
                {' '}
                (the tutor was told “{offer.childNameHint}”)
              </span>
            ) : null}
          </legend>
          {offer.children.map((child) => (
            <label
              key={child.learnerProfileId}
              className="flex items-center gap-2 aria-disabled:opacity-60"
              aria-disabled={child.unavailable ? true : undefined}
            >
              <input
                type="radio"
                name={`offer-${offer.offerId}`}
                className="size-4"
                value={child.learnerProfileId}
                checked={learnerId === child.learnerProfileId}
                disabled={!!child.unavailable}
                onChange={() => setLearnerId(child.learnerProfileId)}
              />
              <span>
                {child.displayName}
                {child.gradeLabel ? ` · ${child.gradeLabel}` : ''}
                {child.unavailable ? (
                  <span className="text-muted-foreground">
                    {' '}
                    ·{' '}
                    {child.unavailable === 'has_class'
                      ? COPY.hasClass
                      : COPY.gradeRequired}
                  </span>
                ) : null}
              </span>
            </label>
          ))}
          <Button
            type="button"
            variant="outline"
            className="self-start"
            onClick={() => {
              waitingForChild.current = true;
              openAddChild();
            }}
          >
            <UserPlus className="size-4" />
            Add a child
          </Button>
        </fieldset>
        <ActionStatus error={error ?? ''} notice="" />
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || !learnerId} onClick={() => void book(learnerId)}>
            {chosenName ? `Book for ${chosenName}` : 'Choose a child'}
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await decline();
              } catch (cause) {
                setError(errorMessage(cause, 'Could not decline.'));
              } finally {
                setBusy(false);
              }
            }}
          >
            Not now
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
