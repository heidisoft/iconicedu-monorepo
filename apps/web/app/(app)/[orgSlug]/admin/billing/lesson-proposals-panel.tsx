'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  LESSON_PROPOSAL_COPY as COPY,
  WAITING_PROPOSAL_STATUSES,
  type LessonProposalVM,
  type StaffLessonProposalsVM,
} from '@iconicedu/shared-types';
import { Badge, Button, Input } from '@iconicedu/ui-web';
import { ADMIN_LIST_CLASS } from '@iconicedu/web/components/admin/admin-table';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { lessonProposalsApi } from '@iconicedu/web/lib/api/lesson-proposals';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import { formatLessonMoment } from '@iconicedu/web/lib/lessons/lesson-format';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { ActionStatus, useStaffAction } from './use-staff-action';

export interface LessonProposalsPanelApi {
  list: () => Promise<StaffLessonProposalsVM>;
  approve: (proposalId: string) => Promise<LessonProposalVM>;
  decline: (proposalId: string, reason: string) => Promise<LessonProposalVM>;
}

/**
 * ADR-032 §3: extra lessons tutors proposed. Where the academy asks to approve first,
 * staff approve (the family is then asked) or decline with a reason for the tutor.
 * Everything else is listed so staff can see what's waiting.
 */
export function LessonProposalsPanel({
  orgId,
  api: injected,
}: {
  orgId: string;
  /** Test seam. */
  api?: LessonProposalsPanelApi;
}) {
  const api = useMemo<LessonProposalsPanelApi>(() => {
    if (injected) return injected;
    const http = () => createApiClient(createSupabaseBrowserClient());
    return {
      list: () => lessonProposalsApi.staffList(http(), orgId),
      approve: (proposalId) => lessonProposalsApi.approve(http(), orgId, proposalId),
      decline: (proposalId, reason) =>
        lessonProposalsApi.staffDecline(http(), orgId, proposalId, reason),
    };
  }, [injected, orgId]);
  const [view, setView] = useState<StaffLessonProposalsVM>();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(() => api.list(), {
      fallback: 'Could not load proposals.',
      keepMessages: true,
    });
    if (result) setView(result);
  }, [api, run]);

  useEffect(() => {
    void load();
  }, [load]);

  const approve = async (proposalId: string) => {
    const result = await run(() => api.approve(proposalId), {
      fallback: 'Could not approve.',
      done: 'Approved. The family has been asked.',
    });
    if (result) await load();
  };

  const decline = async (proposalId: string) => {
    const reason = (reasons[proposalId] ?? '').trim();
    const result = await run(() => api.decline(proposalId, reason), {
      fallback: 'Could not decline.',
      done: 'Declined. The tutor has been told why.',
    });
    if (result) await load();
  };

  const proposals = view?.proposals ?? [];
  const review = proposals.filter((proposal) => proposal.status === 'awaiting_staff');
  const rest = proposals.filter((proposal) => proposal.status !== 'awaiting_staff');

  return (
    <section className="space-y-4" aria-label="Extra lesson proposals">
      <div>
        <h2 className="text-lg font-semibold">Extra lesson proposals</h2>
        <p className="text-sm text-muted-foreground">
          One-off lessons tutors offered families. Turn this on, and choose whether staff
          approve first, in Settings → Tutor options.
        </p>
      </div>
      <ActionStatus error={error} notice={notice} />
      {view && !proposals.length ? (
        <p className="text-sm text-muted-foreground">No proposals yet.</p>
      ) : null}
      {review.length ? (
        <div className="space-y-2">
          <h3 className="text-base font-semibold">To approve</h3>
          <ul className={ADMIN_LIST_CLASS}>
            {review.map((proposal) => (
              <li key={proposal.proposalId} className="space-y-3 p-4">
                <Summary proposal={proposal} />
                {view?.canReview ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy}
                      onClick={() => void approve(proposal.proposalId)}
                    >
                      Approve
                    </Button>
                    <Input
                      className="max-w-sm"
                      value={reasons[proposal.proposalId] ?? ''}
                      maxLength={500}
                      placeholder="Reason, for the tutor"
                      aria-label={`Reason for declining ${proposal.tutorName ?? 'this'} proposal`}
                      onChange={(event) =>
                        setReasons((current) => ({
                          ...current,
                          [proposal.proposalId]: event.target.value,
                        }))
                      }
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy || !(reasons[proposal.proposalId] ?? '').trim()}
                      onClick={() => void decline(proposal.proposalId)}
                    >
                      Decline
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {rest.length ? (
        <div className="space-y-2">
          <h3 className="text-base font-semibold">All proposals</h3>
          <ul className={ADMIN_LIST_CLASS}>
            {rest.map((proposal) => (
              <li key={proposal.proposalId} className="p-4">
                <Summary proposal={proposal} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function Summary({
  proposal,
}: {
  proposal: StaffLessonProposalsVM['proposals'][number];
}) {
  const waiting = WAITING_PROPOSAL_STATUSES.includes(proposal.status);
  return (
    <div className="space-y-1 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {proposal.tutorName ?? 'Tutor'} →{' '}
          {[proposal.familyName ?? 'Family', proposal.learnerName]
            .filter(Boolean)
            .join(' · ')}
        </span>
        <Badge variant={waiting ? 'secondary' : 'outline'}>
          {COPY.status[proposal.status]}
        </Badge>
      </div>
      <p className="text-muted-foreground">
        {proposal.classroomTitle ?? 'Class'}
        {waiting ? ` · expires ${formatLessonMoment(proposal.expiresAt)}` : ''}
      </p>
      <ul className="text-muted-foreground">
        {proposal.times.map((time) => (
          <li key={time.timeId}>
            {formatLessonMoment(time.startAt)}
            {time.priceMinor != null
              ? ` · ${formatMinor(time.priceMinor, proposal.currency)}`
              : ''}
            {time.status === 'booked' ? ' · booked' : ''}
          </li>
        ))}
      </ul>
      {proposal.note ? <p className="italic">“{proposal.note}”</p> : null}
      {proposal.declineReason ? <p>Declined: {proposal.declineReason}</p> : null}
    </div>
  );
}
