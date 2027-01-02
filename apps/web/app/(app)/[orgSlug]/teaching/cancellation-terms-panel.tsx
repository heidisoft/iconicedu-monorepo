'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  TUTOR_CANCELLATION_TERMS_COPY as COPY,
  type TutorCancellationTermsVM,
} from '@iconicedu/shared-types';
import { Plus, ScrollText } from 'lucide-react';
import { Button, Input, Label, Switch } from '@iconicedu/ui-web';
import type { TutorBookingApi } from '@iconicedu/web/lib/booking/tutor-booking.api';
import { useStaffAction } from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/use-staff-action';
import { AdminSubmitButton } from '@iconicedu/web/components/admin/admin-form';
import { CancellationTermsSkeleton } from './teaching-skeletons';
import {
  StatusBadge,
  TeachingActions,
  TeachingCard,
  TeachingDialog,
  TeachingStatus,
} from './teaching-ui';

/** ADR-020: the tutor proposes their cancellation terms; the academy approves them. */
export function CancellationTermsPanel({
  api,
}: {
  api: Pick<TutorBookingApi, 'cancellationTerms' | 'submitCancellationTerms'>;
}) {
  const [terms, setTerms] = useState<TutorCancellationTermsVM>();
  const [open, setOpen] = useState(false);
  const { busy, error, notice, run, clear } = useStaffAction();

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

  const submit = async (form: HTMLFormElement) => {
    const fields = new FormData(form);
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
    if (!result) return;
    setTerms(result);
    setOpen(false);
  };

  const start = terms?.pending ?? terms?.approved;
  return (
    <section className="space-y-4" aria-label={COPY.title}>
      {terms ? (
        <TeachingActions>
          <Button
            size="sm"
            onClick={() => {
              clear();
              setOpen(true);
            }}
          >
            <Plus aria-hidden />
            Propose new terms
          </Button>
        </TeachingActions>
      ) : null}
      <TeachingStatus error={open ? '' : error} notice={notice} />
      {terms ? (
        <TeachingCard icon={ScrollText} title="Your terms" className="px-5 py-1">
          <dl className="divide-y divide-border/60 text-sm">
            <TermsRow badge={<StatusBadge tone="done">In force</StatusBadge>}>
              {terms.approved ? COPY.describe(terms.approved) : COPY.academyDefault}
            </TermsRow>
            {terms.pending ? (
              <TermsRow
                badge={<StatusBadge tone="waiting">Waiting for the academy</StatusBadge>}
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
      ) : error ? null : (
        <CancellationTermsSkeleton />
      )}
      <TeachingDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Propose new terms"
        description="The academy approves your terms before they apply."
        busy={busy}
        error={error}
        onSubmit={(form) => void submit(form)}
        submit={<AdminSubmitButton pending={busy}>Send for approval</AdminSubmitButton>}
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
          <p id="cancellation-allowance-help" className="text-sm text-muted-foreground">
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
          <p id="cancellation-late-moves-help" className="text-sm text-muted-foreground">
            {COPY.lateMovesHelp}
          </p>
        </div>
      </TeachingDialog>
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
