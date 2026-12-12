'use client';

import {
  ADMIN_LIST_CLASS,
  ADMIN_SURFACE_CLASS,
} from '@iconicedu/web/components/admin/admin-table';

import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { AdminLoadingBar } from '@iconicedu/web/components/admin/admin-skeletons';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@iconicedu/ui-web/ui/input-group';
import { Search } from 'lucide-react';
import {
  Fragment,
  useCallback,
  useEffect,
  useState,
  useId,
  type FormEvent,
  type ReactNode,
} from 'react';
import type {
  BillingExceptionVM,
  BillingExceptionQueueVM,
  BillingOverviewVM,
  BillingReportKind,
  BillingReportVM,
  PayoutsVM,
  ReceivedPaymentVM,
  StaffFamilyDetailVM,
  StaffFamilyFilter,
  StaffFamilySearchItemVM,
} from '@iconicedu/shared-types';
import {
  Badge,
  Button,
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
import { operationKey } from '@iconicedu/web/lib/billing/billing-operations.api';
import {
  downloadFile,
  EXCEPTION_KIND_LABELS,
  FAMILY_FILTER_LABELS,
  PAYMENT_METHOD_LABELS,
  REPORT_LABELS,
  type BillingStaffOps,
} from '@iconicedu/web/lib/billing/billing-staff-area.api';
import {
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';
import { ActionStatus, useStaffAction } from './use-staff-action';
import { useBillingActions } from './billing-actions';

type PanelProps = { ops: BillingStaffOps };

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="space-y-4">
      <h2 id={id} className="text-base font-semibold tracking-tight">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border/60 bg-card/70 p-4 sm:p-5">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold">{value}</p>
    </div>
  );
}

/** TASK-035: this month at a glance. */
export function OverviewPanel({ ops }: PanelProps) {
  const [overview, setOverview] = useState<BillingOverviewVM>();
  const { error, notice, run } = useStaffAction();
  useEffect(() => {
    void run(() => ops.overview(), { fallback: 'Could not load the overview.' }).then(
      (result) => result && setOverview(result),
    );
  }, [ops, run]);
  return (
    <Section id="overview-heading" title="Overview">
      <ActionStatus error={error} notice={notice} />
      {overview && (
        <>
          <p className="text-sm text-muted-foreground">
            {overview.month} ({overview.billingTimezone})
          </p>
          {overview.totals.length === 0 && <p>No billing activity yet.</p>}
          {overview.totals.map((totals) => (
            <div key={totals.currency} className="grid gap-3 sm:grid-cols-3">
              <Stat
                label="Collected this month"
                value={formatMinor(totals.collectedMinor, totals.currency)}
              />
              <Stat
                label="Amount due"
                value={formatMinor(totals.dueMinor, totals.currency)}
              />
              <Stat
                label="Past due"
                value={formatMinor(totals.pastDueMinor, totals.currency)}
              />
              <Stat
                label="Unused credit"
                value={formatMinor(totals.unusedCreditMinor, totals.currency)}
              />
              <Stat
                label="Refunds pending"
                value={formatMinor(totals.refundsPendingMinor, totals.currency)}
              />
            </div>
          ))}
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label="Open exceptions" value={String(overview.openExceptionCount)} />
            <Stat
              label="Next statement"
              value={overview.nextStatementDate ?? 'Not set up'}
            />
            <Stat label="Next top-ups" value={overview.nextTopUpDate ?? 'Not set up'} />
          </div>
        </>
      )}
    </Section>
  );
}

function RefundForm({
  ops,
  familyId,
  currency,
  onDone,
}: {
  ops: BillingStaffOps;
  familyId: string;
  currency: string;
  onDone: () => void;
}) {
  const fid = useId();
  const { busy, error, notice, run } = useStaffAction();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const amountMinor = parseMajorToMinor(String(data.get('amount') ?? ''), currency);
    const reason = String(data.get('reason') ?? '').trim();
    const result = await run(
      async () => {
        if (!amountMinor) throw new Error('invalid');
        return ops.refundCredit({ familyId, currency, amountMinor, reason });
      },
      {
        fallback:
          'Could not refund. Check the amount is within the family’s unused credit.',
        done: 'Refund approved; it is sent from unused credit.',
      },
    );
    if (result) onDone();
  }
  return (
    <form className={adminFieldRowClass} onSubmit={(event) => void submit(event)}>
      <AdminField
        id={`${fid}-submit-amount`}
        label={<>Refund amount ({currency})</>}
        required
      >
        <Input id={`${fid}-submit-amount`} name="amount" required inputMode="decimal" />
      </AdminField>
      <AdminField id={`${fid}-submit-reason`} label="Reason" required>
        <Input
          id={`${fid}-submit-reason`}
          name="reason"
          required
          minLength={3}
          maxLength={1000}
        />
      </AdminField>
      <AdminSubmitButton pending={busy} size="sm">
        Refund
      </AdminSubmitButton>
      <ActionStatus error={error} notice={notice} />
    </form>
  );
}

function PaymentRow({
  payment,
  ops,
  onChange,
}: {
  payment: ReceivedPaymentVM;
  ops: BillingStaffOps;
  onChange: () => void;
}) {
  const [refunding, setRefunding] = useState(false);
  const { refund: canRefund } = useBillingActions();
  return (
    <li className="space-y-2 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {payment.paidAt.slice(0, 10)} · {payment.familyName ?? 'Family'} ·{' '}
          {PAYMENT_METHOD_LABELS[payment.method]}
        </span>
        <span>{formatMinor(payment.amountMinor, payment.currency)}</span>
      </div>
      <ul className="text-sm text-muted-foreground">
        {payment.splits.map((split, index) => (
          <li key={index}>
            {split.description}:{' '}
            {split.appliedMinor === null
              ? `${formatMinor(split.quotedMinor, payment.currency)} (not applied yet)`
              : formatMinor(split.appliedMinor, payment.currency)}
          </li>
        ))}
        {payment.unappliedMinor > 0 && (
          <li>Kept as credit: {formatMinor(payment.unappliedMinor, payment.currency)}</li>
        )}
        {payment.externalReference && <li>Reference: {payment.externalReference}</li>}
      </ul>
      <div className="flex flex-wrap gap-2">
        {payment.stripeUrl && (
          <a
            className="text-sm underline"
            href={payment.stripeUrl}
            target="_blank"
            rel="noreferrer"
          >
            Open in Stripe
          </a>
        )}
        {payment.familyId && canRefund && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setRefunding((value) => !value)}
          >
            Refund…
          </Button>
        )}
      </div>
      {refunding && payment.familyId && canRefund && (
        <RefundForm
          ops={ops}
          familyId={payment.familyId}
          currency={payment.currency}
          onDone={() => {
            setRefunding(false);
            onChange();
          }}
        />
      )}
    </li>
  );
}

function RangeFields({ from, to }: { from?: string; to?: string }) {
  const fid = useId();
  return (
    <>
      <AdminField id={`${fid}-submit-from`} label="From">
        <Input id={`${fid}-submit-from`} name="from" type="date" defaultValue={from} />
      </AdminField>
      <AdminField id={`${fid}-submit-to`} label="To (not included)">
        <Input id={`${fid}-submit-to`} name="to" type="date" defaultValue={to} />
      </AdminField>
    </>
  );
}

function readRange(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  return {
    from: String(data.get('from') ?? '') || undefined,
    to: String(data.get('to') ?? '') || undefined,
  };
}

/** TASK-035: every payment with its split across items, Stripe link and refund action. */
export function PaymentsReceivedPanel({ ops }: PanelProps) {
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  const [result, setResult] = useState<{
    from: string;
    to: string;
    payments: ReceivedPaymentVM[];
  }>();
  const { busy, error, notice, run } = useStaffAction();
  const load = useCallback(async () => {
    const loaded = await run(() => ops.paymentsReceived(range), {
      fallback: 'Could not load payments.',
      keepMessages: true,
    });
    if (loaded) setResult(loaded);
  }, [ops, range, run]);
  useEffect(() => {
    void load();
  }, [load]);
  async function exportCsv() {
    const csv = await run(() => ops.reportCsv('collected', range), {
      fallback: 'Could not export payments.',
    });
    if (csv !== undefined && result)
      downloadFile(csv, `payments-${result.from}-to-${result.to}.csv`);
  }
  return (
    <Section id="payments-heading" title="Payments received">
      <form
        className={adminFieldRowClass}
        onSubmit={(event) => setRange(readRange(event))}
      >
        <RangeFields from={result?.from} to={result?.to} />
        <AdminSubmitButton pending={busy} variant="outline">
          Show
        </AdminSubmitButton>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void exportCsv()}
        >
          Export CSV
        </Button>
      </form>
      <ActionStatus error={error} notice={notice} />
      {result && result.payments.length === 0 && <p>No payments in this period.</p>}
      <ul className="space-y-3">
        {result?.payments.map((payment) => (
          <PaymentRow
            key={`${payment.source}:${payment.id}`}
            payment={payment}
            ops={ops}
            onChange={() => void load()}
          />
        ))}
      </ul>
    </Section>
  );
}

/** TASK-035: Stripe payouts to the academy's bank, matched to billing. */
export function PayoutsPanel({ ops }: PanelProps) {
  const fid = useId();
  const [month, setMonth] = useState<string>();
  const [payouts, setPayouts] = useState<PayoutsVM>();
  const { error, notice, run } = useStaffAction();
  useEffect(() => {
    void run(() => ops.payouts(month), { fallback: 'Could not load payouts.' }).then(
      (result) => result && setPayouts(result),
    );
  }, [ops, month, run]);
  return (
    <Section id="payouts-heading" title="Payouts to bank">
      <AdminField id={`${fid}-month`} label="Month" className="w-48">
        <Input
          id={`${fid}-month`}
          type="month"
          value={month ?? payouts?.month ?? ''}
          onChange={(event) => setMonth(event.target.value || undefined)}
        />
      </AdminField>
      <ActionStatus error={error} notice={notice} />
      {payouts && !payouts.connected && (
        <p>Connect Stripe in payment settings to see payouts.</p>
      )}
      {payouts?.error && (
        <p role="alert" className="text-sm text-destructive">
          {payouts.error}
        </p>
      )}
      {payouts?.connected && !payouts.error && payouts.payouts.length === 0 && (
        <p>No payouts arrive in this month.</p>
      )}
      <ul className={ADMIN_LIST_CLASS}>
        {payouts?.payouts.map((payout) => (
          <li key={payout.id} className="space-y-2 px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">
                {payout.arrivalDate} · {payout.status}
              </span>
              <span>{formatMinor(payout.amountMinor, payout.currency)}</span>
            </div>
            <p className="text-sm">
              Payments {formatMinor(payout.paymentsMinor, payout.currency)} · Refunds{' '}
              {formatMinor(payout.refundsMinor, payout.currency)} · Fees{' '}
              {formatMinor(payout.feesMinor, payout.currency)}
              {payout.otherMinor !== 0 &&
                ` · Other ${formatMinor(payout.otherMinor, payout.currency)}`}
            </p>
            <p className="text-sm">
              {payout.matchedCount} matched to billing
              {payout.unmatchedCount > 0 && (
                <Badge variant="destructive" className="ml-2">
                  {payout.unmatchedCount} not matched
                </Badge>
              )}
            </p>
            <a
              className="text-sm underline"
              href={payout.stripeUrl}
              target="_blank"
              rel="noreferrer"
            >
              Open in Stripe
            </a>
            {payout.unmatchedCount > 0 && (
              <ul className="text-sm text-muted-foreground">
                {payout.transactions
                  .filter(
                    (row) =>
                      row.match === 'not_in_billing' || row.match === 'amount_differs',
                  )
                  .map((row) => (
                    <li key={row.id}>
                      {row.type} {row.sourceId ?? row.id}:{' '}
                      {formatMinor(row.grossMinor, payout.currency)} (
                      {row.match === 'not_in_billing'
                        ? 'not in billing'
                        : 'amount differs'}
                      )
                    </li>
                  ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}

function FamilyDetail({ ops, familyId }: { ops: BillingStaffOps; familyId: string }) {
  const [detail, setDetail] = useState<StaffFamilyDetailVM>();
  const { error, notice, run } = useStaffAction();
  const load = useCallback(async () => {
    const result = await run(() => ops.familyDetail(familyId), {
      fallback: 'Could not load this family.',
      keepMessages: true,
    });
    if (result) setDetail(result);
  }, [ops, familyId, run]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!detail) return <ActionStatus error={error} notice={notice} />;
  return (
    <div
      className={cn(ADMIN_SURFACE_CLASS, 'space-y-4')}
      aria-label={`${detail.familyName} billing`}
    >
      <h3 className="text-sm font-semibold">{detail.familyName}</h3>
      <ActionStatus error={error} notice={notice} />
      {detail.summary.accounts.map((account) => (
        <p key={account.currency} className="text-sm">
          {account.currency}: credit{' '}
          {formatMinor(account.availableCreditMinor, account.currency)} available,{' '}
          {formatMinor(account.reservedCreditMinor, account.currency)} reserved,{' '}
          {formatMinor(account.totalDueMinor, account.currency)} due
        </p>
      ))}
      <div>
        <h4 className="font-medium">Classrooms</h4>
        {detail.classrooms.length === 0 && <p className="text-sm">No classrooms.</p>}
        <ul className="text-sm">
          {detail.classrooms.map((room) => (
            <li key={room.enrollmentId}>
              {[room.learnerName, room.classroomTitle, room.tutorName]
                .filter(Boolean)
                .join(' · ')}{' '}
              —{' '}
              {room.paymentOption === 'pay_after' ? 'pay after lessons' : 'lesson credit'}
              , {room.status}
              {Object.keys(room.lessonCounts).length > 0 &&
                ` (${Object.entries(room.lessonCounts)
                  .map(([state, count]) => `${count} ${state.replace(/_/g, ' ')}`)
                  .join(', ')})`}
            </li>
          ))}
        </ul>
      </div>
      {detail.optionHistory.length > 0 && (
        <div>
          <h4 className="font-medium">Payment option history</h4>
          <ul className="text-sm">
            {detail.optionHistory.map((change) => (
              <li key={change.changeId}>
                {change.effectiveFrom}: {change.classroomTitle ?? 'Classroom'} to{' '}
                {change.toOption.replace('_', ' ')} — {change.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <h4 className="font-medium">Top-ups and bills</h4>
        <ul className="space-y-2 text-sm">
          {detail.documents.map((document) => (
            <li key={document.id}>
              <span className="font-medium">
                {document.kind.replace(/_/g, ' ')}{' '}
                {document.number ? `#${document.number}` : '(draft)'} ·{' '}
                {document.periodMonth} · {document.status} ·{' '}
                {formatMinor(document.totalDueMinor, document.currency)}
              </span>
              <ul className="ml-4 text-muted-foreground">
                {document.lines.map((line) => (
                  <li key={line.id}>
                    {line.description}: {formatMinor(line.amountMinor, document.currency)}
                  </li>
                ))}
              </ul>
              {document.status !== 'draft' && (
                <DocumentFileActions
                  ops={ops}
                  documentId={document.id}
                  status={document.status}
                  kind={document.kind}
                  fileName={`${document.kind}-${document.number ?? 'draft'}.pdf`}
                />
              )}
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h4 className="font-medium">Payments</h4>
        <ul className="space-y-2">
          {detail.payments.map((payment) => (
            <PaymentRow
              key={`${payment.source}:${payment.id}`}
              payment={payment}
              ops={ops}
              onChange={() => void load()}
            />
          ))}
        </ul>
      </div>
      <div>
        <h4 className="font-medium">Refunds</h4>
        {detail.refunds.length === 0 && <p className="text-sm">No refunds.</p>}
        <ul className="text-sm">
          {detail.refunds.map((refund) => (
            <li key={refund.id}>
              {refund.createdAt.slice(0, 10)} ·{' '}
              {formatMinor(refund.amountMinor, refund.currency)} · {refund.status}
              {refund.sendBy &&
                refund.status === 'approved' &&
                ` · send by ${refund.sendBy.slice(0, 10)}`}
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h4 className="font-medium">Credit ledger</h4>
        <ul className="text-sm">
          {detail.ledger.slice(0, 50).map((entry) => (
            <li key={entry.postingId}>
              {entry.createdAt.slice(0, 10)} · {entry.entryType.replace(/_/g, ' ')} ·
              available {formatMinor(entry.availableDeltaMinor, entry.currency)}, reserved{' '}
              {formatMinor(entry.reservedDeltaMinor, entry.currency)}
              {entry.lessonAt && ` · lesson ${entry.lessonAt.slice(0, 10)}`}
              {entry.reason && ` · ${entry.reason}`}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** TASK-019: search families, filter by what needs attention, and open one. */
export function FamiliesPanel({ ops }: PanelProps) {
  const fid = useId();
  const [query, setQuery] = useState<{ q?: string; filter?: StaffFamilyFilter }>({});
  const [families, setFamilies] = useState<StaffFamilySearchItemVM[]>();
  const [selected, setSelected] = useState<string>();
  const { busy, error, notice, run } = useStaffAction();
  useEffect(() => {
    void run(() => ops.searchFamilies(query), {
      fallback: 'Could not search families.',
    }).then((result) => result && setFamilies(result.families));
  }, [ops, query, run]);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setQuery({
      q: String(data.get('q') ?? '').trim() || undefined,
      filter: (String(data.get('filter') ?? '') || undefined) as
        | StaffFamilyFilter
        | undefined,
    });
  }
  const filtered = Boolean(query.q || query.filter);
  return (
    <Section id="families-heading" title="Families">
      <div className="overflow-hidden rounded-xl border bg-card">
        <div className="relative">
          {busy && <AdminLoadingBar label="Loading families" />}
          <form
            className="flex flex-col gap-3 border-b bg-muted/30 px-6 py-4 sm:flex-row sm:items-center"
            onSubmit={submit}
            role="search"
          >
            <InputGroup className="sm:max-w-sm">
              <InputGroupAddon>
                <Search className="size-4" />
              </InputGroupAddon>
              <InputGroupInput
                id={`${fid}-q`}
                name="q"
                maxLength={100}
                aria-label="Family or learner"
                placeholder="Search by family or learner"
              />
            </InputGroup>
            <AdminNativeSelect
              id={`${fid}-filter`}
              name="filter"
              aria-label="Needs attention"
              className="sm:max-w-xs"
            >
              <option value="">All families</option>
              {Object.entries(FAMILY_FILTER_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </AdminNativeSelect>
            <div className="flex gap-2 md:ml-auto">
              {filtered && (
                <Button
                  type="reset"
                  variant="ghost"
                  size="sm"
                  onClick={() => setQuery({})}
                >
                  Clear
                </Button>
              )}
              <AdminSubmitButton pending={busy} variant="outline" size="sm">
                Search
              </AdminSubmitButton>
            </div>
          </form>
        </div>
        <ActionStatus error={error} notice={notice} />
        {families && families.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-muted-foreground">
            No families match.
          </p>
        ) : (
          <Table className={ADMIN_TABLE_CLASS} aria-label="Families">
            <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
              <TableRow>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
                  Family
                </TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Learners</TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Needs attention</TableHead>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6 text-right')}>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {families?.map((family) => {
                const open = selected === family.familyId;
                return (
                  <Fragment key={family.familyId}>
                    <TableRow className={ADMIN_TABLE_ROW_CLASS}>
                      <TableCell className="py-3 pl-6 font-medium">
                        {family.familyName}
                      </TableCell>
                      <TableCell>
                        {family.learnerNames.length > 0 ? (
                          family.learnerNames.join(', ')
                        ) : (
                          <span className="text-muted-foreground">None yet</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {family.flags.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {family.flags.map((flag) => (
                              <Badge key={flag} variant="secondary">
                                {FAMILY_FILTER_LABELS[flag]}
                              </Badge>
                            ))}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">All good</span>
                        )}
                      </TableCell>
                      <TableCell className="pr-6 text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant={open ? 'secondary' : 'outline'}
                          aria-expanded={open}
                          onClick={() =>
                            setSelected((current) =>
                              current === family.familyId ? undefined : family.familyId,
                            )
                          }
                        >
                          {open ? 'Close' : 'Open'}
                        </Button>
                      </TableCell>
                    </TableRow>
                    {open && (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={4} className="bg-muted/20 px-6 py-4">
                          <FamilyDetail ops={ops} familyId={family.familyId} />
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        )}
      </div>
    </Section>
  );
}

/** TASK-009: download a document's PDF, or send its notice to the family again. */
export function DocumentFileActions({
  ops,
  documentId,
  status,
  kind,
  fileName,
}: {
  ops: BillingStaffOps;
  documentId: string;
  status: string;
  kind: string;
  fileName: string;
}) {
  const { busy, error, notice, run } = useStaffAction();
  async function pdf() {
    const blob = await run(() => ops.documentPdf(documentId), {
      fallback: 'Could not create the PDF.',
    });
    if (blob) downloadFile(blob, fileName, 'application/pdf');
  }
  async function resend() {
    await run(() => ops.resendDocument(documentId, operationKey('resend')), {
      fallback: 'Could not send the notice again.',
      done: (result) =>
        result.resent
          ? 'Notice sent to the family again.'
          : result.reason === 'no_recipient'
            ? 'No guardian with billing access can receive this notice.'
            : 'This notice was already sent.',
    });
  }
  const { operate } = useBillingActions();
  const canResend =
    operate && kind !== 'credit_note' && (status === 'issued' || status === 'paid');
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => void pdf()}
      >
        PDF
      </Button>
      {canResend && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void resend()}
        >
          Resend to family
        </Button>
      )}
      <ActionStatus error={error} notice={notice} />
    </div>
  );
}

function NoteAction({
  label,
  submitLabel,
  busy,
  onSubmit,
}: {
  label: string;
  submitLabel: string;
  busy: boolean;
  onSubmit: (note: string) => void;
}) {
  const fid = useId();
  return (
    <form
      className={adminFieldRowClass}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(String(new FormData(event.currentTarget).get('note') ?? '').trim());
      }}
    >
      <AdminField id={`${fid}-note`} label={label} required>
        <Input id={`${fid}-note`} name="note" required minLength={3} maxLength={1000} />
      </AdminField>
      <AdminSubmitButton pending={busy} size="sm">
        {submitLabel}
      </AdminSubmitButton>
    </form>
  );
}

const CATEGORY_LABELS: Record<BillingExceptionVM['category'], string> = {
  payment: 'Payments',
  refund: 'Refunds',
  document: 'Top-ups and bills',
  switch: 'Payment option switches',
  reconciliation: 'Stripe reconciliation',
};

/**
 * TASK-024: one queue of everything staff must resolve, with what the family
 * sees, what it affects and the actions allowed next. An item leaves the
 * queue only once its outcome is recorded.
 */
export function ExceptionQueuePanel({ ops }: PanelProps) {
  const allowed = useBillingActions();
  // Refund actions need refunds; the rest are day-to-day operations.
  const mayTake = (action: BillingExceptionVM['nextActions'][number]) =>
    action === 'approve_refund' ||
    action === 'reject_refund' ||
    action === 'record_manual_payout'
      ? allowed.refund
      : allowed.operate;
  const [queue, setQueue] = useState<BillingExceptionQueueVM>();
  const { busy, error, notice, run } = useStaffAction();
  const load = useCallback(async () => {
    const result = await run(() => ops.exceptionQueue(), {
      fallback: 'Could not load the exception queue.',
      keepMessages: true,
    });
    if (result) setQueue(result);
  }, [ops, run]);
  useEffect(() => {
    void load();
  }, [load]);

  async function act<T>(action: () => Promise<T>, done: string, fallback: string) {
    const result = await run(action, { done, fallback });
    if (result !== undefined) await load();
  }

  function actions(item: BillingExceptionVM) {
    return item.nextActions.filter(mayTake).map((action) => {
      switch (action) {
        case 'retry_settlement':
          return (
            <Button
              key={action}
              type="button"
              size="sm"
              disabled={busy}
              onClick={() =>
                void act(
                  () => ops.retrySettlement(item.sourceId),
                  'Settlement retried.',
                  'Settlement failed again.',
                )
              }
            >
              Retry settlement
            </Button>
          );
        case 'mark_reconciled':
          return (
            <NoteAction
              key={action}
              label="What you did"
              submitLabel="Mark reconciled"
              busy={busy}
              onSubmit={(note) =>
                void act(
                  () => ops.reconcilePayment(item.sourceId, note),
                  'Payment marked reconciled.',
                  'Could not mark this payment reconciled.',
                )
              }
            />
          );
        case 'resolve_difference':
          return (
            <NoteAction
              key={action}
              label="How it was resolved"
              submitLabel="Resolve"
              busy={busy}
              onSubmit={(note) =>
                void act(
                  () => ops.resolveDifference(item.sourceId, note),
                  'Difference resolved.',
                  'Could not resolve this difference.',
                )
              }
            />
          );
        case 'approve_refund':
          return (
            <Button
              key={action}
              type="button"
              size="sm"
              disabled={busy}
              onClick={() =>
                void act(
                  () => ops.approveRefund(item.sourceId),
                  'Refund approved.',
                  'Could not approve this refund.',
                )
              }
            >
              Approve refund
            </Button>
          );
        case 'reject_refund':
          return (
            <NoteAction
              key={action}
              label="Reason for rejecting"
              submitLabel="Reject refund"
              busy={busy}
              onSubmit={(note) =>
                void act(
                  () => ops.rejectRefund(item.sourceId, note),
                  'Refund rejected.',
                  'Could not reject this refund.',
                )
              }
            />
          );
        case 'record_manual_payout':
          return (
            <NoteAction
              key={action}
              label="Payout reference"
              submitLabel="Record manual payout"
              busy={busy}
              onSubmit={(note) =>
                void act(
                  () => ops.recordManualPayout(item.sourceId, note),
                  'Manual payout recorded.',
                  'Could not record the payout.',
                )
              }
            />
          );
        case 'resend_notice':
          return (
            <Button
              key={action}
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                void act(
                  () => ops.resendDocument(item.sourceId, operationKey('resend')),
                  'Notice sent to the family again.',
                  'Could not send the notice again.',
                )
              }
            >
              Resend to family
            </Button>
          );
        case 'void_document':
        case 'record_payment':
          return null; // On the Bills and top-ups tab, with their forms.
        case 'open_family':
        default:
          return null;
      }
    });
  }

  const categories = queue
    ? [...new Set(queue.exceptions.map((item) => item.category))]
    : [];

  return (
    <Section id="exception-queue-heading" title="Exception queue">
      <ActionStatus error={error} notice={notice} />
      {queue && queue.exceptions.length === 0 && <p>Nothing needs attention.</p>}
      {categories.map((category) => (
        <div key={category} className="space-y-3">
          <h3 className="text-sm font-semibold">{CATEGORY_LABELS[category]}</h3>
          <ul className={ADMIN_LIST_CLASS}>
            {queue!.exceptions
              .filter((item) => item.category === category)
              .map((item) => (
                <li key={item.id} className="space-y-2 px-5 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">
                      {item.familyName ?? 'No family'} · {item.affected}
                      {item.amountMinor !== null && item.currency
                        ? ` · ${formatMinor(item.amountMinor, item.currency)}`
                        : ''}
                    </span>
                    <Badge variant="secondary">{EXCEPTION_KIND_LABELS[item.kind]}</Badge>
                  </div>
                  <p className="text-sm">Family sees: {item.familyStatus}</p>
                  {item.dueDate && (
                    <p className="text-sm text-muted-foreground">Date: {item.dueDate}</p>
                  )}
                  {item.detail && (
                    <p className="text-sm text-muted-foreground">{item.detail}</p>
                  )}
                  <div className={adminFieldRowClass}>{actions(item)}</div>
                </li>
              ))}
          </ul>
        </div>
      ))}
    </Section>
  );
}

/** TASK-035 / REQ-018: reports with CSV export. */
export function ReportsPanel({ ops }: PanelProps) {
  const fid = useId();
  const [report, setReport] = useState<BillingReportKind>('collected');
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  const [data, setData] = useState<BillingReportVM>();
  const { busy, error, notice, run } = useStaffAction();
  useEffect(() => {
    void run(() => ops.report(report, range), {
      fallback: 'Could not load the report.',
    }).then((result) => result && setData(result));
  }, [ops, report, range, run]);
  async function exportCsv() {
    const csv = await run(() => ops.reportCsv(report, range), {
      fallback: 'Could not export the report.',
    });
    if (csv !== undefined && data)
      downloadFile(csv, `${report}-${data.from}-to-${data.to}.csv`);
  }
  return (
    <Section id="reports-heading" title="Reports">
      <form
        className={adminFieldRowClass}
        onSubmit={(event) => setRange(readRange(event))}
      >
        <AdminField id={`${fid}-setRange-report`} label="Report">
          <AdminNativeSelect
            id={`${fid}-setRange-report`}
            value={report}
            onChange={(event) => setReport(event.target.value as BillingReportKind)}
          >
            {Object.entries(REPORT_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </AdminNativeSelect>
        </AdminField>
        <RangeFields from={data?.from} to={data?.to} />
        <AdminSubmitButton pending={busy} variant="outline">
          Show
        </AdminSubmitButton>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void exportCsv()}
        >
          Export CSV
        </Button>
      </form>
      <ActionStatus error={error} notice={notice} />
      {data && data.rows.length === 0 && <p>No rows.</p>}
      {data && data.rows.length > 0 && (
        <div>
          <table className={cn(ADMIN_TABLE_CLASS, 'w-full text-sm')}>
            <thead>
              <tr>
                {data.columns.map((column) => (
                  <th key={column} className="border-b p-1 text-left">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.slice(0, 200).map((row, index) => (
                <tr key={index}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex} className="border-b p-1">
                      {cell ?? ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
