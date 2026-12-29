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

import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import type {
  ClassroomActivationDryRunVM,
  ClassroomActivationPreviewVM,
  TutoringPaymentOption,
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
import { RefreshCw } from 'lucide-react';
import {
  AdminField,
  AdminFieldGroup,
  AdminFormActions,
  AdminNativeCheckbox,
  AdminNativeSelect,
  AdminSubmitButton,
  AdminToggleField,
} from '@iconicedu/web/components/admin/admin-form';
import type { BillingOperationsApi } from '@iconicedu/web/lib/billing/billing-operations.api';
import {
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';
import {
  LookupSelect,
  lookupName,
  lookupOptions,
  useBillingLookups,
} from '@iconicedu/web/components/admin/lookup-select';
import { ACTIVATION_ISSUE_LABELS, type BillingLookupsVM } from '@iconicedu/shared-types';
import { ActionStatus, useStaffAction } from './use-staff-action';

/** Staff choose the payer in the dialog; every other issue must be fixed first. */
function canActivate(classroom: ClassroomActivationPreviewVM) {
  return (
    classroom.billingFamilyIds.length > 0 &&
    classroom.issues.every((issue) => issue === 'multiple_billing_families')
  );
}

/** A group class starts one student at a time, so its name includes the student. */
function activationName({ title, group, learnerName }: ClassroomActivationPreviewVM) {
  return group && learnerName ? `${title} (${learnerName})` : title;
}

function ActivateForm({
  classroom,
  lookups,
  busy,
  onActivate,
  onCancel,
}: {
  classroom: ClassroomActivationPreviewVM;
  lookups: BillingLookupsVM | null;
  busy: boolean;
  onActivate: (input: Parameters<BillingOperationsApi['activateClassroom']>[1]) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [option, setOption] = useState<TutoringPaymentOption>(
    classroom.paymentOption ?? 'lesson_credit',
  );
  const [problem, setProblem] = useState('');
  const [familyId, setFamilyId] = useState(
    classroom.billingFamilyIds.length === 1 ? classroom.billingFamilyIds[0]! : '',
  );
  const familyNames = lookupOptions.families(lookups);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (key: string) => String(data.get(key) ?? '').trim();
    const credit = value('openingCredit');
    const openingCreditMinor =
      credit && classroom.currency
        ? parseMajorToMinor(credit, classroom.currency)
        : undefined;
    if (openingCreditMinor === null) {
      setProblem('Enter the opening credit as an amount, for example 45.00.');
      return;
    }
    setProblem('');
    onActivate({
      learnerProfileId: classroom.learnerProfileId ?? undefined,
      billingFamilyId: value('billingFamilyId'),
      paymentOption: option,
      billingStartDate: value('billingStartDate') || undefined,
      payingGuardianAccountId:
        option === 'pay_after' ? value('payingGuardianAccountId') : undefined,
      termsVersion: option === 'pay_after' ? value('termsVersion') : undefined,
      openingCreditMinor: openingCreditMinor || undefined,
      openingCreditReference: value('openingCreditReference') || undefined,
      legacyCollectionClosed: data.get('legacyCollectionClosed') === 'on',
      reason: value('reason'),
    });
  }

  return (
    <form className="space-y-4" onSubmit={submit} aria-label="Start monthly billing">
      <AdminFieldGroup columns={2}>
        <AdminField id={`${id}-family`} label="Billing family" required>
          <AdminNativeSelect
            id={`${id}-family`}
            name="billingFamilyId"
            required
            value={familyId}
            onChange={(event) => setFamilyId(event.target.value)}
          >
            <option value="" disabled>
              Choose the paying family
            </option>
            {classroom.billingFamilyIds.map((optionId) => (
              <option key={optionId} value={optionId}>
                {lookupName(familyNames, optionId)}
              </option>
            ))}
          </AdminNativeSelect>
        </AdminField>
        <AdminField id={`${id}-option`} label="Payment option">
          <AdminNativeSelect
            id={`${id}-option`}
            value={option}
            onChange={(event) => setOption(event.target.value as TutoringPaymentOption)}
          >
            <option value="lesson_credit">Lesson credit (pay before)</option>
            <option value="pay_after">Pay after lessons</option>
          </AdminNativeSelect>
        </AdminField>
        <AdminField id={`${id}-start`} label="Billing starts">
          <Input
            id={`${id}-start`}
            type="date"
            name="billingStartDate"
            defaultValue={classroom.proposedBillingStartDate ?? ''}
          />
        </AdminField>
        {option === 'pay_after' && (
          <>
            <LookupSelect
              key={familyId}
              id={`${id}-guardian`}
              name="payingGuardianAccountId"
              label="Paying guardian"
              required
              options={lookupOptions.guardians(lookups, familyId || null)}
            />
            <AdminField id={`${id}-terms`} label="Accepted terms version" required>
              <Input id={`${id}-terms`} name="termsVersion" required maxLength={64} />
            </AdminField>
          </>
        )}
        <AdminField
          id={`${id}-credit`}
          label={`Unused legacy credit (${classroom.currency ?? 'currency'})`}
          error={problem}
        >
          <Input
            id={`${id}-credit`}
            name="openingCredit"
            inputMode="decimal"
            placeholder="0.00"
            aria-invalid={problem ? true : undefined}
          />
        </AdminField>
        <AdminField id={`${id}-reference`} label="Legacy reference">
          <Input id={`${id}-reference`} name="openingCreditReference" maxLength={200} />
        </AdminField>
        <AdminField id={`${id}-reason`} label="Reason" required className="sm:col-span-2">
          <Input
            id={`${id}-reason`}
            name="reason"
            required
            minLength={3}
            maxLength={1000}
          />
        </AdminField>
        <AdminToggleField
          id={`${id}-closed`}
          label="The legacy payment link and balance are closed, so the family is not charged twice."
          className="sm:col-span-2"
        >
          <AdminNativeCheckbox
            id={`${id}-closed`}
            name="legacyCollectionClosed"
            required
          />
        </AdminToggleField>
      </AdminFieldGroup>
      <AdminFormActions>
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <AdminSubmitButton pending={busy}>Start monthly billing</AdminSubmitButton>
      </AdminFormActions>
    </form>
  );
}

const COLUMNS = 5;

/** Family price and tutor pay for one lesson, or a dash when no price is set. */
function Price({ minor, currency }: { minor?: number; currency: string | null }) {
  return minor !== undefined && currency ? (
    <span className="tabular-nums">{formatMinor(minor, currency)}</span>
  ) : (
    <span className="text-muted-foreground">—</span>
  );
}

/** TASK-041: move existing classrooms onto monthly billing, with a dry run first. */
export function ActivationPanel({ ops }: { ops: BillingOperationsApi }) {
  const [dryRun, setDryRun] = useState<ClassroomActivationDryRunVM>();
  const [loading, setLoading] = useState(true);
  const [activating, setActivating] = useState<ClassroomActivationPreviewVM>();
  const { busy, error, notice, run } = useStaffAction();
  const lookups = useBillingLookups(ops);

  const load = useCallback(async () => {
    setLoading(true);
    const result = await run(() => ops.activationDryRun(), {
      fallback: 'Could not load classrooms awaiting activation.',
      keepMessages: true,
    });
    if (result) setDryRun(result);
    setLoading(false);
  }, [ops, run]);

  useEffect(() => {
    void load();
  }, [load]);

  async function activate(
    learningSpaceId: string,
    input: Parameters<BillingOperationsApi['activateClassroom']>[1],
  ) {
    const result = await run(() => ops.activateClassroom(learningSpaceId, input), {
      fallback: 'Could not start monthly billing for this classroom.',
      done: (outcome) => `Monthly billing starts ${outcome.billingStartDate}.`,
    });
    if (result) {
      setActivating(undefined);
      await load();
    }
  }

  const classrooms = dryRun?.classrooms ?? [];
  const firstLoad = loading && !dryRun;

  return (
    <AdminEditorPanel
      title="Classrooms to activate"
      description={
        dryRun?.manualChecks.length
          ? dryRun.manualChecks.join(' ')
          : 'Move existing classrooms onto monthly billing. Each one is checked first; nothing is charged until billing starts.'
      }
    >
      {!activating && <ActionStatus error={error} notice={notice} />}

      {dryRun && !loading && classrooms.length === 0 ? (
        <AdminEmptyState
          title="Every classroom is already on monthly billing"
          description="Classrooms that still need activating will appear here."
        />
      ) : (
        <AdminTableCard
          loading={loading && !!dryRun}
          loadingLabel="Refreshing classrooms"
          toolbar={
            <>
              <p className="text-sm text-muted-foreground">
                {dryRun
                  ? `${dryRun.summary.ready} of ${dryRun.summary.classrooms} are ready.${
                      dryRun.truncated ? ' Only the first classrooms are shown.' : ''
                    }`
                  : 'Checking classrooms…'}
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={loading}
                onClick={() => void load()}
              >
                <RefreshCw className="size-4" aria-hidden />
                Refresh
              </Button>
            </>
          }
        >
          <Table
            className={ADMIN_TABLE_CLASS}
            aria-label="Classrooms awaiting activation"
          >
            <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
              <TableRow>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
                  Classroom
                </TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>
                  Family price / lesson
                </TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>
                  Tutor pay / lesson
                </TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Status</TableHead>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6 text-right')}>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {firstLoad ? (
                <AdminTableRowsSkeleton
                  rows={4}
                  columns={COLUMNS}
                  label="Loading classrooms…"
                />
              ) : (
                classrooms.map((classroom) => (
                  <TableRow
                    key={`${classroom.learningSpaceId}:${classroom.learnerProfileId}`}
                    className={ADMIN_TABLE_ROW_CLASS}
                  >
                    <TableCell className="py-3 pl-6">
                      <p className="font-medium">{classroom.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {[
                          classroom.learnerName,
                          classroom.group ? 'Group class' : null,
                          classroom.lessonMinutes
                            ? `${classroom.lessonMinutes}-minute lessons`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </TableCell>
                    <TableCell>
                      <Price
                        minor={classroom.lessonPrice?.familyPriceMinor}
                        currency={classroom.currency}
                      />
                    </TableCell>
                    <TableCell>
                      <Price
                        minor={classroom.lessonPrice?.tutorPayMinor}
                        currency={classroom.currency}
                      />
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {classroom.ready && <Badge>Ready</Badge>}
                        {classroom.issues.map((issue) => (
                          <Badge key={issue} variant="secondary">
                            {ACTIVATION_ISSUE_LABELS[issue]}
                          </Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="pr-6 text-right">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!canActivate(classroom)}
                        aria-label={`Activate ${activationName(classroom)}`}
                        onClick={() => setActivating(classroom)}
                      >
                        Activate…
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </AdminTableCard>
      )}

      {activating && (
        <Dialog open onOpenChange={(open) => !open && !busy && setActivating(undefined)}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>Start monthly billing</DialogTitle>
              <DialogDescription>
                {activationName(activating)}: choose who pays and how. Any unused legacy
                credit carries over, and the old payment link must be closed first.
              </DialogDescription>
            </DialogHeader>
            <ActionStatus error={error} notice="" />
            <ActivateForm
              classroom={activating}
              lookups={lookups}
              busy={busy}
              onActivate={(input) => void activate(activating.learningSpaceId, input)}
              onCancel={() => setActivating(undefined)}
            />
          </DialogContent>
        </Dialog>
      )}
    </AdminEditorPanel>
  );
}
