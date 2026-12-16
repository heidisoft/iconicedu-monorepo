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

import { useState, useId, useRef, type FormEvent } from 'react';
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
  AdminFormStatus,
  AdminSubmitButton,
  adminFieldRowClass,
} from '@iconicedu/web/components/admin/admin-form';
import {
  LookupSelect,
  lookupOptions,
  useBillingLookupsState,
} from '@iconicedu/web/components/admin/lookup-select';
import { LookupPicker } from '@iconicedu/web/components/admin/lookup-picker';
import { timezoneOptionsWith } from '@iconicedu/web/components/admin/option-lists';
import {
  operationKey,
  type BillingOperationsApi,
} from '@iconicedu/web/lib/billing/billing-operations.api';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import {
  addWeeks,
  lessonDateLabel,
  searchStartOf,
  weeklyLabel,
} from '@iconicedu/web/lib/booking/booking.api';
import { SlotWeekNav } from './slot-week-nav';
import { ActionStatus, actionError, useStaffAction } from './use-staff-action';

type Criteria = {
  billingFamilyId: string;
  learnerProfileId: string;
  subjectId: string;
  /** Empty for any tutor. */
  tutorProfileId: string;
  displayTimezone: string;
  /** The first of the 7 days; empty for today in `displayTimezone`. */
  weekStart: string;
};

const isComplete = (criteria: Criteria) =>
  Boolean(criteria.billingFamilyId && criteria.learnerProfileId && criteria.subjectId);

/** The first day searched: the chosen one, but never before today. */
function startOf({ weekStart, displayTimezone }: Criteria) {
  const today = searchStartOf(new Date(), displayTimezone);
  return weekStart > today ? weekStart : today;
}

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

/** What to do next when there are no times to list. */
function emptyPrompt(
  results: WeeklySlotSearchVM | undefined,
  criteria: Criteria,
  noLearners: boolean,
) {
  if (results?.status === 'grade_required')
    return {
      title: 'The learner needs a grade first',
      description: 'Ask the family to add the learner’s grade, then search again.',
    };
  if (results?.status === 'not_offered')
    return {
      title: 'This subject is not open for booking',
      description: 'Choose another subject.',
    };
  if (noLearners)
    return {
      title: 'This family has no learners',
      description: 'Add a learner to the family before booking.',
    };
  const missing = [
    !criteria.billingFamilyId && 'a family',
    !criteria.learnerProfileId && 'a learner',
    !criteria.subjectId && 'a subject',
  ].filter(Boolean);
  return {
    title: 'Find a time',
    description: missing.length
      ? `Choose ${missing.join(', ').replace(/, ([^,]*)$/, ' and $1')} to see free times.`
      : 'Search to see free times.',
  };
}

/**
 * TASK-033: staff book on a family's behalf (for example during a phone call).
 * Staff hold a time, then either send the family a link to pay, or record the
 * guardian's agreement to the pay-after terms. Card details are never taken
 * over the phone here (DEP-010).
 */
export function StaffBookingPanel({ ops }: { ops: BillingOperationsApi }) {
  const fid = useId();
  const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [criteria, setCriteria] = useState<Criteria>({
    billingFamilyId: '',
    learnerProfileId: '',
    subjectId: '',
    tutorProfileId: '',
    displayTimezone: browserTimezone,
    weekStart: '',
  });
  // What the results on screen are for.
  const [search, setSearch] = useState<Criteria>();
  const [results, setResults] = useState<WeeklySlotSearchVM>();
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  // Choices can change faster than a search answers: only the newest one counts.
  const latestSearch = useRef(0);
  const [hold, setHold] = useState<BookingHoldVM>();
  // What the hold was made for, the row it was made from, and whether its dialog is open.
  const [heldFor, setHeldFor] = useState<Criteria>();
  const [heldSlotKey, setHeldSlotKey] = useState<string>();
  const [holdOpen, setHoldOpen] = useState(false);
  const { busy, error, notice, run } = useStaffAction();
  const selectedPurchase = hold?.firstPurchaseOptions.find(
    (option) => option.option === hold.selectedFirstPurchase,
  );
  const coveredByCredit = selectedPurchase?.chargeTodayMinor === 0;
  const { lookups, loading: loadingNames } = useBillingLookupsState(ops);
  // Guardians of the family the time is held for.
  const guardianOptions = lookupOptions.guardians(lookups, heldFor?.billingFamilyId);

  /** Shows the times for `next`; with `after`, adds the tutors that come next. */
  async function find(next: Criteria, after?: string) {
    const current = ++latestSearch.current;
    setSearching(true);
    setSearchError('');
    try {
      const found = await ops.searchSlotsForFamily({
        learnerProfileId: next.learnerProfileId,
        subjectId: next.subjectId,
        weekStart: startOf(next),
        displayTimezone: next.displayTimezone,
        tutorProfileId: next.tutorProfileId || undefined,
        ...(after ? { afterTutorProfileId: after } : {}),
      });
      if (current !== latestSearch.current) return;
      setSearch(next);
      setResults((shown) =>
        after && shown?.status === 'ready' && found.status === 'ready'
          ? { ...found, slots: [...shown.slots, ...found.slots] }
          : found,
      );
    } catch (caught) {
      if (current !== latestSearch.current) return;
      if (!after) setResults(undefined);
      setSearchError(actionError(caught, 'Could not search for times.'));
    } finally {
      if (current === latestSearch.current) setSearching(false);
    }
  }

  function choose(change: Partial<Criteria>) {
    const next = { ...criteria, ...change };
    setCriteria(next);
    // Another learner or subject: the times on screen are not theirs.
    if (
      next.learnerProfileId !== criteria.learnerProfileId ||
      next.subjectId !== criteria.subjectId
    ) {
      latestSearch.current += 1;
      setResults(undefined);
      setSearching(false);
      setSearchError('');
    }
    // Typed ids are only complete when staff say so, with the button.
    if (lookups && isComplete(next)) void find(next);
  }

  function chooseFamily(billingFamilyId: string) {
    const family = lookups?.families.find((entry) => entry.id === billingFamilyId);
    choose({
      billingFamilyId,
      learnerProfileId: family?.learners.length === 1 ? family.learners[0]!.id : '',
      displayTimezone: family?.timezone ?? browserTimezone,
    });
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
      setHeldFor(search);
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
  const holdBlocksSearch =
    holdActive && heldFor?.learnerProfileId === search?.learnerProfileId;
  const today = searchStartOf(new Date(), criteria.displayTimezone);
  const weekStart = startOf(criteria);
  const ready = isComplete(criteria) && (!!lookups || !!search);
  const family = lookups?.families.find((entry) => entry.id === criteria.billingFamilyId);
  const prompt = emptyPrompt(results, criteria, family?.learners.length === 0);

  return (
    <AdminEditorPanel
      title="Book for a family"
      description="Hold a time, then send the family a link to pay, or record their agreement to pay after lessons. Phone card payments are not taken here."
    >
      {!holdOpen && <ActionStatus error={error} notice={notice} />}
      {hold && holdActive && !holdOpen && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-primary-subtle px-4 py-3">
          <p className="text-sm">
            A time is held for{' '}
            <span className="font-medium">
              {lookups?.families.find((entry) => entry.id === heldFor?.billingFamilyId)
                ?.name ?? 'the family'}
            </span>{' '}
            until {new Date(hold.expiresAt).toLocaleString()}.
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setHoldOpen(true)}
          >
            Finish booking…
          </Button>
        </div>
      )}

      <AdminTableCard
        loading={searching && !!results}
        loadingLabel="Finding times"
        toolbar={
          <div className="@container flex w-full flex-col gap-4">
            {lookups || loadingNames ? (
              <div
                role="search"
                aria-label="Find free times"
                className="grid gap-4 @md:grid-cols-2 @3xl:grid-cols-4"
              >
                <LookupPicker
                  id={`${fid}-find-billingFamilyId`}
                  label="Family"
                  required
                  disabled={loadingNames}
                  placeholder={loadingNames ? 'Loading…' : 'Choose a family'}
                  options={lookupOptions.families(lookups) ?? []}
                  value={criteria.billingFamilyId}
                  onChange={chooseFamily}
                />
                <LookupPicker
                  id={`${fid}-find-learnerProfileId`}
                  label="Learner"
                  required
                  disabled={!family?.learners.length}
                  placeholder={
                    !family
                      ? 'Choose a family first'
                      : family.learners.length
                        ? 'Choose a learner'
                        : 'No learners'
                  }
                  options={
                    family ? (lookupOptions.learners(lookups, family.id) ?? []) : []
                  }
                  value={criteria.learnerProfileId}
                  onChange={(learnerProfileId) => choose({ learnerProfileId })}
                />
                <LookupPicker
                  id={`${fid}-find-subjectId`}
                  label="Subject"
                  required
                  disabled={loadingNames}
                  placeholder={loadingNames ? 'Loading…' : 'Choose a subject'}
                  options={lookupOptions.subjects(lookups) ?? []}
                  value={criteria.subjectId}
                  onChange={(subjectId) => choose({ subjectId })}
                />
                <LookupPicker
                  id={`${fid}-find-tutorProfileId`}
                  label="Tutor"
                  disabled={loadingNames}
                  emptyOption="Any tutor"
                  options={lookupOptions.tutors(lookups) ?? []}
                  value={criteria.tutorProfileId}
                  onChange={(tutorProfileId) => choose({ tutorProfileId })}
                />
              </div>
            ) : (
              // Names are unavailable: staff can still paste ids, then search.
              <form
                role="search"
                className={adminFieldRowClass}
                onSubmit={(event) => {
                  event.preventDefault();
                  void find(criteria);
                }}
              >
                {(
                  [
                    ['billingFamilyId', 'Family', true],
                    ['learnerProfileId', 'Learner', true],
                    ['subjectId', 'Subject', true],
                    ['tutorProfileId', 'Tutor', false],
                  ] as const
                ).map(([name, label, required]) => (
                  <LookupSelect
                    key={name}
                    id={`${fid}-find-${name}`}
                    name={name}
                    label={label}
                    required={required}
                    options={null}
                    value={criteria[name]}
                    onChange={(value) => choose({ [name]: value.trim() })}
                  />
                ))}
                <AdminSubmitButton pending={searching} size="sm">
                  Find times
                </AdminSubmitButton>
              </form>
            )}
            {ready && (
              <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border/60 pt-4">
                <SlotWeekNav
                  weekStart={weekStart}
                  today={today}
                  onChange={(start) => {
                    choose({ weekStart: start });
                    if (!lookups) void find({ ...criteria, weekStart: start });
                  }}
                />
                <LookupPicker
                  id={`${fid}-find-displayTimezone`}
                  label="Times shown in"
                  className="w-full sm:w-72"
                  options={timezoneOptionsWith(criteria.displayTimezone).map(
                    (option) => ({
                      ...option,
                      label:
                        option.label.replace(/_/g, ' ') +
                        (option.value === family?.timezone ? ' (family’s)' : ''),
                    }),
                  )}
                  value={criteria.displayTimezone}
                  onChange={(displayTimezone) => {
                    choose({ displayTimezone });
                    if (!lookups) void find({ ...criteria, displayTimezone });
                  }}
                />
              </div>
            )}
          </div>
        }
        footer={
          results?.status === 'ready' && results.nextTutorCursor && search ? (
            <div className="flex justify-center border-t px-6 py-3">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={searching}
                onClick={() => void find(search, results.nextTutorCursor!)}
              >
                Show more tutors
              </Button>
            </div>
          ) : undefined
        }
      >
        {searchError && (
          <div className="flex flex-wrap items-center gap-3 px-6 pt-4">
            <AdminFormStatus error={searchError} />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void find(criteria)}
            >
              Try again
            </Button>
          </div>
        )}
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
                    <p className="font-medium text-foreground">
                      {results?.status === 'ready' && results.nextTutorCursor
                        ? 'None of these tutors are free in these 7 days'
                        : 'No times are free in these 7 days'}
                    </p>
                    <div className="mt-3 flex flex-wrap justify-center gap-2">
                      {criteria.tutorProfileId && lookups && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => choose({ tutorProfileId: '' })}
                        >
                          Search any tutor
                        </Button>
                      )}
                      {lookups && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => choose({ weekStart: addWeeks(weekStart, 1) })}
                        >
                          Try the next 7 days
                        </Button>
                      )}
                    </div>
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
                            disabled={
                              busy ||
                              searching ||
                              !slot.lessons.length ||
                              holdBlocksSearch
                            }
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
            <AdminEmptyState title={prompt.title} description={prompt.description} />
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
