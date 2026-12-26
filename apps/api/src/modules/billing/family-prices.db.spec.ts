/**
 * ADR-026 against a real Postgres with the Supabase migrations applied: staff
 * set what families pay per hour for a tutor, and new bookings are priced at it
 * whatever the tutor is paid. Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest family-prices.db
 *
 * Each test runs in one rolled-back transaction.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  Rollback,
  scopedClient,
  seedExistingClassroom,
  type ExistingClassroom,
  type Tx,
} from '../../../test/existing-classroom.db-fixture';
import { BillingPricingService } from './billing-pricing.service';
import { readEffectiveLessonQuotes } from './tutoring-pricing-reader';
import { billingAudit } from '../../../test/billing-audit';

jest.mock('@iconicedu/api/modules/billing/require-billing-staff', () => ({
  requireBillingStaff: jest.fn(),
}));
const { requireBillingStaff } = jest.requireMock(
  '@iconicedu/api/modules/billing/require-billing-staff',
) as { requireBillingStaff: jest.Mock };

// Staff who set prices (ADR-040 §3): who gets family prices is tested live.
beforeEach(() => {
  jest.spyOn(BillingPricingService.prototype, 'seesFamilyPrices').mockResolvedValue(true);
});

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

const YEAR = new Date().getUTCFullYear() + 1;
const LESSON_DATE = `${YEAR}-02-02`;

describeDb('family prices set separately from tutor pay (database)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(() => jest.clearAllMocks());

  async function inRollback(
    run: (
      pricing: BillingPricingService,
      tx: Tx,
      ids: ExistingClassroom,
    ) => Promise<void>,
  ) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const ids = await seedExistingClassroom(tx, {
            firstLessonAt: new Date(`${YEAR}-01-05T17:00:00Z`),
          });
          requireBillingStaff.mockResolvedValue(ids.staff);
          // The tutor teaches Algebra; the subject pays 40.00 an hour, the academy adds 5.00.
          await tx.$executeRaw`insert into public.educator_profile_subjects (org_id, profile_id, subject)
            values (${ids.org}::uuid, ${ids.tutor}::uuid, 'Algebra')`;
          await run(new BillingPricingService(scopedClient(tx)), tx, ids);
          throw new Rollback();
        },
        { timeout: 120_000 },
      ),
    ).rejects.toThrow(Rollback);
  }

  /** One hour with the tutor as slot search prices it for a new booking. */
  async function bookingQuote(tx: Tx, ids: ExistingClassroom, quotedAt = new Date()) {
    const quotes = await readEffectiveLessonQuotes(
      tx.tutoringPricingSetting,
      {
        orgId: ids.org,
        currency: 'USD',
        subjectId: ids.subject,
        qualifiedTutorProfileId: ids.tutor,
        quotedAt,
        baseMinutes: 60,
        lessonMinutes: 60,
      },
      [LESSON_DATE],
    );
    return quotes.get(LESSON_DATE)?.snapshot;
  }

  const publish = (
    pricing: BillingPricingService,
    ids: ExistingClassroom,
    amount: number,
    extra: { subjectId?: string; effectiveFrom?: string } = {},
  ) =>
    pricing.publishTutorFamilyPricing('staff-auth', ids.org, ids.tutor, {
      currency: 'USD',
      method: amount === 0 ? 'none' : 'fixed_rate',
      amount,
      effectiveFrom: extra.effectiveFrom ?? `${YEAR}-01-01`,
      reason: 'Agreed price for this tutor',
      ...(extra.subjectId ? { subjectId: extra.subjectId } : {}),
    });

  it('prices a new booking with the tutor at their family price, and shows staff the split', () =>
    inRollback(async (pricing, tx, ids) => {
      const before = await bookingQuote(tx, ids);
      expect(before).toMatchObject({
        familySubtotalMinor: 4500,
        marginSource: 'organization',
      });

      const published = await publish(pricing, ids, 1500 + 4000 + 1000);
      expect(requireBillingStaff).toHaveBeenCalledWith(
        'staff-auth',
        ids.org,
        'billing.settings',
      );
      expect(await bookingQuote(tx, ids)).toMatchObject({
        tutorPayMinor: 4000,
        marginMinor: 2500,
        familySubtotalMinor: 6500,
        marginSource: 'tutor_family_price',
        marginSettingId: published!.id,
      });

      const audit = await billingAudit(tx).findFirstOrThrow({
        where: { orgId: ids.org, action: 'tutor_family_price_published' },
      });
      expect(audit).toMatchObject({
        actorId: ids.staff,
        reason: 'Agreed price for this tutor',
      });

      // A price for the tutor in this subject beats their price for all subjects.
      await publish(pricing, ids, 6000, { subjectId: ids.subject });
      const view = await pricing.listTutorRates(
        'staff-auth',
        ids.org,
        ids.tutor,
        'USD',
        LESSON_DATE,
      );
      expect(view.familyPricing?.current).toEqual({
        method: 'fixed_rate',
        amount: 6500,
        effectiveFrom: `${YEAR}-01-01`,
      });
      expect(view.subjects).toEqual([
        expect.objectContaining({
          subjectId: ids.subject,
          familyPricing: {
            current: {
              method: 'fixed_rate',
              amount: 6000,
              effectiveFrom: `${YEAR}-01-01`,
            },
            upcoming: null,
          },
          hourlyPrice: {
            familyMinor: 6000,
            tutorPayMinor: 4000,
            marginMinor: 2000,
            source: 'tutor_subject_family_price',
          },
        }),
      ]);
    }));

  it('allows a price below the tutor’s pay, leaving a negative margin', () =>
    inRollback(async (pricing, tx, ids) => {
      await publish(pricing, ids, 3000);
      expect(await bookingQuote(tx, ids)).toMatchObject({
        tutorPayMinor: 4000,
        marginMinor: -1000,
        familySubtotalMinor: 3000,
      });
      // A lesson charge can now store that margin.
      const [constraint] = await tx.$queryRaw<Array<{ count: number }>>`
        select count(*)::int as count from pg_constraint
         where conname = 'lesson_charges_margin_minor_check'
      `;
      expect(constraint?.count).toBe(0);
    }));

  it('leaves bookings made before the price at the price they booked (REQ-019)', () =>
    inRollback(async (pricing, tx, ids) => {
      // One transaction shares one now(): record the price as made a minute after the booking.
      const bookedAt = new Date();
      const published = await publish(pricing, ids, 6500);
      await tx.$executeRaw`update public.tutoring_pricing_settings
        set created_at = ${bookedAt}::timestamptz + interval '1 minute'
        where id = ${published!.id}::uuid`;
      expect(await bookingQuote(tx, ids, bookedAt)).toMatchObject({
        familySubtotalMinor: 4500,
        marginSource: 'organization',
      });
    }));

  it('switches a tutor between rule methods and back to the academy rule (ADR-035)', () =>
    inRollback(async (pricing, tx, ids) => {
      const rule = { currency: 'USD', reason: 'Tutor pricing' };
      await pricing.publishTutorFamilyPricing('staff-auth', ids.org, ids.tutor, {
        ...rule,
        method: 'fixed_rate',
        amount: 6000,
        effectiveFrom: `${YEAR}-01-01`,
      });
      expect(await bookingQuote(tx, ids)).toMatchObject({
        familySubtotalMinor: 6000,
        marginSource: 'tutor_family_price',
      });
      // 40.00 tutor pay + 25%.
      await pricing.publishTutorFamilyPricing('staff-auth', ids.org, ids.tutor, {
        ...rule,
        method: 'plus_percent',
        amount: 2500,
        effectiveFrom: `${YEAR}-01-02`,
      });
      expect(await bookingQuote(tx, ids)).toMatchObject({
        familySubtotalMinor: 5000,
        marginSource: 'tutor_margin',
      });
      const rates = await pricing.listTutorRates(
        'staff-auth',
        ids.org,
        ids.tutor,
        'USD',
        LESSON_DATE,
      );
      expect(rates.familyPricing).toEqual({
        current: { method: 'plus_percent', amount: 2500, effectiveFrom: `${YEAR}-01-02` },
        upcoming: null,
      });
      await pricing.publishTutorFamilyPricing('staff-auth', ids.org, ids.tutor, {
        ...rule,
        method: 'none',
        amount: 0,
        effectiveFrom: `${YEAR}-01-03`,
      });
      expect(await bookingQuote(tx, ids)).toMatchObject({
        familySubtotalMinor: 4500,
        marginSource: 'organization',
      });
    }));

  it('still prices one classroom at an existing family price, ahead of the tutor’s', () =>
    inRollback(async (pricing, tx, ids) => {
      await publish(pricing, ids, 6500);
      // ADR-035: set before classroom prices stopped; it applies until it ends.
      await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, classroom_id, kind, currency, effective_from, amount)
        values (${ids.org}::uuid, ${ids.classroom}::uuid, 'classroom_family_price', 'USD', ${`${YEAR}-01-01`}::date, 7000)`;
      const quotes = await readEffectiveLessonQuotes(
        tx.tutoringPricingSetting,
        {
          orgId: ids.org,
          currency: 'USD',
          subjectId: ids.subject,
          qualifiedTutorProfileId: ids.tutor,
          classroomId: ids.classroom,
          quotedAt: new Date(),
          baseMinutes: 60,
          lessonMinutes: 60,
        },
        [LESSON_DATE],
      );
      expect(quotes.get(LESSON_DATE)?.snapshot).toMatchObject({
        familySubtotalMinor: 7000,
        marginMinor: 3000,
        marginSource: 'classroom_family_price',
      });
    }));

  it('refuses new classroom family prices and margins, and lets staff end an existing one (ADR-035)', () =>
    inRollback(async (pricing, tx, ids) => {
      await publish(pricing, ids, 6500);
      await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, classroom_id, kind, currency, effective_from, amount)
        values (${ids.org}::uuid, ${ids.classroom}::uuid, 'classroom_family_price', 'USD', ${`${YEAR}-01-01`}::date, 7000)`;
      await expect(
        pricing.publishClassroomOverride('staff-auth', ids.org, ids.classroom, {
          kind: 'classroom_family_price',
          currency: 'USD',
          amount: 7500,
          effectiveFrom: `${YEAR}-01-15`,
          reason: 'A new classroom price',
        }),
      ).rejects.toThrow('can no longer be set');
      await expect(
        pricing.publishClassroomOverride('staff-auth', ids.org, ids.classroom, {
          kind: 'classroom_margin',
          marginUnit: 'fixed',
          currency: 'USD',
          amount: 500,
          effectiveFrom: `${YEAR}-01-15`,
          reason: 'A new classroom margin',
        }),
      ).rejects.toThrow('can no longer be set');
      await pricing.publishClassroomOverride('staff-auth', ids.org, ids.classroom, {
        kind: 'classroom_family_price',
        currency: 'USD',
        amount: 0,
        effectiveFrom: `${YEAR}-01-15`,
        reason: 'Back to the tutor’s price',
      });
      const quotes = await readEffectiveLessonQuotes(
        tx.tutoringPricingSetting,
        {
          orgId: ids.org,
          currency: 'USD',
          subjectId: ids.subject,
          qualifiedTutorProfileId: ids.tutor,
          classroomId: ids.classroom,
          quotedAt: new Date(),
          baseMinutes: 60,
          lessonMinutes: 60,
        },
        [LESSON_DATE],
      );
      expect(quotes.get(LESSON_DATE)?.snapshot).toMatchObject({
        familySubtotalMinor: 6500,
      });
    }));

  it('lets a subject or academy family price replace the margin, and a newer margin take it back', () =>
    inRollback(async (pricing, tx, ids) => {
      await pricing.publishDefault('staff-auth', ids.org, {
        kind: 'subject_family_price',
        subjectId: ids.subject,
        currency: 'USD',
        amount: 5500,
        effectiveFrom: `${YEAR}-01-01`,
        reason: 'Algebra is 55.00 an hour',
      });
      expect(await bookingQuote(tx, ids)).toMatchObject({
        familySubtotalMinor: 5500,
        marginSource: 'subject_family_price',
      });
      await pricing.publishDefault('staff-auth', ids.org, {
        kind: 'subject_margin',
        subjectId: ids.subject,
        marginUnit: 'fixed',
        currency: 'USD',
        amount: 800,
        effectiveFrom: `${YEAR}-01-15`,
        reason: 'Back to a margin',
      });
      expect(await bookingQuote(tx, ids)).toMatchObject({
        familySubtotalMinor: 4800,
        marginSource: 'subject',
      });
      await expect(
        pricing.publishDefault('staff-auth', ids.org, {
          kind: 'organization_family_price',
          marginUnit: 'fixed',
          currency: 'USD',
          amount: 5000,
          effectiveFrom: `${YEAR}-01-01`,
          reason: 'A family price takes no unit',
        }),
      ).rejects.toThrow('Only a margin takes a unit');
    }));
});
