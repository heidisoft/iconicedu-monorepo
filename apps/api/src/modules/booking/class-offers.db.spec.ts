/**
 * ADR-032 §7 against a real Postgres with the Supabase migrations applied: a tutor
 * offers a new weekly class to a family they teach, the time is held with no learner,
 * and the family chooses a child to turn the offer into an ordinary booking hold.
 * Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest class-offers.db
 *
 * Each test runs in one rolled-back transaction.
 */
import { randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { ClassroomActivationService } from '@iconicedu/api/modules/booking/classroom-activation.service';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { SchedulesService } from '@iconicedu/api/modules/schedules/schedules.service';
import {
  fixedOccurrences,
  Rollback,
  scopedClient,
  seedExistingClassroom,
  type ExistingClassroom,
  type Tx,
} from '../../../test/existing-classroom.db-fixture';
import { BookingConflictGuard } from './booking-conflict-guard';
import { BookingHoldsService } from './booking-holds.service';
import { ClassOffersService } from './class-offers.service';
import { ClassroomProvisioningService } from './classroom-provisioning.service';

jest.mock('@iconicedu/api/modules/billing/require-billing-staff', () => ({
  requireBillingStaff: jest.fn(),
}));
const { requireBillingStaff } = jest.requireMock(
  '@iconicedu/api/modules/billing/require-billing-staff',
) as { requireBillingStaff: jest.Mock };

// Calendar occupancy is read through Supabase; without it the calendar reads as empty.
jest.mock('@iconicedu/api/lib/supabase/service', () => {
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return jest.requireActual('@iconicedu/api/lib/supabase/service');
  }
  const empty = Promise.resolve({ data: [], error: null });
  const chain: Record<string, unknown> = {};
  for (const method of ['from', 'select', 'eq', 'in', 'is', 'order'])
    chain[method] = () => chain;
  chain.returns = () => empty;
  chain.then = (resolve: (value: unknown) => unknown) => empty.then(resolve);
  return { createSupabaseServiceClient: () => chain };
});

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

const YEAR = new Date().getUTCFullYear() + 1;
const at = (iso: string) => new Date(iso);
/** Tuesdays at 17:00 UTC: the class the tutor already teaches. */
const WEEKLY = Array.from({ length: 31 }, (_, day) =>
  at(`${YEAR}-01-${String(day + 1).padStart(2, '0')}T17:00:00.000Z`),
).filter((date) => date.getUTCDay() === 2);
/** The Monday the test runs on, at noon UTC. */
const NOW = (() => {
  const monday = new Date(Date.UTC(YEAR, 0, 1, 12));
  monday.setUTCDate(1 + ((8 - monday.getUTCDay()) % 7));
  return monday;
})();
/** The week after the 7-day notice, and its Wednesday at 10:00 UTC. */
const WEEK_START = new Date(NOW.getTime() + 7 * 86_400_000).toISOString().slice(0, 10);
const WEDNESDAY = new Date(
  Date.parse(`${WEEK_START}T10:00:00.000Z`) + 2 * 86_400_000,
).toISOString();

type Ids = ExistingClassroom & {
  tutorAuth: string;
  sibling: string;
  noGrade: string;
};

interface Services {
  offers: ClassOffersService;
  holds: BookingHoldsService;
}

describeDb('tutor class offers (database)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(() => jest.clearAllMocks());

  async function addChild(
    tx: Tx,
    seeded: ExistingClassroom,
    name: string,
    grade?: string,
  ) {
    const account = randomUUID();
    const profile = randomUUID();
    await tx.$executeRaw`insert into public.accounts (id, org_id, status)
      values (${account}::uuid, ${seeded.org}::uuid, 'active')`;
    await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind, display_name)
      values (${profile}::uuid, ${seeded.org}::uuid, ${account}::uuid, 'child', ${name})`;
    await tx.$executeRaw`insert into public.child_profiles (profile_id, org_id)
      values (${profile}::uuid, ${seeded.org}::uuid)`;
    if (grade)
      await tx.$executeRaw`insert into public.child_profile_grade_level (org_id, profile_id, grade_id)
        values (${seeded.org}::uuid, ${profile}::uuid, ${grade})`;
    await tx.$executeRaw`insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
      values (${seeded.org}::uuid, ${seeded.family}::uuid, ${seeded.guardian}::uuid, ${account}::uuid, 'guardian')`;
    return profile;
  }

  async function inRollback(
    run: (services: Services, tx: Tx, ids: Ids) => Promise<void>,
  ) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const seeded = await seedExistingClassroom(tx, { firstLessonAt: WEEKLY[0]! });
          const scoped = scopedClient(tx);
          requireBillingStaff.mockResolvedValue(seeded.staff);
          await tx.$executeRaw`insert into public.class_schedule_recurrence
              (org_id, schedule_id, frequency, interval, timezone, raw_rrule, byminute, byhour, byday)
            values (${seeded.org}::uuid, ${seeded.schedule}::uuid, 'weekly', 1, 'UTC',
                    'FREQ=WEEKLY;BYMINUTE=0;BYHOUR=17;BYDAY=TU;WKST=MO',
                    array[0], array[17], array['TU']::public.rrule_byday[])`;
          await tx.$executeRaw`update public.profiles set timezone = 'UTC', display_name = 'Tia'
            where org_id = ${seeded.org}::uuid and id = ${seeded.tutor}::uuid`;
          await tx.$executeRaw`update public.profiles set display_name = 'Ana Silva'
            where org_id = ${seeded.org}::uuid and id = ${seeded.learner}::uuid`;
          // The tutor teaches Algebra in grade 6 and grade 7, 10:00 UTC every day.
          await tx.$executeRaw`insert into public.educator_profile_subjects (org_id, profile_id, subject)
            values (${seeded.org}::uuid, ${seeded.tutor}::uuid, 'Algebra')`;
          await tx.$executeRaw`insert into public.educator_profile_grade_levels (org_id, profile_id, grade_id, grade_label)
            values (${seeded.org}::uuid, ${seeded.tutor}::uuid, 'grade-6', 'Grade 6'),
                   (${seeded.org}::uuid, ${seeded.tutor}::uuid, 'grade-7', 'Grade 7')`;
          const hours = JSON.stringify(
            Object.fromEntries(
              ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => [day, [10]]),
            ),
          );
          await tx.$executeRaw`insert into public.educator_availabilities
              (org_id, profile_id, class_types, availability)
            values (${seeded.org}::uuid, ${seeded.tutor}::uuid, array['one-one'], ${hours}::jsonb)`;
          const tutorAuth = randomUUID();
          await tx.$executeRaw`insert into auth.users (id, email)
            values (${tutorAuth}::uuid, ${tutorAuth + '@example.invalid'})`;
          await tx.$executeRaw`update public.accounts set auth_user_id = ${tutorAuth}::uuid,
              status = 'active'
            where id = ${seeded.tutorAccount}::uuid`;
          // The learner the tutor teaches has a child profile, like any booked learner.
          await tx.$executeRaw`insert into public.child_profiles (profile_id, org_id)
            values (${seeded.learner}::uuid, ${seeded.org}::uuid)`;
          await tx.$executeRaw`insert into public.child_profile_grade_level (org_id, profile_id, grade_id)
            values (${seeded.org}::uuid, ${seeded.learner}::uuid, 'grade-6')`;
          const activation = new ClassroomActivationService(scoped);
          activation.useOccurrenceLister(fixedOccurrences(WEEKLY));
          await activation.activate('auth', seeded.org, seeded.classroom, {
            billingFamilyId: seeded.family,
            billingStartDate: `${YEAR}-01-01`,
            legacyCollectionClosed: true,
            reason: 'Moving the family off the legacy payment link',
            paymentOption: 'lesson_credit',
            openingCreditMinor: 60000,
            openingCreditReference: 'legacy-balance',
          });
          const sibling = await addChild(tx, seeded, 'Maya Silva', 'grade-7');
          const noGrade = await addChild(tx, seeded, 'Leo Silva');
          const guard = new BookingConflictGuard(scoped);
          const holds = new BookingHoldsService(
            scoped,
            new ClassroomProvisioningService(
              scoped,
              new SchedulesService(undefined, guard),
            ),
          );
          const offers = new ClassOffersService(scoped, holds);
          offers.now = () => NOW;
          await run({ offers, holds }, tx, { ...seeded, tutorAuth, sibling, noGrade });
          await tx.$executeRaw`set constraints all immediate`;
          throw new Rollback();
        },
        { timeout: 120_000 },
      ),
    ).rejects.toThrow(Rollback);
  }

  const allow = (tx: Tx, ids: Ids, settings: Record<string, unknown> = {}) =>
    tx.$executeRaw`insert into public.tutor_option_rules
        (org_id, option, scope, enabled, settings, created_by_account_id, effective_from, created_at)
      values (${ids.org}::uuid, 'offer_classes', 'organization', true,
              ${JSON.stringify(settings)}::jsonb, ${ids.staff}::uuid,
              clock_timestamp() - interval '1 year', clock_timestamp())`;

  const notices = (tx: Tx, ids: Ids) =>
    tx.$queryRaw<Array<{ verb: string }>>`
      select payload->>'verb' as verb from public.event_outbox
       where org_id = ${ids.org}::uuid and payload->>'verb' like 'billing.class_offer.%'
    `.then((rows) => rows.map((row) => row.verb).sort());

  const claims = (tx: Tx, ids: Ids, offerId: string) =>
    tx.$queryRaw<Array<{ active: boolean; learner: string | null }>>`
      select active, learner_profile_id as learner from public.booking_occurrence_claims
       where org_id = ${ids.org}::uuid and class_offer_id = ${offerId}::uuid
    `;

  async function offer(services: Services, ids: Ids, gradeId = 'grade-7') {
    return services.offers.offer(ids.tutorAuth, ids.org, {
      familyId: ids.family,
      subjectId: ids.subject,
      gradeId,
      firstLessonAt: WEDNESDAY,
      childNameHint: 'Maya',
      note: 'Ana mentioned her sister would like help too.',
      operationKey: `offer-${randomUUID()}`,
    });
  }

  it('lists the families the tutor teaches, and is off until the academy turns it on', async () => {
    await inRollback(async (services, tx, ids) => {
      const before = await services.offers.tutorList(ids.tutorAuth, ids.org);
      expect(before.families).toEqual([
        { familyId: ids.family, label: 'Ana’s family', hasWaitingOffer: false },
      ]);
      expect(before.subjects).toEqual([
        { subjectId: ids.subject, name: 'Algebra', allowed: false },
      ]);
      expect(before.grades.map((grade) => grade.label)).toEqual(['Grade 6', 'Grade 7']);
      await expect(offer(services, ids)).rejects.toBeInstanceOf(ForbiddenException);

      await allow(tx, ids);
      const times = await services.offers.tutorTimes(ids.tutorAuth, ids.org, {
        familyId: ids.family,
        subjectId: ids.subject,
        gradeId: 'grade-7',
        weekStart: WEEK_START,
      });
      expect(times.unavailable).toBeNull();
      expect(times.times.map((time) => time.firstLessonAt)).toContain(WEDNESDAY);
      // A grade the tutor doesn't teach has no times.
      const otherGrade = await services.offers.tutorTimes(ids.tutorAuth, ids.org, {
        familyId: ids.family,
        subjectId: ids.subject,
        gradeId: 'grade-12',
        weekStart: WEEK_START,
      });
      expect(otherGrade).toMatchObject({ unavailable: 'no_tutor_hours', times: [] });
    });
  });

  it('holds the tutor’s weekly time with no learner, one offer per family at a time', async () => {
    await inRollback(async (services, tx, ids) => {
      await allow(tx, ids);
      const made = await offer(services, ids);
      expect(made).toMatchObject({
        status: 'awaiting_family',
        familyLabel: 'Ana’s family',
        recurrenceWeekday: 'WE',
        recurrenceLocalTime: '10:00',
        childNameHint: 'Maya',
        gradeLabel: 'Grade 7',
      });
      expect(made.lessonCount).toBeGreaterThan(1);
      const held = await claims(tx, ids, made.offerId);
      expect(held).toHaveLength(made.lessonCount);
      expect(held.every((claim) => claim.active && claim.learner === null)).toBe(true);
      expect(await notices(tx, ids)).toEqual(['billing.class_offer.received']);

      // The time is gone from the tutor's free times, and one offer at a time.
      const times = await services.offers.tutorTimes(ids.tutorAuth, ids.org, {
        familyId: ids.family,
        subjectId: ids.subject,
        gradeId: 'grade-7',
        weekStart: WEEK_START,
      });
      expect(times.times.map((time) => time.firstLessonAt)).not.toContain(WEDNESDAY);
      await expect(offer(services, ids)).rejects.toBeInstanceOf(ConflictException);
    });
  });

  it('turns into an ordinary booking hold for the child the family chooses', async () => {
    await inRollback(async (services, tx, ids) => {
      await allow(tx, ids);
      const made = await offer(services, ids);
      const listed = await services.offers.familyList(
        ids.guardianAuth,
        ids.org,
        ids.family,
      );
      expect(listed.offers).toHaveLength(1);
      const children = Object.fromEntries(
        listed.offers[0]!.children.map((child) => [child.displayName, child.unavailable]),
      );
      expect(children).toEqual({
        'Ana Silva': 'has_class',
        'Leo Silva': 'grade_required',
        'Maya Silva': null,
      });

      const chosen = await services.offers.chooseChild(
        ids.guardianAuth,
        ids.org,
        ids.family,
        made.offerId,
        { learnerProfileId: ids.sibling },
      );
      expect(chosen.offer).toMatchObject({
        status: 'chosen',
        learnerName: 'Maya Silva',
        holdId: chosen.holdId,
        canAnswer: false,
      });
      const hold = await tx.bookingHold.findUniqueOrThrow({
        where: { id: chosen.holdId },
      });
      expect(hold).toMatchObject({
        classOfferId: made.offerId,
        learnerProfileId: ids.sibling,
        billingFamilyId: ids.family,
        createdByKind: 'guardian',
        status: 'held',
      });
      // The hold lasts as long as the offer would have.
      expect(hold.expiresAt.getTime()).toBeGreaterThanOrEqual(Date.parse(made.expiresAt));
      expect((await claims(tx, ids, made.offerId)).some((claim) => claim.active)).toBe(
        false,
      );
      const holdClaims = await tx.$queryRaw<Array<{ learner: string }>>`
        select learner_profile_id as learner from public.booking_occurrence_claims
         where hold_id = ${chosen.holdId}::uuid and active
      `;
      expect(holdClaims.length).toBeGreaterThan(0);
      expect(holdClaims.every((claim) => claim.learner === ids.sibling)).toBe(true);

      // A second tap is the same booking.
      const again = await services.offers.chooseChild(
        ids.guardianAuth,
        ids.org,
        ids.family,
        made.offerId,
        { learnerProfileId: ids.sibling },
      );
      expect(again.holdId).toBe(chosen.holdId);

      // The family gives up the booking: the offer ends and the tutor is told.
      await services.holds.release(ids.guardianAuth, ids.org, chosen.holdId);
      const ended = await tx.tutoringClassOffer.findUniqueOrThrow({
        where: { id: made.offerId },
      });
      expect(ended.status).toBe('declined');
      expect(await notices(tx, ids)).toEqual([
        'billing.class_offer.declined',
        'billing.class_offer.received',
      ]);
    });
  });

  it('is booked when its hold confirms, and the enrollment records the offer', async () => {
    await inRollback(async (services, tx, ids) => {
      await allow(tx, ids);
      const made = await offer(services, ids);
      const { holdId } = await services.offers.chooseChild(
        ids.guardianAuth,
        ids.org,
        ids.family,
        made.offerId,
        { learnerProfileId: ids.sibling },
      );
      await services.holds.confirmWithCredit(ids.guardianAuth, ids.org, holdId);
      const enrollment = await tx.tutoringEnrollment.findFirstOrThrow({
        where: { orgId: ids.org, holdId },
      });
      expect(enrollment.classOfferId).toBe(made.offerId);
      const booked = await tx.tutoringClassOffer.findUniqueOrThrow({
        where: { id: made.offerId },
      });
      expect(booked.status).toBe('booked');
      expect(booked.resolvedAt).not.toBeNull();
      expect(await notices(tx, ids)).toEqual([
        'billing.class_offer.booked',
        'billing.class_offer.received',
      ]);
    });
  });

  it('rechecks the real grade of the child the family chooses (DEC-07)', async () => {
    await inRollback(async (services, tx, ids) => {
      await allow(tx, ids);
      const made = await offer(services, ids);
      await tx.$executeRaw`update public.child_profile_grade_level set grade_id = 'grade-12'
        where org_id = ${ids.org}::uuid and profile_id = ${ids.sibling}::uuid`;
      await expect(
        services.offers.chooseChild(ids.guardianAuth, ids.org, ids.family, made.offerId, {
          learnerProfileId: ids.sibling,
        }),
      ).rejects.toMatchObject({ response: { code: 'grade_not_taught' } });
      // The offer still holds the time.
      expect((await claims(tx, ids, made.offerId)).every((claim) => claim.active)).toBe(
        true,
      );
    });
  });

  it('frees the time when the family declines, the tutor withdraws, or it expires', async () => {
    await inRollback(async (services, tx, ids) => {
      await allow(tx, ids);
      const declined = await offer(services, ids);
      const answer = await services.offers.decline(
        ids.guardianAuth,
        ids.org,
        ids.family,
        declined.offerId,
        { reason: 'Maya has a club on Wednesdays' },
      );
      expect(answer).toMatchObject({
        status: 'declined',
        declineReason: 'Maya has a club on Wednesdays',
      });
      expect(
        (await claims(tx, ids, declined.offerId)).some((claim) => claim.active),
      ).toBe(false);

      const withdrawn = await offer(services, ids);
      await services.offers.withdrawByTutor(ids.tutorAuth, ids.org, withdrawn.offerId);
      expect(
        (await claims(tx, ids, withdrawn.offerId)).some((claim) => claim.active),
      ).toBe(false);

      const lapsed = await offer(services, ids);
      // Its times are in the test's clock; move them before the database's now(). The
      // transition guard keeps created_at fixed, so it is off for this fixture write only.
      await tx.$executeRaw`set local session_replication_role = replica`;
      await tx.$executeRaw`update public.tutoring_class_offers
        set created_at = now() - interval '3 days', expires_at = now() - interval '1 minute'
        where id = ${lapsed.offerId}::uuid`;
      await tx.$executeRaw`set local session_replication_role = origin`;
      const [{ count }] = await tx.$queryRaw<Array<{ count: number }>>`
        select public.expire_class_offers(${ids.org}::uuid) as count
      `;
      expect(count).toBe(1);
      expect((await claims(tx, ids, lapsed.offerId)).some((claim) => claim.active)).toBe(
        false,
      );
      expect(await notices(tx, ids)).toEqual([
        'billing.class_offer.declined',
        'billing.class_offer.expired',
        'billing.class_offer.received',
        'billing.class_offer.received',
        'billing.class_offer.received',
        'billing.class_offer.withdrawn',
      ]);
    });
  });

  it('waits for staff when the academy asks to approve offers', async () => {
    await inRollback(async (services, tx, ids) => {
      await allow(tx, ids, { staffApproval: true });
      const made = await offer(services, ids);
      expect(made.status).toBe('awaiting_staff');
      expect(
        (await services.offers.familyList(ids.guardianAuth, ids.org, ids.family)).offers,
      ).toEqual([]);
      await services.offers.approve('staff-auth', ids.org, made.offerId);
      const listed = await services.offers.familyList(
        ids.guardianAuth,
        ids.org,
        ids.family,
      );
      expect(listed.offers.map((row) => [row.offerId, row.canAnswer])).toEqual([
        [made.offerId, true],
      ]);
      expect(await notices(tx, ids)).toEqual(['billing.class_offer.received']);
    });
  });
});
