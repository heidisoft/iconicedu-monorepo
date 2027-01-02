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
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
import { PriceTableService } from './price-table.service';
import { readEffectiveLessonQuotes } from './tutoring-pricing-reader';
import { billingAudit } from '../../../test/billing-audit';

jest.mock('@iconicedu/api/modules/billing/require-billing-staff', () => ({
  requireBillingStaff: jest.fn(),
}));
const { requireBillingStaff } = jest.requireMock(
  '@iconicedu/api/modules/billing/require-billing-staff',
) as { requireBillingStaff: jest.Mock };

// Staff who set prices (ADR-040 §3): who gets family prices is tested live.
jest.mock('./staff-profile', () => ({
  hasStaffProfile: async () => true,
  seesFamilyPrices: async () => true,
}));
beforeEach(() => {
  jest
    .spyOn(BillingPricingService.prototype, 'seesClassFamilyPrices')
    .mockResolvedValue(true);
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
      table: PriceTableService,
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
          const scoped = scopedClient(tx);
          await run(
            new BillingPricingService(scoped),
            tx,
            ids,
            new PriceTableService(scoped),
          );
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

  /** Saves the tutor's family price for Algebra, every grade. */
  const save = (
    table: PriceTableService,
    ids: ExistingClassroom,
    familyPricing: {
      method: 'fixed_rate' | 'plus_amount' | 'plus_percent' | 'none';
      amount: number;
    },
    effectiveFrom = `${YEAR}-01-01`,
  ) =>
    table.saveForTutor('staff-auth', ids.org, ids.tutor, {
      payCurrency: 'USD',
      familyCurrency: 'USD',
      rows: [{ subjectId: ids.subject, gradeIds: null, familyPricing }],
      effectiveFrom,
      reason: 'Agreed price for this tutor',
    });
  const publish = (table: PriceTableService, ids: ExistingClassroom, amount: number) =>
    save(table, ids, { method: 'fixed_rate', amount });

  it('prices a new booking with the tutor at their family price, and shows staff the split', () =>
    inRollback(async (pricing, tx, ids, table) => {
      const before = await bookingQuote(tx, ids);
      expect(before).toMatchObject({
        familySubtotalMinor: 4500,
        marginSource: 'organization',
      });

      await publish(table, ids, 6500);
      expect(requireBillingStaff).toHaveBeenCalledWith(
        'staff-auth',
        ids.org,
        'billing.settings',
      );
      expect(await bookingQuote(tx, ids)).toMatchObject({
        tutorPayMinor: 4000,
        marginMinor: 2500,
        familySubtotalMinor: 6500,
        marginSource: 'tutor_subject_family_price',
      });

      const audit = await billingAudit(tx).findFirstOrThrow({
        where: { orgId: ids.org, action: 'price_table_saved' },
      });
      expect(audit).toMatchObject({
        actorId: ids.staff,
        reason: 'Agreed price for this tutor',
      });

      const view = await table.readForTutor('staff-auth', ids.org, ids.tutor, {
        asOf: LESSON_DATE,
      });
      expect(view.subjects[0]!.rows[0]).toMatchObject({
        familyPricing: {
          current: {
            method: 'fixed_rate',
            amount: 6500,
            effectiveFrom: `${YEAR}-01-01`,
          },
          upcoming: null,
        },
        hourlyPrice: {
          familyMinor: 6500,
          tutorPayMinor: 4000,
          marginMinor: 2500,
          source: 'tutor_subject_family_price',
          paySource: 'subject',
        },
      });
    }));

  it('allows a price below the tutor’s pay, leaving a negative margin', () =>
    inRollback(async (pricing, tx, ids, table) => {
      await publish(table, ids, 3000);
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
    inRollback(async (pricing, tx, ids, table) => {
      // One transaction shares one now(): record the price as made a minute after the booking.
      const bookedAt = new Date();
      await publish(table, ids, 6500);
      await tx.$executeRaw`update public.tutoring_pricing_settings
        set created_at = ${bookedAt}::timestamptz + interval '1 minute'
        where org_id = ${ids.org}::uuid and kind = 'tutor_subject_family_price'`;
      expect(await bookingQuote(tx, ids, bookedAt)).toMatchObject({
        familySubtotalMinor: 4500,
        marginSource: 'organization',
      });
    }));

  it('switches a tutor between rule methods and back to the academy rule (ADR-035)', () =>
    inRollback(async (_pricing, tx, ids, table) => {
      await publish(table, ids, 6000);
      expect(await bookingQuote(tx, ids)).toMatchObject({
        familySubtotalMinor: 6000,
        marginSource: 'tutor_subject_family_price',
      });
      // 40.00 tutor pay + 25%.
      await save(table, ids, { method: 'plus_percent', amount: 2500 }, `${YEAR}-01-02`);
      expect(await bookingQuote(tx, ids)).toMatchObject({
        familySubtotalMinor: 5000,
        marginSource: 'tutor_subject_margin',
      });
      await save(table, ids, { method: 'none', amount: 0 }, `${YEAR}-01-03`);
      expect(await bookingQuote(tx, ids)).toMatchObject({
        familySubtotalMinor: 4500,
        marginSource: 'organization',
      });
    }));

  it('still prices one classroom at an existing family price, ahead of the tutor’s', () =>
    inRollback(async (pricing, tx, ids, table) => {
      await publish(table, ids, 6500);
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

  it('sets a family price for one class, and an amount of 0 ends it (ADR-042)', () =>
    inRollback(async (pricing, tx, ids, table) => {
      await publish(table, ids, 6500);
      const save = (amountMinor: number, effectiveFrom: string) =>
        pricing.publishClassroomPrices('staff-auth', ids.org, ids.classroom, {
          familyPrices: [{ currency: 'USD', amountMinor }],
          effectiveFrom,
          reason: 'Agreed with the family',
        });
      await save(7000, `${YEAR}-01-01`);
      // Saved again for the same day: the correction is what counts.
      await save(7500, `${YEAR}-01-01`);
      const view = await pricing.getClassroomBilling(
        'staff-auth',
        ids.org,
        ids.classroom,
        `${YEAR}-01-02`,
      );
      expect(view.familyPrices?.[0]?.price.current?.amountMinor).toBe(7500);
      await save(0, `${YEAR}-01-15`);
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

  it('copies a tutor’s "all subjects" price to their subjects where it applied (ADR-043 §8)', () =>
    inRollback(async (_pricing, tx, ids) => {
      const saved = new Date(`${YEAR - 1}-06-01T00:00:00Z`);
      const add = (
        kind: string,
        currency: string,
        from: string,
        amount: number,
        unit: string | null = null,
      ) => tx.$executeRaw`
        insert into public.tutoring_pricing_settings (org_id, subject_id, tutor_profile_id, kind,
          currency, effective_from, amount, margin_unit, created_at)
        values (${ids.org}::uuid, ${kind.startsWith('tutor_subject') ? ids.subject : null}::uuid,
          ${ids.tutor}::uuid, ${kind}, ${currency}, ${`${YEAR}-${from}`}::date, ${amount}, ${unit},
          ${saved})`;
      // In USD the tutor has no price of their own in Algebra.
      await add('tutor_family_price', 'USD', '01-01', 6000);
      await add('tutor_margin', 'USD', '03-01', 900, 'fixed');
      // In AUD they had one from January 15 until it was ended on February 1.
      await add('tutor_family_price', 'AUD', '01-01', 8000);
      await add('tutor_family_price', 'AUD', '01-20', 8200);
      await add('tutor_family_price', 'AUD', '02-10', 8500);
      await add('tutor_subject_family_price', 'AUD', '01-15', 7000);
      await add('tutor_subject_family_price', 'AUD', '02-01', 0);
      // The old rows alone no longer price anything.
      expect(await bookingQuote(tx, ids)).toMatchObject({ marginSource: 'organization' });

      const migration = readFileSync(
        join(
          __dirname,
          '../../../../../supabase/migrations/20261231130000_tutor_prices_by_subject.sql',
        ),
        'utf8',
      );
      await tx.$executeRawUnsafe(migration);
      const rows = () => tx.$queryRaw<unknown[]>`
        select currency, to_char(effective_from, 'MM-DD') as "from", kind, amount
          from public.tutoring_pricing_settings
         where org_id = ${ids.org}::uuid and subject_id = ${ids.subject}::uuid
           and tutor_profile_id = ${ids.tutor}::uuid and kind <> 'tutor_rate'
         order by currency, effective_from, created_at`;
      const price = 'tutor_subject_family_price';
      const expected = [
        { currency: 'AUD', from: '01-01', kind: price, amount: 8000 },
        { currency: 'AUD', from: '01-15', kind: price, amount: 7000 },
        { currency: 'AUD', from: '02-01', kind: price, amount: 0 },
        // What applied once their own price had ended.
        { currency: 'AUD', from: '02-01', kind: price, amount: 8200 },
        { currency: 'AUD', from: '02-10', kind: price, amount: 8500 },
        { currency: 'USD', from: '01-01', kind: price, amount: 6000 },
        { currency: 'USD', from: '03-01', kind: 'tutor_subject_margin', amount: 900 },
      ];
      expect(await rows()).toEqual(expected);
      expect(await bookingQuote(tx, ids)).toMatchObject({
        familySubtotalMinor: 6000,
        marginSource: price,
      });
      // Kept save times price earlier bookings the same; what follows an ended price
      // is saved after the row that ended it.
      const [times] = await tx.$queryRaw<Array<{ kept: number; later: number }>>`
        select count(*) filter (where created_at = ${saved})::int as kept,
               count(*) filter (where created_at > ${saved})::int as later
          from public.tutoring_pricing_settings
         where org_id = ${ids.org}::uuid and subject_id = ${ids.subject}::uuid
           and tutor_profile_id = ${ids.tutor}::uuid and kind <> 'tutor_rate'`;
      expect(times).toEqual({ kept: 6, later: 1 });
    }));
});
