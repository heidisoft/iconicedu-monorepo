'use client';

import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import {
  AdminEmptyState,
  AdminTableCard,
} from '@iconicedu/web/components/admin/admin-table-card';
import { AdminTableRowsSkeleton } from '@iconicedu/web/components/admin/admin-skeletons';
import { AdminEditorPanel } from '@iconicedu/web/components/admin/admin-editor-tabs';

import { useState, useId, type FormEvent } from 'react';
import type {
  BookingHoldVM,
  WeeklySlotSearchVM,
  WeeklySlotVM,
} from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iconicedu/ui-web';
import {
  AdminField,
  AdminNativeSelect,
  AdminSubmitButton,
  adminFieldRowClass,
} from '@iconicedu/web/components/admin/admin-form';
import {
  LookupSelect,
  lookupOptions,
  useBillingLookups,
} from '@iconicedu/web/components/admin/lookup-select';
import { timezoneOptionsWith } from '@iconicedu/web/components/admin/option-lists';
import {
  operationKey,
  type BillingOperationsApi,
} from '@iconicedu/web/lib/billing/billing-operations.api';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import {
  lessonDateLabel,
  searchStartOf,
  weeklyLabel,
} from '@iconicedu/web/lib/booking/booking.api';
import { ActionStatus, useStaffAction } from './use-staff-action';

type Search = {
  billingFamilyId: string;
  learnerProfileId: string;
  subjectId: string;
  displayTimezone: string;
};

const COLUMNS = 5;

const HOLD_STATUS_LABELS: Record<string, string> = {
  held: 'Held',
  confirmed: 'Booked',
  released: 'Released',
  expired: 'Expired',
};

function slotKey(slot: { tutor: { profileId: string }; lessons: { startAt: string }[] }) {
  return `${slot.tutor.profileId}:${slot.lessons[0]?.startAt ?? ''}`;
}

function field(event: FormEvent<HTMLFormElement>, name: string) {
  return String(new FormData(event.currentTarget).get(name) ?? '').trim();
}

/**
 * TASK-033: staff book on a family's behalf (for example during a phone call).
 * Staff hold a time, then either send the family a link to pay, or record the
 * guardian's agreement to the pay-after terms. Card details are never taken
 * over the phone here (DEP-010).
 */
export function StaffBookingPanel({ ops }: { ops: BillingOperationsApi }) {
  const fid = useId();
  const [search, setSearch] = useState<Search>();
  const [results, setResults] = useState<WeeklySlotSearchVM>();
  const [hold, setHold] = useState<BookingHoldVM>();
  // The row the hold was made from, and whether its dialog is open.
  const [heldSlotKey, setHeldSlotKey] = useState<string>();
  const [holdOpen, setHoldOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const { busy, error, notice, run } = useStaffAction();
  const selectedPurchase = hold?.firstPurchaseOptions.find(
    (option) => option.option === hold.selectedFirstPurchase,
  );
  const coveredByCredit = selectedPurchase?.chargeTodayMinor === 0;
  const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const lookups = useBillingLookups(ops);
  const [familyId, setFamilyId] = useState('');
  // Guardians of the family being booked for: chosen at search, else the form's.
  const guardianOptions = lookupOptions.guardians(
    lookups,
    search?.billingFamilyId ?? familyId,
  );

  async function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = {
      billingFamilyId: field(event, 'billingFamilyId'),
      learnerProfileId: field(event, 'learnerProfileId'),
      subjectId: field(event, 'subjectId'),
      displayTimezone: field(event, 'displayTimezone') || browserTimezone,
    };
    // The 7 days from this date; today in the family's timezone unless staff pick one.
    const weekStart =
      field(event, 'weekStart') || searchStartOf(new Date(), next.displayTimezone);
    setHold(undefined);
    setHeldSlotKey(undefined);
    setSearching(true);
    const result = await run(
      () =>
        ops.searchSlotsForFamily({
          learnerProfileId: next.learnerProfileId,
          subjectId: next.subjectId,
          weekStart,
          displayTimezone: next.displayTimezone,
          tutorProfileId: field(event, 'tutorProfileId') || undefined,
        }),
      { fallback: 'Could not search for times.' },
    );
    setSearching(false);
    setSearch(next);
    setResults(result);
  }

  async function holdSlot(slot: WeeklySlotVM) {
    if (!search) return;
    const result = await run(
      () =>
        ops.holdForFamily({
          operationKey: operationKey('staff-hold'),
          billingFamilyId: search.billingFamilyId,
          learnerProfileId: search.learnerProfileId,
          subjectId: search.subjectId,
          tutorProfileId: slot.tutor.profileId,
          firstLessonAt: slot.lessons[0]!.startAt,
          quoteVersion: slot.quoteVersion,
          recurrenceWeekday: slot.recurrenceWeekday,
          recurrenceLocalTime: slot.recurrenceLocalTime,
          recurrenceTimezone: slot.recurrenceTimezone,
        }),
      {
        fallback: 'Could not hold this time. It may have just been taken.',
        done: 'Time held for the family.',
      },
    );
    if (result) {
      setHold(result);
      setHeldSlotKey(slotKey(slot));
      setHoldOpen(true);
    }
  }

  async function sendRequest() {
    if (!hold) return;
    await run(() => ops.sendPaymentRequest(hold.holdId), {
      fallback: 'Could not send the payment request.',
      done: (sent) =>
        `Payment link sent to the family's billing guardians. The hold ends ${new Date(sent.expiresAt).toLocaleString()}.`,
    });
  }

  async function confirmPayAfter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hold?.payAfterTerms) return;
    const terms = hold.payAfterTerms;
    const result = await run(
      () =>
        ops.confirmPayAfterForFamily(hold.holdId, {
          termsVersion: terms.version,
          payingGuardianAccountId: field(event, 'payingGuardianAccountId'),
          consentNote: field(event, 'consentNote'),
        }),
      {
        fallback: 'Could not confirm the booking.',
        done: 'Booking confirmed on pay-after terms. The guardian’s agreement is recorded.',
      },
    );
    if (result) setHold(result);
  }

  async function confirmWithCredit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hold) return;
    const result = await run(
      () =>
        ops.confirmWithCreditForFamily(hold.holdId, {
          payingGuardianAccountId: field(event, 'payingGuardianAccountId'),
        }),
      {
        fallback:
          'Could not book from the family’s credit. Their balance may have changed.',
        done: 'Booked from the family’s credit. The classroom is being set up.',
      },
    );
    if (result) setHold(result);
  }

  async function release() {
    if (!hold) return;
    const result = await run(() => ops.releaseHoldForFamily(hold.holdId), {
      fallback: 'Could not release the hold.',
      done: 'Hold released.',
    });
    if (result) setHold(result);
  }

  const slots = results?.status === 'ready' ? results.slots : [];
  const holdActive = hold?.status === 'held';

  return (
    <AdminEditorPanel
      title="Book for a family"
      description="Hold a time, then send the family a link to pay, or record their agreement to pay after lessons. Phone card payments are not taken here."
    >
      {!holdOpen && <ActionStatus error={error} notice={notice} />}

      <AdminTableCard
        loading={searching && !!results}
        loadingLabel="Finding times"
        toolbar={
          <form
            className={cn(adminFieldRowClass, 'w-full')}
            onSubmit={(e) => void find(e)}
            role="search"
          >
            <LookupSelect
              id={`${fid}-find-billingFamilyId`}
              name="billingFamilyId"
              label="Family"
              required
              options={lookupOptions.families(lookups)}
              value={familyId}
              onChange={setFamilyId}
            />
            <LookupSelect
              key={familyId}
              id={`${fid}-find-learnerProfileId`}
              name="learnerProfileId"
              label="Learner"
              required
              options={lookupOptions.learners(lookups, familyId)}
            />
            <LookupSelect
              id={`${fid}-find-subjectId`}
              name="subjectId"
              label="Subject"
              required
              options={lookupOptions.subjects(lookups)}
            />
            <LookupSelect
              id={`${fid}-find-tutorProfileId`}
              name="tutorProfileId"
              label="Tutor"
              options={lookupOptions.tutors(lookups)}
            />
            <AdminField
              id={`${fid}-find-weekStart`}
              label="Starting"
              description="Shows the 7 days from this date. Leave empty for today."
            >
              <Input id={`${fid}-find-weekStart`} type="date" name="weekStart" />
            </AdminField>
            <AdminField
              id={`${fid}-find-displayTimezone`}
              label={<>Family&apos;s timezone</>}
            >
              <AdminNativeSelect
                id={`${fid}-find-displayTimezone`}
                name="displayTimezone"
                defaultValue={browserTimezone}
              >
                {timezoneOptionsWith(browserTimezone).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </AdminNativeSelect>
            </AdminField>
            <AdminSubmitButton pending={busy} size="sm" variant="outline">
              Find times
            </AdminSubmitButton>
          </form>
        }
      >
        {results?.status === 'ready' || (searching && !results) ? (
          <Table className={ADMIN_TABLE_CLASS} aria-label="Free times">
            <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
              <TableRow>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
                  Tutor
                </TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Weekly time</TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>First lesson</TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>
                  First lesson price
                </TableHead>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6 text-right')}>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {searching && !results ? (
                <AdminTableRowsSkeleton
                  rows={4}
                  columns={COLUMNS}
                  label="Finding times…"
                />
              ) : slots.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={COLUMNS}
                    className="px-6 py-8 text-center text-sm text-muted-foreground"
                  >
                    No times are free this week.
                  </TableCell>
                </TableRow>
              ) : (
                slots.map((slot) => {
                  const key = slotKey(slot);
                  const isHeld = !!hold && heldSlotKey === key;
                  const time = weeklyLabel(slot.displayWeekday, slot.displayLocalTime);
                  return (
                    <TableRow key={key} className={ADMIN_TABLE_ROW_CLASS}>
                      <TableCell className="py-3 pl-6">
                        <p className="font-medium">{slot.tutor.displayName}</p>
                        {isHeld && hold && (
                          <Badge variant="secondary" className="mt-1">
                            {HOLD_STATUS_LABELS[hold.status] ?? hold.status}
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>{time}</TableCell>
                      <TableCell>
                        {slot.lessons[0] && results?.status === 'ready'
                          ? lessonDateLabel(
                              slot.lessons[0].startAt,
                              results.displayTimezone,
                            )
                          : '—'}
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {formatMinor(slot.firstLessonPriceMinor, slot.currency)}
                      </TableCell>
                      <TableCell className="pr-6 text-right">
                        {isHeld ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setHoldOpen(true)}
                          >
                            View hold…
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy || !slot.lessons.length || holdActive}
                            aria-label={`Hold ${slot.tutor.displayName}, ${time}`}
                            onClick={() => void holdSlot(slot)}
                          >
                            Hold
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        ) : (
          <div className="p-6">
            <AdminEmptyState
              title={
                results?.status === 'grade_required'
                  ? 'The learner needs a grade first'
                  : results?.status === 'not_offered'
                    ? 'This subject is not open for booking'
                    : 'Find a time'
              }
              description={
                results?.status === 'grade_required'
                  ? 'Ask the family to add the learner’s grade, then search again.'
                  : results?.status === 'not_offered'
                    ? 'Choose another subject.'
                    : 'Choose the family, learner and subject to see free times.'
              }
            />
          </div>
        )}
      </AdminTableCard>

      {hold && holdOpen && (
        <Dialog open onOpenChange={(open) => !open && !busy && setHoldOpen(false)}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>
                {hold.status === 'confirmed' ? 'Booked' : 'Time held for the family'}
              </DialogTitle>
              <DialogDescription>
                {HOLD_STATUS_LABELS[hold.status] ?? hold.status} · ends{' '}
                {new Date(hold.expiresAt).toLocaleString()} · {hold.lessons.length}{' '}
                lesson(s) quoted. Closing this keeps the hold until it ends.
              </DialogDescription>
            </DialogHeader>
            <ActionStatus error={error} notice={notice} />
            <div className="space-y-4">
              {hold.status === 'held' &&
                hold.paymentOption === 'lesson_credit' &&
                !coveredByCredit && (
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => void sendRequest()}
                  >
                    Send payment link to the family
                  </Button>
                )}
              {hold.status === 'held' &&
                hold.paymentOption === 'lesson_credit' &&
                coveredByCredit &&
                selectedPurchase && (
                  <form
                    className={adminFieldRowClass}
                    onSubmit={(e) => void confirmWithCredit(e)}
                  >
                    <p className="w-full text-sm">
                      Nothing to pay today: the family&apos;s credit of{' '}
                      {formatMinor(
                        selectedPurchase.availableCreditAppliedMinor,
                        hold.currency,
                      )}{' '}
                      covers {selectedPurchase.lessonCount} lesson(s).
                    </p>
                    <LookupSelect
                      id={`${fid}-confirmWithCredit-payingGuardianAccountId`}
                      name="payingGuardianAccountId"
                      label="Paying guardian"
                      required
                      options={guardianOptions}
                    />
                    <AdminSubmitButton pending={busy}>
                      Book from the family&apos;s credit
                    </AdminSubmitButton>
                  </form>
                )}
              {hold.classroom?.status === 'ready' && (
                <p className="text-sm">
                  The classroom is ready and the family has been welcomed.
                </p>
              )}
              {hold.status === 'held' &&
                hold.paymentOption === 'pay_after' &&
                hold.payAfterTerms && (
                  <form
                    className={adminFieldRowClass}
                    onSubmit={(e) => void confirmPayAfter(e)}
                  >
                    <p className="w-full text-sm">
                      Read the pay-after terms (version {hold.payAfterTerms.version}) to
                      the guardian and record how they agreed.
                    </p>
                    <LookupSelect
                      id={`${fid}-confirmPayAfter-payingGuardianAccountId`}
                      name="payingGuardianAccountId"
                      label="Paying guardian"
                      required
                      options={guardianOptions}
                    />
                    <AdminField
                      id={`${fid}-confirmPayAfter-consentNote`}
                      label="How and when they agreed"
                      required
                    >
                      <Input
                        id={`${fid}-confirmPayAfter-consentNote`}
                        name="consentNote"
                        required
                        minLength={3}
                        maxLength={1000}
                      />
                    </AdminField>
                    <AdminSubmitButton pending={busy}>Confirm booking</AdminSubmitButton>
                  </form>
                )}
              {hold.status === 'held' && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void release()}
                >
                  Release hold
                </Button>
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </AdminEditorPanel>
  );
}
