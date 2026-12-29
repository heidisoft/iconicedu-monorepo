'use client';

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  TUTOR_CANCELLATION_TERMS_COPY as COPY,
  type TutorCancellationTermsVM,
} from '@iconicedu/shared-types';
import { ScrollText, SlidersHorizontal } from 'lucide-react';
import { Button, Input, Label, Switch } from '@iconicedu/ui-web';
import type { TutorBookingApi } from '@iconicedu/web/lib/booking/tutor-booking.api';
import { useStaffAction } from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/use-staff-action';
import { CancellationTermsSkeleton } from './teaching-skeletons';
import {
  StatusBadge,
  TeachingCard,
  TeachingColumns,
  TeachingStatus,
} from './teaching-ui';

/** ADR-020: the tutor proposes their cancellation terms; the academy approves them. */
export function CancellationTermsPanel({
  api,
}: {
  api: Pick<TutorBookingApi, 'cancellationTerms' | 'submitCancellationTerms'>;
}) {
  const [terms, setTerms] = useState<TutorCancellationTermsVM>();
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(() => api.cancellationTerms(), {
      fallback: 'Could not load your cancellation terms.',
      keepMessages: true,
    });
    if (result) setTerms(result);
  }, [api, run]);

  useEffect(() => {
    void load();
  }, [load]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const result = await run(
      () =>
        api.submitCancellationTerms({
          lateCancelAllowancePerMonth: Number(fields.get('allowance')),
          lateMovesCount: fields.get('lateMoves') === 'on',
        }),
      {
        fallback: 'Could not send your cancellation terms.',
        done: 'Sent to the academy for approval.',
      },
    );
    if (result) setTerms(result);
  };

  const start = terms?.pending ?? terms?.approved;
  return (
    <section className="space-y-4" aria-label={COPY.title}>
      <TeachingStatus error={error} notice={notice} />
      {terms ? (
        <TeachingColumns
          main={
            <TeachingCard icon={SlidersHorizontal} title="Propose your terms">
              <form
                // Fresh defaults after each save.
                key={terms.pending?.submittedAt ?? terms.approved?.since ?? 'new'}
                className="space-y-6"
                onSubmit={(event) => void submit(event)}
              >
                <div className="space-y-1">
                  <Label htmlFor="cancellation-allowance">{COPY.allowance}</Label>
                  <Input
                    id="cancellation-allowance"
                    name="allowance"
                    type="number"
                    required
                    min={0}
                    max={10}
                    step={1}
                    className="w-24"
                    defaultValue={start?.lateCancelAllowancePerMonth ?? 0}
                    aria-describedby="cancellation-allowance-help"
                  />
                  <p
                    id="cancellation-allowance-help"
                    className="text-sm text-muted-foreground"
                  >
                    {COPY.allowanceHelp}
                  </p>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Switch
                      id="cancellation-late-moves"
                      name="lateMoves"
                      defaultChecked={start?.lateMovesCount ?? false}
                      aria-describedby="cancellation-late-moves-help"
                    />
                    <Label htmlFor="cancellation-late-moves">{COPY.lateMoves}</Label>
                  </div>
                  <p
                    id="cancellation-late-moves-help"
                    className="text-sm text-muted-foreground"
                  >
                    {COPY.lateMovesHelp}
                  </p>
                </div>
                <Button type="submit" disabled={busy}>
                  Send for approval
                </Button>
              </form>
            </TeachingCard>
          }
          side={
            <TeachingCard icon={ScrollText} title="Your terms" className="px-5 py-1">
              <dl className="divide-y divide-border/60 text-sm">
                <TermsRow badge={<StatusBadge tone="done">In force</StatusBadge>}>
                  {terms.approved ? COPY.describe(terms.approved) : COPY.academyDefault}
                </TermsRow>
                {terms.pending ? (
                  <TermsRow
                    badge={
                      <StatusBadge tone="waiting">Waiting for the academy</StatusBadge>
                    }
                  >
                    {COPY.describe(terms.pending)}
                  </TermsRow>
                ) : null}
                {terms.declined ? (
                  <TermsRow badge={<StatusBadge tone="closed">Not approved</StatusBadge>}>
                    {COPY.describe(terms.declined)} Reason: {terms.declined.reason}
                  </TermsRow>
                ) : null}
              </dl>
            </TeachingCard>
          }
        />
      ) : error ? null : (
        <CancellationTermsSkeleton />
      )}
    </section>
  );
}

function TermsRow({ badge, children }: { badge: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-2 py-4">
      <dt>{badge}</dt>
      <dd>{children}</dd>
    </div>
  );
}
