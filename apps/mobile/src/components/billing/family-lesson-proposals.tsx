import React, { useState } from 'react';
import { Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LESSON_PROPOSAL_COPY as COPY,
  lessonProposalToPay,
  type CheckoutStartVM,
  type FamilyLessonProposalVM,
} from '@iconicedu/shared-types';
import { ApiError } from '@/lib/api/http-client';
import {
  acceptLessonProposal,
  declineLessonProposal,
  fetchFamilyLessonProposals,
} from '@/lib/api/lesson-proposals';
import { formatMinor } from '@/lib/billing/billing-format';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';

type Styles = ReturnType<typeof makeBillingStyles>;

function lessons(count: number) {
  return `${count} extra ${count === 1 ? 'lesson' : 'lessons'}`;
}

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
 * ADR-032 §3 on mobile: extra lessons the tutor proposed. The family accepts all or
 * some, or declines; what credit doesn't cover is paid on the pay page first.
 */
export function FamilyLessonProposals({
  orgId,
  familyId,
  returnPath,
  pay,
  refreshBilling,
  s,
}: {
  orgId: string;
  familyId: string;
  returnPath: string;
  /** Opens the payment page and waits for it; the caller refreshes billing. */
  pay: (start: CheckoutStartVM) => Promise<void>;
  refreshBilling: () => Promise<unknown>;
  s: Styles;
}) {
  const key = ['lesson-proposals', orgId, familyId];
  const proposals = useQuery({
    queryKey: key,
    queryFn: () => fetchFamilyLessonProposals(orgId, familyId),
  });
  const queryClient = useQueryClient();
  const waiting = (proposals.data?.proposals ?? []).filter((row) => row.canAnswer);
  if (!waiting.length) return null;
  const reload = async () => {
    await queryClient.invalidateQueries({ queryKey: key });
    await refreshBilling();
  };
  return (
    <>
      <Text style={s.sectionLabel}>Extra lessons proposed</Text>
      {waiting.map((proposal) => (
        <ProposalCard
          key={proposal.proposalId}
          proposal={proposal}
          accept={async (timeIds) => {
            const result = await acceptLessonProposal(
              orgId,
              familyId,
              proposal.proposalId,
              {
                timeIds,
                returnPath,
                ui: 'in_page',
              },
            );
            if (result.outcome === 'payment_required') await pay(result.checkout);
            await reload();
            return result.outcome;
          }}
          decline={async (reason) => {
            await declineLessonProposal(orgId, familyId, proposal.proposalId, reason);
            await reload();
          }}
          s={s}
        />
      ))}
    </>
  );
}

function ProposalCard({
  proposal,
  accept,
  decline,
  s,
}: {
  proposal: FamilyLessonProposalVM;
  accept: (timeIds: string[]) => Promise<'booked' | 'payment_required'>;
  decline: (reason?: string) => Promise<void>;
  s: Styles;
}) {
  const paying = proposal.status === 'awaiting_payment';
  const open = proposal.times.filter((time) =>
    paying ? time.status === 'chosen' : time.status === 'proposed',
  );
  const [chosen, setChosen] = useState(() => open.map((time) => time.timeId));
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');

  const picked = open.filter((time) => chosen.includes(time.timeId));
  const { totalMinor, todayMinor } = lessonProposalToPay({
    times: picked,
    creditAvailableMinor: proposal.creditAvailableMinor,
    paymentOption: proposal.paymentOption,
    paysOnAcceptance: proposal.paysOnAcceptance,
  });
  const money = (minor: number) => formatMinor(minor, proposal.currency);

  const act = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setProblem('');
    setNotice('');
    try {
      await work();
    } catch (error) {
      setProblem(message(error, fallback));
    } finally {
      setBusy(false);
    }
  };

  const acceptLabel = paying
    ? `Pay ${money(todayMinor)}`
    : todayMinor > 0
      ? `Pay ${money(todayMinor)} and accept`
      : picked.length === open.length
        ? 'Accept'
        : `Accept ${lessons(picked.length)}`;

  return (
    <View style={s.card}>
      <Text style={s.title}>
        {proposal.tutorName ?? 'Your tutor'} proposed {lessons(open.length)}
      </Text>
      <Text style={s.muted}>
        {[proposal.classroomTitle, proposal.learnerName].filter(Boolean).join(' · ')}
        {paying
          ? ` · ${COPY.status.awaiting_payment}`
          : ` · Answer by ${when(proposal.expiresAt)}`}
      </Text>
      {proposal.note ? <Text style={s.body}>“{proposal.note}”</Text> : null}
      {open.map((time) => {
        const on = chosen.includes(time.timeId);
        const label = `${when(time.startAt)}${
          time.priceMinor != null ? ` · ${money(time.priceMinor)}` : ''
        }`;
        return (
          <TouchableOpacity
            key={time.timeId}
            accessibilityRole="checkbox"
            accessibilityLabel={label}
            accessibilityState={{ checked: on, disabled: busy || paying }}
            disabled={busy || paying}
            onPress={() =>
              setChosen((current) =>
                on
                  ? current.filter((id) => id !== time.timeId)
                  : [...current, time.timeId],
              )
            }
            style={[s.chip, on && s.chipSelected]}
          >
            <Text style={s.chipText}>{label}</Text>
          </TouchableOpacity>
        );
      })}
      {picked.length ? (
        <Text style={s.muted}>
          {todayMinor > 0
            ? `${money(totalMinor)} in all. ${
                totalMinor > todayMinor
                  ? `${money(totalMinor - todayMinor)} from your credit; `
                  : ''
              }${money(todayMinor)} to pay now. The lessons are booked once it’s paid.`
            : proposal.paymentOption === 'pay_after' && !proposal.paysOnAcceptance
              ? COPY.payAfterNote
              : COPY.creditNote}
        </Text>
      ) : null}
      {problem ? <Text style={s.error}>{problem}</Text> : null}
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={s.body}>
          {notice}
        </Text>
      ) : null}
      {declining ? (
        <>
          <TextInput
            accessibilityLabel="Why you’re declining"
            placeholder="A note for the tutor (optional)"
            value={reason}
            maxLength={500}
            onChangeText={setReason}
            style={s.input}
          />
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={() =>
              void act(() => decline(reason.trim() || undefined), 'Could not decline.')
            }
            style={[s.secondaryButton, busy && s.disabled]}
          >
            <Text style={s.secondaryButtonText}>Decline all</Text>
          </TouchableOpacity>
        </>
      ) : (
        <>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ disabled: busy || !picked.length }}
            disabled={busy || !picked.length}
            onPress={() =>
              void act(async () => {
                const outcome = await accept(picked.map((time) => time.timeId));
                if (outcome === 'booked')
                  setNotice(
                    `${lessons(picked.length)} booked. They’re on your calendar.`,
                  );
              }, 'Could not accept these lessons. Try again.')
            }
            style={[s.button, (busy || !picked.length) && s.disabled]}
          >
            <Text style={s.buttonText}>{acceptLabel}</Text>
          </TouchableOpacity>
          {paying ? null : (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={() => setDeclining(true)}
              style={[s.secondaryButton, busy && s.disabled]}
            >
              <Text style={s.secondaryButtonText}>Decline</Text>
            </TouchableOpacity>
          )}
        </>
      )}
    </View>
  );
}
