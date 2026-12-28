import { Prisma } from '@prisma/client';
import { isValidTimezone } from '@iconicedu/utils';
import type { BillingSettingsOverviewVM, SubjectSetupGap } from '@iconicedu/shared-types';
import { subjectKeySql } from '@iconicedu/api/lib/subjects/subject-key-sql';

/**
 * Whether an active tutor teaches the catalog row aliased `subject` and publishes
 * one-to-one availability. Family booking lists a subject on the same condition.
 */
export function bookableTutorExistsSql(): Prisma.Sql {
  return Prisma.sql`exists (
    select 1
      from public.educator_profile_subjects qualification
      join public.educator_profiles tutor on tutor.org_id = qualification.org_id
       and tutor.profile_id = qualification.profile_id and tutor.deleted_at is null
      join public.profiles profile on profile.org_id = tutor.org_id
       and profile.id = tutor.profile_id and profile.kind = 'educator'
       and profile.deleted_at is null
      join public.accounts account on account.org_id = profile.org_id
       and account.id = profile.account_id and account.status = 'active'
       and account.deleted_at is null
      join public.educator_availabilities availability
        on availability.org_id = tutor.org_id
       and availability.profile_id = tutor.profile_id
       and availability.deleted_at is null
       and 'one-one' = any(availability.class_types)
     where qualification.org_id = subject.org_id and qualification.deleted_at is null
       and ${subjectKeySql('qualification.subject')} = subject.subject_key
  )`;
}

type SetupFacts = Pick<
  BillingSettingsOverviewVM,
  'currency' | 'settings' | 'offerings' | 'pricingDefaults'
> & {
  /** Whether Settings → Classrooms names the provider booked classrooms meet on. */
  hasDefaultMeetingProvider: boolean;
};

/** A current row that gives this subject's lessons a margin; a family price of 0 has ended. */
function setsMargin(row: SetupFacts['pricingDefaults'][number], subjectId: string) {
  const forSubject = row.subjectId === null || row.subjectId === subjectId;
  if (!forSubject) return false;
  if (row.kind === 'organization_margin' || row.kind === 'subject_margin') return true;
  return (
    (row.kind === 'organization_family_price' || row.kind === 'subject_family_price') &&
    row.amount > 0
  );
}

/**
 * What still stops families booking a subject today, in the order to fix it. Follows
 * `readBookingConfiguration` and `buildEffectiveLessonQuote`: a quote needs the
 * subject's default rate even when a tutor rate replaces it, and something that
 * sets the margin: an academy or subject margin, or a family price (ADR-026).
 * A family price set only for some tutors doesn't count, because other tutors
 * of the subject would have no price.
 */
export function subjectSetupGaps(
  facts: SetupFacts,
  subject: { id: string; hasBookableTutor: boolean },
): SubjectSetupGap[] {
  const settings = facts.settings.find((row) => row.current);
  const offerings = facts.offerings.filter((row) => row.current);
  const offering =
    offerings.find((row) => row.subjectId === subject.id) ??
    offerings.find((row) => row.subjectId === null);
  const prices = facts.pricingDefaults.filter(
    (row) => row.current && row.currency === facts.currency,
  );
  const gaps: Array<[SubjectSetupGap, boolean]> = [
    ['billing_rules', !settings || !isValidTimezone(settings.billingTimezone)],
    ['academy_margin', !prices.some((row) => setsMargin(row, subject.id))],
    [
      'default_rate',
      !prices.some(
        (row) =>
          (row.kind === 'subject_rate' && row.subjectId === subject.id) ||
          (row.kind === 'organization_rate' && row.amount > 0),
      ),
    ],
    ['class_offering', !offering],
    ['meeting_provider', !facts.hasDefaultMeetingProvider],
    ['tutor', !subject.hasBookableTutor],
  ];
  return gaps.filter(([, missing]) => missing).map(([gap]) => gap);
}
