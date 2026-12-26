import React, { useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CLASS_OFFER_COPY as COPY,
  type FamilyClassOfferVM,
} from '@iconicedu/shared-types';
import { ApiError } from '@/lib/api/http-client';
import {
  chooseClassOfferChild,
  declineClassOffer,
  fetchFamilyClassOffers,
} from '@/lib/api/class-offers';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { AddChildSheet } from './add-child-sheet';

type Styles = ReturnType<typeof makeBillingStyles>;

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function message(error: unknown, fallback: string) {
  return error instanceof ApiError && error.status < 500 && error.message
    ? error.message
    : fallback;
}

/**
 * ADR-032 §7 on mobile: a new weekly class a tutor offered, for a brother or sister.
 * The family chooses which child, or adds them here, and finishes in Book a class.
 */
export function FamilyClassOffers({
  orgId,
  familyId,
  openBooking,
  s,
}: {
  orgId: string;
  familyId: string;
  /** Book a class, opened on the booking the offer became. */
  openBooking: (holdId: string) => void;
  s: Styles;
}) {
  const key = ['class-offers', orgId, familyId];
  const offers = useQuery({
    queryKey: key,
    queryFn: () => fetchFamilyClassOffers(orgId, familyId),
  });
  const queryClient = useQueryClient();
  const open = (offers.data?.offers ?? []).filter(
    (offer) => offer.canAnswer || (offer.status === 'chosen' && offer.holdId),
  );
  if (!open.length) return null;
  const reload = () => queryClient.invalidateQueries({ queryKey: key });
  return (
    <>
      <Text style={s.sectionLabel}>New classes offered</Text>
      {open.map((offer) => (
        <OfferCard
          key={offer.offerId}
          offer={offer}
          resume={() => offer.holdId && openBooking(offer.holdId)}
          choose={async (learnerProfileId) => {
            const result = await chooseClassOfferChild(
              orgId,
              familyId,
              offer.offerId,
              learnerProfileId,
            );
            await reload();
            openBooking(result.holdId);
          }}
          decline={async () => {
            await declineClassOffer(orgId, familyId, offer.offerId);
            await reload();
          }}
          s={s}
        />
      ))}
    </>
  );
}

function OfferCard({
  offer,
  resume,
  choose,
  decline,
  s,
}: {
  offer: FamilyClassOfferVM;
  resume: () => void;
  choose: (learnerProfileId: string) => Promise<void>;
  decline: () => Promise<void>;
  s: Styles;
}) {
  const available = offer.children.filter((child) => !child.unavailable);
  const [learnerId, setLearnerId] = useState(
    available.length === 1 ? available[0]!.learnerProfileId : '',
  );
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const title = `${offer.tutorName ?? 'Your tutor'} offered a new ${
    offer.subjectName ?? 'weekly'
  } class`;

  const act = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setProblem('');
    try {
      await work();
    } catch (error) {
      setProblem(message(error, fallback));
    } finally {
      setBusy(false);
    }
  };

  if (offer.status === 'chosen')
    return (
      <View style={s.card}>
        <Text style={s.title}>{title}</Text>
        <Text style={s.muted}>
          You started booking it for {offer.learnerName ?? 'your child'}. Finish to see
          the price and pay.
        </Text>
        <TouchableOpacity accessibilityRole="button" onPress={resume} style={s.button}>
          <Text style={s.buttonText}>Finish booking</Text>
        </TouchableOpacity>
      </View>
    );

  const chosenName = offer.children.find(
    (child) => child.learnerProfileId === learnerId,
  )?.displayName;
  return (
    <View style={s.card}>
      <Text style={s.title}>{title}</Text>
      <Text style={s.muted}>
        Weekly from {when(offer.firstLessonAt)}, {offer.durationMinutes} minutes
        {offer.gradeLabel ? ` · ${offer.gradeLabel}` : ''}. Held until{' '}
        {when(offer.expiresAt)}.
      </Text>
      {offer.note ? <Text style={s.body}>“{offer.note}”</Text> : null}
      <Text style={s.body}>{COPY.familyIntro}</Text>
      <Text style={s.muted}>
        Who is it for?
        {offer.childNameHint ? ` (the tutor was told “${offer.childNameHint}”)` : ''}
      </Text>
      {offer.children.map((child) => {
        const on = child.learnerProfileId === learnerId;
        const off = busy || !!child.unavailable;
        const reason =
          child.unavailable === 'has_class'
            ? ` · ${COPY.hasClass}`
            : child.unavailable === 'grade_required'
              ? ` · ${COPY.gradeRequired}`
              : '';
        return (
          <TouchableOpacity
            key={child.learnerProfileId}
            accessibilityRole="radio"
            accessibilityLabel={`${child.displayName}${reason}`}
            accessibilityState={{ checked: on, disabled: off }}
            disabled={off}
            onPress={() => setLearnerId(child.learnerProfileId)}
            style={[s.chip, on && s.chipSelected, off && s.disabled]}
          >
            <Text style={s.chipText}>
              {child.displayName}
              {child.gradeLabel ? ` · ${child.gradeLabel}` : ''}
              {reason}
            </Text>
          </TouchableOpacity>
        );
      })}
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={() => setAdding(true)}
      >
        <Text style={s.secondaryButtonText}>+ Add a child</Text>
      </TouchableOpacity>
      {problem ? <Text style={s.error}>{problem}</Text> : null}
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityState={{ disabled: busy || !learnerId }}
        disabled={busy || !learnerId}
        onPress={() =>
          void act(() => choose(learnerId), 'Could not start the booking. Try again.')
        }
        style={[s.button, (busy || !learnerId) && s.disabled]}
      >
        <Text style={s.buttonText}>
          {chosenName ? `Book for ${chosenName}` : 'Choose a child'}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={() => void act(decline, 'Could not decline.')}
      >
        <Text style={s.secondaryButtonText}>Not now</Text>
      </TouchableOpacity>
      <AddChildSheet
        visible={adding}
        onClose={() => setAdding(false)}
        onCreated={(child) => {
          setAdding(false);
          void act(
            () => choose(child.learnerProfileId),
            'Could not start the booking. Try again.',
          );
        }}
      />
    </View>
  );
}
