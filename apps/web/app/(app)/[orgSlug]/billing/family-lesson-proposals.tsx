'use client';

import * as React from 'react';
import {
  LESSON_PROPOSAL_COPY as COPY,
  lessonProposalToPay,
  type AcceptLessonProposalResultVM,
  type FamilyLessonProposalVM,
  type FamilyLessonProposalsVM,
} from '@iconicedu/shared-types';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
} from '@iconicedu/ui-web';
import { ActionStatus } from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/use-staff-action';
import { useLessonTimeZone } from '@iconicedu/web/components/lessons/lesson-timezone';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import { formatLessonMoment } from '@iconicedu/web/lib/lessons/lesson-format';
import { BILLING_CARD } from './billing-ui';

export interface FamilyLessonProposalsApi {
  lessonProposals: (familyId: string) => Promise<FamilyLessonProposalsVM>;
  acceptLessonProposal: (
    familyId: string,
    proposalId: string,
    input: { timeIds: string[]; returnPath: string; ui?: 'in_page' | 'hosted' },
  ) => Promise<AcceptLessonProposalResultVM>;
  declineLessonProposal: (
    familyId: string,
    proposalId: string,
    reason?: string,
  ) => Promise<FamilyLessonProposalVM>;
}

function lessons(count: number) {
  return `${count} extra ${count === 1 ? 'lesson' : 'lessons'}`;
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * ADR-032 §3: extra lessons the tutor proposed. The family accepts all or some, or
 * declines; with lesson credit (or when the academy asks), what credit doesn't cover is
 * paid first, and the lessons are booked once it's paid (DEC-02, DEC-03).
 */
export function FamilyLessonProposals({
  api,
  familyId,
  returnPath,
  pay,
  refreshBilling,
}: {
  api: FamilyLessonProposalsApi;
  familyId: string;
  returnPath: string;
  /** Opens the payment the API started; `hosted` asks again for Stripe's own page. */
  pay: (
    result: Extract<AcceptLessonProposalResultVM, { outcome: 'payment_required' }>,
    hosted: () => Promise<AcceptLessonProposalResultVM>,
  ) => void;
  refreshBilling: () => Promise<void>;
}) {
  const [proposals, setProposals] = React.useState<FamilyLessonProposalVM[]>([]);
  const [failed, setFailed] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      const result = await api.lessonProposals(familyId);
      setProposals(result.proposals.filter((proposal) => proposal.canAnswer));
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
          <span className="text-destructive">Could not load the tutor’s proposals.</span>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            Try again
          </Button>
        </CardContent>
      </Card>
    );
  if (!proposals.length) return null;
  return (
    <section className="flex flex-col gap-4" aria-label="Extra lessons proposed">
      {proposals.map((proposal) => (
        <ProposalCard
          key={proposal.proposalId}
          proposal={proposal}
          answer={{
            accept: async (timeIds, ui) => {
              const result = await api.acceptLessonProposal(
                familyId,
                proposal.proposalId,
                { timeIds, returnPath, ui },
              );
              if (result.outcome === 'payment_required')
                pay(result, () =>
                  api.acceptLessonProposal(familyId, proposal.proposalId, {
                    timeIds,
                    returnPath,
                    ui: 'hosted',
                  }),
                );
              else {
                await load();
                await refreshBilling();
              }
              return result;
            },
            decline: async (reason) => {
              await api.declineLessonProposal(familyId, proposal.proposalId, reason);
              await load();
            },
          }}
        />
      ))}
    </section>
  );
}

function ProposalCard({
  proposal,
  answer,
}: {
  proposal: FamilyLessonProposalVM;
  answer: {
    accept: (
      timeIds: string[],
      ui: 'in_page' | 'hosted',
    ) => Promise<AcceptLessonProposalResultVM>;
    decline: (reason?: string) => Promise<void>;
  };
}) {
  const timeZone = useLessonTimeZone();
  const paying = proposal.status === 'awaiting_payment';
  const open = proposal.times.filter((time) =>
    paying ? time.status === 'chosen' : time.status === 'proposed',
  );
  const [chosen, setChosen] = React.useState<string[]>(() =>
    open.map((time) => time.timeId),
  );
  const [declining, setDeclining] = React.useState(false);
  const [reason, setReason] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [notice, setNotice] = React.useState('');

  const picked = open.filter((time) => chosen.includes(time.timeId));
  const { totalMinor, todayMinor } = lessonProposalToPay({
    times: picked,
    creditAvailableMinor: proposal.creditAvailableMinor,
    paymentOption: proposal.paymentOption,
    paysOnAcceptance: proposal.paysOnAcceptance,
  });
  const money = (minor: number) => formatMinor(minor, proposal.currency);
  const who = proposal.tutorName ?? 'Your tutor';
  const forWhom = [proposal.classroomTitle, proposal.learnerName]
    .filter(Boolean)
    .join(' · ');

  const act = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
    } catch (caught) {
      setError(errorMessage(caught, fallback));
    } finally {
      setBusy(false);
    }
  };

  const accept = () =>
    act(async () => {
      const result = await answer.accept(
        picked.map((time) => time.timeId),
        'in_page',
      );
      if (result.outcome === 'booked')
        setNotice(`${lessons(picked.length)} booked. They’re on your calendar.`);
    }, 'Could not accept these lessons. Try again.');

  const decline = () =>
    act(
      () => answer.decline(reason.trim() || undefined),
      'Could not decline. Try again.',
    );

  const toggle = (timeId: string, on: boolean) =>
    setChosen((current) =>
      on ? [...current, timeId] : current.filter((id) => id !== timeId),
    );

  const acceptLabel = paying
    ? `Pay ${money(todayMinor)}`
    : todayMinor > 0
      ? `Pay ${money(todayMinor)} and accept`
      : picked.length === open.length
        ? 'Accept'
        : `Accept ${lessons(picked.length)}`;

  return (
    <Card className={BILLING_CARD}>
      <CardHeader>
        <CardTitle className="text-base">
          {who} proposed {lessons(open.length)}
        </CardTitle>
        <CardDescription>
          {forWhom ? `${forWhom}. ` : ''}
          {paying
            ? COPY.status.awaiting_payment
            : `Answer by ${formatLessonMoment(proposal.expiresAt, new Date(), timeZone)}.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {proposal.note ? (
          <blockquote className="border-l-2 pl-3 text-sm italic">
            {proposal.note}
          </blockquote>
        ) : null}
        <ul className="flex flex-col gap-2" aria-label="Proposed lessons">
          {open.map((time) => {
            const label = formatLessonMoment(time.startAt, new Date(), timeZone);
            return (
              <li key={time.timeId} className="flex items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4"
                    checked={chosen.includes(time.timeId)}
                    disabled={busy || paying}
                    onChange={(event) => toggle(time.timeId, event.target.checked)}
                  />
                  {label}
                </label>
                {time.priceMinor != null ? (
                  <span className="text-sm text-muted-foreground">
                    {money(time.priceMinor)}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
        {picked.length ? (
          <p className="text-sm text-muted-foreground">
            {todayMinor > 0
              ? `${money(totalMinor)} in all. ${
                  totalMinor > todayMinor
                    ? `${money(totalMinor - todayMinor)} from your credit; `
                    : ''
                }${money(todayMinor)} to pay now. The lessons are booked once it’s paid.`
              : proposal.paymentOption === 'pay_after' && !proposal.paysOnAcceptance
                ? COPY.payAfterNote
                : COPY.creditNote}
          </p>
        ) : null}
        <ActionStatus error={error} notice={notice} />
        {declining ? (
          <div className="flex flex-col gap-2">
            <Input
              value={reason}
              maxLength={500}
              placeholder="A note for the tutor (optional)"
              aria-label="Why you’re declining"
              onChange={(event) => setReason(event.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="destructive"
                disabled={busy}
                onClick={() => void decline()}
              >
                Decline all
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => setDeclining(false)}
              >
                Back
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={busy || !picked.length}
              onClick={() => void accept()}
            >
              {acceptLabel}
            </Button>
            {paying ? null : (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setDeclining(true)}
              >
                Decline
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
