'use client';

import type {
  BillingSettingsOverviewVM,
  ClassOfferingRowVM,
} from '@iconicedu/shared-types';
import { FieldLegend, FieldSet } from '@iconicedu/ui-web';
import {
  Check,
  currentOf,
  dated,
  Field,
  Group,
  muted,
  optionalBps,
  optionalInt,
  Section,
  Select,
  text,
} from './effective-settings';
import type { PublishBillingSetting } from './use-billing-settings';

/** Lesson lengths the API accepts (15 to 240 minutes), in 15-minute steps. */
const LESSON_MINUTE_OPTIONS = Array.from({ length: 16 }, (_, index) => {
  const minutes = (index + 1) * 15;
  return { value: String(minutes), label: `${minutes} minutes` };
});

const PAYMENT_OPTION_LABELS: Record<string, string> = {
  lesson_credit: 'Lesson credit',
  pay_after: 'Pay after lessons',
};

const FIRST_PURCHASE_LABELS: Record<string, string> = {
  first_lesson: 'First lesson',
  rest_of_month: 'Rest of month',
  this_and_next_month: 'This and next month',
  lesson_count: 'Set number of lessons',
};

const MEETING_PROVIDER_LABELS: Record<string, string> = { daily: 'Daily', zoom: 'Zoom' };

/**
 * The class offering for all subjects (`subjectId` null, in Payments settings) or for
 * one subject, on its page. A subject without its own uses the all-subjects one.
 */
export function ClassOfferingSection({
  data,
  subjectId,
  publish,
  readOnly,
}: {
  data: BillingSettingsOverviewVM;
  subjectId: string | null;
  publish: PublishBillingSetting;
  readOnly?: boolean;
}) {
  const own = subjectId !== null;
  const rows = data.offerings.filter((row) => row.subjectId === subjectId);
  const shared = currentOf(data.offerings.filter((row) => row.subjectId === null));
  return (
    <Section<ClassOfferingRowVM>
      title={own ? 'Class offering' : 'Class offering for all subjects'}
      description={
        own
          ? 'Lesson length, booking options and first purchases for this subject. Once a subject has its own, changes to the all-subjects offering no longer reach it.'
          : 'Lesson length, booking options and first purchases for every subject without its own.'
      }
      addLabel={
        rows.length ? 'Change offering' : own ? 'Set its own offering' : 'New offering'
      }
      changeTitle="Change offering"
      submitLabel="Publish offering"
      today={data.today}
      rows={rows}
      rowName={(row) => `offering from ${row.effectiveFrom}`}
      newSeed={currentOf(rows) ?? shared}
      readOnly={readOnly}
      empty={
        !own
          ? 'No class offering yet. Booking stays closed until you publish one.'
          : shared
            ? `Uses the all-subjects offering: ${shared.durationMinutes}-minute lessons, ${PAYMENT_OPTION_LABELS[shared.defaultPaymentOption]?.toLowerCase()}.`
            : 'No offering for this subject, and none for all subjects yet.'
      }
      columns={[
        {
          header: 'Lessons',
          cell: (row) =>
            `${row.durationMinutes} min${row.baseMinutes !== row.durationMinutes ? ` · rate per ${row.baseMinutes} min` : ''}`,
        },
        {
          header: 'Payment',
          cell: (row) =>
            PAYMENT_OPTION_LABELS[row.defaultPaymentOption] ?? row.defaultPaymentOption,
        },
        {
          header: 'First purchase',
          cell: (row) =>
            FIRST_PURCHASE_LABELS[row.defaultFirstPurchase] ?? row.defaultFirstPurchase,
        },
        {
          header: 'Introductory offer',
          cell: (row) =>
            row.introductoryOffer === 'first_recurring_lesson_free'
              ? 'First lesson free'
              : row.introductoryOffer === 'first_week_free'
                ? 'First week free'
                : muted('None'),
        },
        {
          header: 'Meetings',
          cell: (row) =>
            row.meetingProvider
              ? MEETING_PROVIDER_LABELS[row.meetingProvider]
              : muted('Default'),
        },
      ]}
      onSubmit={(fields) => {
        const allowed = ([] as string[]).concat(fields['allowedFirstPurchases[]'] ?? []);
        return publish('/settings/offerings', {
          ...dated(fields),
          subjectId: subjectId ?? undefined,
          durationMinutes: Number(text(fields, 'durationMinutes')),
          baseMinutes: Number(text(fields, 'baseMinutes')),
          defaultPaymentOption: text(fields, 'defaultPaymentOption'),
          allowedFirstPurchases: allowed,
          defaultFirstPurchase: text(fields, 'defaultFirstPurchase'),
          firstPurchaseLessonCount: allowed.includes('lesson_count')
            ? optionalInt(text(fields, 'firstPurchaseLessonCount'))
            : undefined,
          meetingProvider: text(fields, 'meetingProvider'),
          introductoryOffer: text(fields, 'introductoryOffer') || 'none',
          cancellationCutoffHours: optionalInt(text(fields, 'cancellationCutoffHours')),
          lateCancellationBillable: text(fields, 'lateCancellationBillable') === 'true',
          noShowBillable: text(fields, 'noShowBillable') === 'true',
          lateCancelAllowancePerMonth: optionalInt(
            text(fields, 'lateCancelAllowancePerMonth'),
          ),
          lateCancelMakeUpDays: optionalInt(text(fields, 'lateCancelMakeUpDays')),
          familyMoveNoticeHours: optionalInt(text(fields, 'familyMoveNoticeHours')),
          lateCancelTutorShareBps: optionalBps(
            text(fields, 'lateCancelTutorSharePercent'),
          ),
        });
      }}
    >
      {(seed) => {
        const allowed = seed?.allowedFirstPurchases ?? ['first_lesson', 'rest_of_month'];
        return (
          <>
            <Group legend="Lessons">
              <Select
                label="Meeting provider"
                name="meetingProvider"
                defaultValue={seed?.meetingProvider ?? 'daily'}
                options={[
                  { value: 'daily', label: 'Daily' },
                  { value: 'zoom', label: 'Zoom' },
                ]}
              />
              <Select
                label="Lesson length"
                name="durationMinutes"
                defaultValue={String(seed?.durationMinutes ?? 60)}
                options={LESSON_MINUTE_OPTIONS}
              />
              <Select
                label="Rate is per"
                name="baseMinutes"
                defaultValue={String(seed?.baseMinutes ?? 60)}
                options={LESSON_MINUTE_OPTIONS}
              />
            </Group>
            <Group
              legend="Payment and first purchase"
              description="How families pay, and what they buy when they first book."
            >
              <Select
                label="Default payment option"
                name="defaultPaymentOption"
                defaultValue={seed?.defaultPaymentOption ?? 'lesson_credit'}
                options={Object.entries(PAYMENT_OPTION_LABELS).map(([value, label]) => ({
                  value,
                  label,
                }))}
              />
              <Select
                label="Default first purchase"
                name="defaultFirstPurchase"
                defaultValue={seed?.defaultFirstPurchase ?? 'rest_of_month'}
                options={[
                  'rest_of_month',
                  'first_lesson',
                  'this_and_next_month',
                  'lesson_count',
                ].map((value) => ({ value, label: FIRST_PURCHASE_LABELS[value]! }))}
              />
              <FieldSet className="gap-2">
                <FieldLegend variant="label">Allowed first purchases</FieldLegend>
                {Object.entries(FIRST_PURCHASE_LABELS).map(([value, label]) => (
                  <Check
                    key={value}
                    label={label}
                    name="allowedFirstPurchases[]"
                    value={value}
                    defaultChecked={allowed.includes(value)}
                  />
                ))}
              </FieldSet>
              <Field
                label="Lessons in the set number"
                name="firstPurchaseLessonCount"
                type="number"
                min="1"
                suffix="lessons"
                defaultValue={seed?.firstPurchaseLessonCount ?? undefined}
              />
            </Group>
            <Group
              legend="Cancellations"
              description="Classes keep the rules they were booked with. The allowance forgives late cancellations: the family is not charged and can take a make-up, and the academy pays the tutor a share for the time kept free. The tutor earns the rest if the make-up is taught. A tutor’s own approved terms replace the allowance for their new classes."
            >
              <Field
                label="Free cancellation until"
                name="cancellationCutoffHours"
                type="number"
                min="0"
                suffix="hours before"
                defaultValue={seed?.cancellationCutoffHours ?? 24}
              />
              <Check
                label="Charge late cancellations"
                name="lateCancellationBillable"
                defaultChecked={seed?.lateCancellationBillable ?? true}
              />
              <Check
                label="Charge missed lessons"
                name="noShowBillable"
                defaultChecked={seed?.noShowBillable ?? true}
              />
              <Field
                label="Late cancellations forgiven each month (0 for none)"
                name="lateCancelAllowancePerMonth"
                type="number"
                min="0"
                suffix="per class"
                defaultValue={seed?.lateCancelAllowancePerMonth ?? 0}
              />
              <Field
                label="Make-up within"
                name="lateCancelMakeUpDays"
                type="number"
                min="1"
                suffix="days"
                defaultValue={seed?.lateCancelMakeUpDays ?? 14}
              />
              <Field
                label="Tutor’s share of a forgiven lesson"
                name="lateCancelTutorSharePercent"
                type="number"
                min="0"
                suffix="%"
                defaultValue={(seed?.lateCancelTutorShareBps ?? 5000) / 100}
              />
              <Field
                label="Notice to move a lesson or take a make-up"
                name="familyMoveNoticeHours"
                type="number"
                min="0"
                suffix="hours"
                defaultValue={seed?.familyMoveNoticeHours ?? 24}
              />
            </Group>
            <Group legend="Introductory offer">
              <Select
                label="Weekly class offer"
                name="introductoryOffer"
                defaultValue={seed?.introductoryOffer ?? 'none'}
                options={[
                  { value: 'none', label: 'No introductory offer' },
                  {
                    value: 'first_recurring_lesson_free',
                    label: 'First lesson free',
                  },
                  {
                    value: 'first_week_free',
                    label: 'First week free (up to 2 lessons)',
                  },
                ]}
              />
              <p className="text-sm text-muted-foreground">
                Lesson 1 of the real weekly class, on prepaid or pay-after. Once per
                learner and subject; the academy funds the tutor’s normal pay.
              </p>
            </Group>
          </>
        );
      }}
    </Section>
  );
}
