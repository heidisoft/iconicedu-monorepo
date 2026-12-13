import type { PrismaClient } from '@prisma/client';
import type { TutorCancellationTermsValues } from '@iconicedu/shared-types';
import { isValidTimezone } from '@iconicedu/utils';
import { newClassNoticeDaysOf } from './booking-notice';

type ConfigurationReader = Pick<
  PrismaClient,
  'orgBillingSetting' | 'tutoringClassOffering'
>;

/**
 * Tenant billing settings and the class offering in effect on a date. A subject's
 * own offering wins over the organization-wide one. Returns null until staff
 * have published both, and while the offering names no meeting provider, so
 * nothing is quoted or booked from code defaults.
 */
export async function readBookingConfiguration(
  reader: ConfigurationReader,
  scope: { orgId: string; subjectId: string; onDate: Date },
) {
  const [settings, offerings] = await Promise.all([
    reader.orgBillingSetting.findFirst({
      where: { orgId: scope.orgId, effectiveFrom: { lte: scope.onDate } },
      orderBy: { effectiveFrom: 'desc' },
    }),
    reader.tutoringClassOffering.findMany({
      where: {
        orgId: scope.orgId,
        effectiveFrom: { lte: scope.onDate },
        OR: [{ subjectId: scope.subjectId }, { subjectId: null }],
      },
      orderBy: { effectiveFrom: 'desc' },
    }),
  ]);
  const offering =
    offerings.find((row) => row.subjectId === scope.subjectId) ??
    offerings.find((row) => row.subjectId === null);
  if (
    !settings ||
    !offering ||
    !offering.meetingProvider ||
    !isValidTimezone(settings.billingTimezone)
  )
    return null;
  return { settings, offering };
}

export type BookingConfiguration = NonNullable<
  Awaited<ReturnType<typeof readBookingConfiguration>>
>;

/** The policy copied onto an enrollment at booking, so later setting changes never rewrite it. */
export function policySnapshotOf(
  { settings, offering }: BookingConfiguration,
  /** The tutor's approved terms (ADR-020), or null for the offering's. */
  tutorTerms: TutorCancellationTermsValues | null = null,
) {
  return {
    offeringId: offering.id,
    durationMinutes: offering.durationMinutes,
    baseMinutes: offering.baseMinutes,
    cancellationCutoffHours: offering.cancellationCutoffHours,
    lateCancellationBillable: offering.lateCancellationBillable,
    /** #370: the late-cancel allowance as at booking. */
    lateCancelAllowancePerMonth:
      tutorTerms?.lateCancelAllowancePerMonth ?? offering.lateCancelAllowancePerMonth,
    lateMovesCount: tutorTerms?.lateMovesCount ?? false,
    familyMoveNoticeHours: offering.familyMoveNoticeHours,
    lateCancelMakeUpDays: offering.lateCancelMakeUpDays,
    lateCancelTutorShareBps: offering.lateCancelTutorShareBps,
    noShowBillable: offering.noShowBillable,
    billingSettingsId: settings.id,
    billingTimezone: settings.billingTimezone,
    completionCutoffDays: settings.completionCutoffDays,
    dueWindowDays: settings.dueWindowDays,
    gracePeriodDays: settings.gracePeriodDays,
    /** TASK-030: how a short lesson is billed, and the cover-up deadline, as at booking. */
    shortLessonPolicy: settings.shortLessonPolicy as 'cover_up' | 'prorate',
    coverUpDeadlineDays: settings.coverUpDeadlineDays,
    /** Tutor notice for the first lesson, rechecked when the booking is confirmed (TASK-040). */
    newClassNoticeDays: newClassNoticeDaysOf({ settings, offering }),
    /** The hosted meeting the booked classroom uses (see classroomLiveSessionConfig). */
    meetingProvider: offering.meetingProvider,
    meetingMode: offering.meetingMode,
  };
}
