import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/**
 * ADR-026: a tutor's pay currency can only change while no family has them
 * booked.
 *
 * A booking reads the tutor's rate as of its quote (`approvedAt <= quotedAt`)
 * and, after a switch, only in the new currency. Every rate in the new
 * currency is newer than the booking, so its lessons would find no rate and
 * could not be charged. A switch in the current month would also leave the
 * lessons from the 1st until the new rates start without one.
 *
 * So the switch is refused while the tutor (as booked, or through a tutor
 * change) teaches an active or paused enrollment, teaches one withdrawn after
 * the new currency starts (its lessons before the withdrawal fall in the new
 * currency and may not be charged yet), or has a booking hold waiting.
 */
export async function assertPayCurrencyChangeAllowed(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  input: { orgId: string; tutorProfileId: string; effectiveMonth: Date; now: Date },
) {
  const { orgId, tutorProfileId, effectiveMonth, now } = input;
  const [counts] = await db.$queryRaw<
    Array<{ enrollments: number; withdrawn: number; holds: number }>
  >`
    with taught as (
      select enrollment.id, enrollment.status
        from public.tutoring_enrollments enrollment
       where enrollment.org_id = ${orgId}::uuid
         and (enrollment.tutor_profile_id = ${tutorProfileId}::uuid
           or exists (
             select 1 from public.tutoring_enrollment_changes change
              where change.org_id = enrollment.org_id
                and change.enrollment_id = enrollment.id
                and change.kind = 'tutor'
                and change.tutor_profile_id = ${tutorProfileId}::uuid))
    )
    select
      (select count(*)::int from taught where status in ('active', 'paused')) as enrollments,
      (select count(*)::int from taught
        where status = 'withdrawn'
          and exists (
            select 1 from public.tutoring_enrollment_changes withdrawal
             where withdrawal.org_id = ${orgId}::uuid
               and withdrawal.enrollment_id = taught.id
               and withdrawal.kind = 'withdrawal'
               and withdrawal.effective_from > ${effectiveMonth}::date)) as withdrawn,
      (select count(*)::int from public.booking_holds hold
        where hold.org_id = ${orgId}::uuid
          and hold.tutor_profile_id = ${tutorProfileId}::uuid
          and hold.status = 'held'
          and hold.expires_at > ${now}) as holds
  `;
  const enrollments = counts?.enrollments ?? 0;
  const withdrawn = counts?.withdrawn ?? 0;
  const holds = counts?.holds ?? 0;
  if (!enrollments && !withdrawn && !holds) return;
  const plural = (count: number, one: string, many: string) =>
    `${count} ${count === 1 ? one : many}`;
  const booked = [
    enrollments ? `${plural(enrollments, 'class', 'classes')} active or paused` : '',
    withdrawn
      ? `${plural(withdrawn, 'class', 'classes')} withdrawn after the new currency would start`
      : '',
    holds ? `${plural(holds, 'booking hold', 'booking holds')} waiting` : '',
  ]
    .filter(Boolean)
    .join(', ');
  throw new ConflictException(
    `The tutor's pay currency can't change while families have them booked (${booked}): those lessons are priced in the current currency. End or move active classes first${
      withdrawn ? ', and start the new currency in a month after the last withdrawal' : ''
    }.`,
  );
}
