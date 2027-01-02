'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CLASS_OFFER_COPY as COPY,
  WAITING_CLASS_OFFER_STATUSES,
  type StaffClassOfferVM,
  type StaffClassOffersVM,
} from '@iconicedu/shared-types';
import { Badge, Button, Input } from '@iconicedu/ui-web';
import { ADMIN_LIST_CLASS } from '@iconicedu/web/components/admin/admin-table';
import { classOffersApi } from '@iconicedu/web/lib/api/class-offers';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { formatLessonMoment } from '@iconicedu/web/lib/lessons/lesson-format';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { LessonProposalsPanel } from './lesson-proposals-panel';
import { ActionStatus, useStaffAction } from './use-staff-action';

export interface ClassOffersPanelApi {
  list: () => Promise<StaffClassOffersVM>;
  approve: (offerId: string) => Promise<StaffClassOfferVM>;
  decline: (offerId: string, reason: string) => Promise<StaffClassOfferVM>;
}

/** Admin → Billing → Tutor offers: extra lessons and new classes tutors offered. */
export function TutorOffersPanel({ orgId }: { orgId: string }) {
  return (
    <div className="space-y-8">
      <ClassOffersPanel orgId={orgId} />
      <LessonProposalsPanel orgId={orgId} />
    </div>
  );
}

/**
 * ADR-032 §7: new weekly classes tutors offered families they teach. Where the academy
 * asks to approve first, staff approve (the family is then asked) or decline with a
 * reason for the tutor.
 */
export function ClassOffersPanel({
  orgId,
  api: injected,
}: {
  orgId: string;
  /** Test seam. */
  api?: ClassOffersPanelApi;
}) {
  const api = useMemo<ClassOffersPanelApi>(() => {
    if (injected) return injected;
    const http = () => createApiClient(createSupabaseBrowserClient());
    return {
      list: () => classOffersApi.staffList(http(), orgId),
      approve: (offerId) => classOffersApi.approve(http(), orgId, offerId),
      decline: (offerId, reason) =>
        classOffersApi.staffDecline(http(), orgId, offerId, reason),
    };
  }, [injected, orgId]);
  const [view, setView] = useState<StaffClassOffersVM>();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(() => api.list(), {
      fallback: 'Could not load class offers.',
      keepMessages: true,
    });
    if (result) setView(result);
  }, [api, run]);

  useEffect(() => {
    void load();
  }, [load]);

  const approve = async (offerId: string) => {
    const result = await run(() => api.approve(offerId), {
      fallback: 'Could not approve.',
      done: 'Approved. The family has been asked.',
    });
    if (result) await load();
  };

  const decline = async (offerId: string) => {
    const reason = (reasons[offerId] ?? '').trim();
    const result = await run(() => api.decline(offerId, reason), {
      fallback: 'Could not decline.',
      done: 'Declined. The tutor has been told why.',
    });
    if (result) await load();
  };

  const offers = view?.offers ?? [];
  const review = offers.filter((offer) => offer.status === 'awaiting_staff');
  const rest = offers.filter((offer) => offer.status !== 'awaiting_staff');

  return (
    <section className="space-y-4" aria-label="New class offers">
      <div>
        <h2 className="text-lg font-semibold">New class offers</h2>
        <p className="text-sm text-muted-foreground">
          Weekly classes tutors offered families they teach, for a brother or sister. Turn
          this on, and choose whether staff approve first, in Settings → Tutor options.
        </p>
      </div>
      <ActionStatus error={error} notice={notice} />
      {view && !offers.length ? (
        <p className="text-sm text-muted-foreground">No class offers yet.</p>
      ) : null}
      {review.length ? (
        <div className="space-y-2">
          <h3 className="text-base font-semibold">To approve</h3>
          <ul className={ADMIN_LIST_CLASS}>
            {review.map((offer) => (
              <li key={offer.offerId} className="space-y-3 p-4">
                <Summary offer={offer} />
                {view?.canReview ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy}
                      onClick={() => void approve(offer.offerId)}
                    >
                      Approve
                    </Button>
                    <Input
                      className="max-w-sm"
                      value={reasons[offer.offerId] ?? ''}
                      maxLength={500}
                      placeholder="Reason, for the tutor"
                      aria-label={`Reason for declining ${offer.tutorName ?? 'this'} offer`}
                      onChange={(event) =>
                        setReasons((current) => ({
                          ...current,
                          [offer.offerId]: event.target.value,
                        }))
                      }
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy || !(reasons[offer.offerId] ?? '').trim()}
                      onClick={() => void decline(offer.offerId)}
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
          <h3 className="text-base font-semibold">All class offers</h3>
          <ul className={ADMIN_LIST_CLASS}>
            {rest.map((offer) => (
              <li key={offer.offerId} className="p-4">
                <Summary offer={offer} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function Summary({ offer }: { offer: StaffClassOfferVM }) {
  const waiting = WAITING_CLASS_OFFER_STATUSES.includes(offer.status);
  return (
    <div className="space-y-1 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {offer.tutorName ?? 'Tutor'} →{' '}
          {[offer.familyName ?? 'Family', offer.learnerName].filter(Boolean).join(' · ')}
        </span>
        <Badge variant={waiting ? 'secondary' : 'outline'}>
          {COPY.status[offer.status]}
        </Badge>
      </div>
      <p className="text-muted-foreground">
        {[offer.subjectName ?? 'Class', offer.gradeLabel].filter(Boolean).join(' · ')} ·
        weekly from {formatLessonMoment(offer.firstLessonAt)}
        {waiting ? ` · expires ${formatLessonMoment(offer.expiresAt)}` : ''}
      </p>
      {offer.childNameHint ? (
        <p className="text-muted-foreground">For “{offer.childNameHint}”</p>
      ) : null}
      {offer.note ? <p className="italic">“{offer.note}”</p> : null}
      {offer.declineReason ? <p>Declined: {offer.declineReason}</p> : null}
    </div>
  );
}
