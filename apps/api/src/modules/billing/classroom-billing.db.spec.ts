/**
 * A classroom's billing on its admin page, against a real Postgres with the
 * Supabase migrations applied. Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest classroom-billing.db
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

// Staff who set prices (ADR-040 §3); the real check reads the auth service.
beforeEach(() => {
  jest
    .spyOn(BillingPricingService.prototype, 'seesClassFamilyPrices')
    .mockResolvedValue(true);
});

jest.mock('@iconicedu/api/modules/billing/require-billing-staff', () => ({
  requireBillingStaff: jest.fn(),
}));
const { requireBillingStaff } = jest.requireMock(
  '@iconicedu/api/modules/billing/require-billing-staff',
) as { requireBillingStaff: jest.Mock };

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

const YEAR = new Date().getUTCFullYear() + 1;
const TODAY = new Date().toISOString().slice(0, 10);

describeDb("a classroom's billing on its admin page (database)", () => {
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
          await tx.$executeRaw`update public.profiles set display_name = 'Ana'
            where org_id = ${ids.org}::uuid and id = ${ids.tutor}::uuid`;
          await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind, display_name)
            values (gen_random_uuid(), ${ids.org}::uuid, ${ids.staff}::uuid, 'staff', 'Sam Staff')`;
          await run(new BillingPricingService(scopedClient(tx)), tx, ids);
          throw new Rollback();
        },
        { timeout: 120_000 },
      ),
    ).rejects.toThrow(Rollback);
  }

  it('finds the tutor of a classroom not yet in billing and shows its prices', () =>
    inRollback(async (pricing, _tx, ids) => {
      const view = await pricing.getClassroomBilling(
        'staff-auth',
        ids.org,
        ids.classroom,
        TODAY,
      );
      expect(requireBillingStaff).toHaveBeenCalledWith(
        'staff-auth',
        ids.org,
        'billing.view',
      );
      expect(view).toMatchObject({
        classroomId: ids.classroom,
        priceable: true,
        group: false,
        baseMinutes: 60,
        students: [{ learnerProfileId: ids.learner, enrollment: null }],
        tutor: { profileId: ids.tutor, name: 'Ana' },
        rateCurrency: 'USD',
        billingCurrency: 'USD',
        rates: { classroomId: ids.classroom, inBilling: false, academyRate: null },
        history: [],
      });
    }));

  it('shows an agreed classroom rate and its audited change, with who made it', () =>
    inRollback(async (pricing, _tx, ids) => {
      await pricing.publishClassroomPrices('staff-auth', ids.org, ids.classroom, {
        tutorPay: { currency: 'USD', amountMinor: 5200 },
        familyPrices: [{ currency: 'USD', amountMinor: 6500 }],
        effectiveFrom: TODAY,
        reason: 'Exam preparation',
      });

      const view = await pricing.getClassroomBilling(
        'staff-auth',
        ids.org,
        ids.classroom,
        TODAY,
      );
      expect(view.rates).toMatchObject({
        academyRate: { amountMinor: 5200, effectiveFrom: TODAY },
      });
      expect(view.familyPrices).toEqual([
        {
          currency: 'USD',
          price: { current: { amountMinor: 6500, effectiveFrom: TODAY }, upcoming: null },
        },
      ]);
      expect(view.students[0]?.hourlyPrice).toMatchObject({
        familyMinor: 6500,
        source: 'classroom_family_price',
      });
      expect(view.history).toHaveLength(2);
      expect(view.history).toContainEqual(
        expect.objectContaining({
          kind: 'classroom_rate',
          amountMinor: 5200,
          tutorAgreement: 'Exam preparation',
          actorName: 'Sam Staff',
          reason: 'Exam preparation',
          learnerName: null,
        }),
      );
    }));

  it('shows a rate saved for later as the next one, not as nothing saved (ADR-042 §1)', () =>
    inRollback(async (pricing, _tx, ids) => {
      await pricing.publishClassroomPrices('staff-auth', ids.org, ids.classroom, {
        tutorPay: { currency: 'USD', amountMinor: 5200 },
        effectiveFrom: `${YEAR}-02-01`,
        reason: 'From February',
      });
      const rates = await pricing.listTutorRates(
        'staff-auth',
        ids.org,
        ids.tutor,
        undefined,
        TODAY,
      );
      expect(rates.classrooms[0]).toMatchObject({
        academyRate: null,
        academyUpcomingRate: { amountMinor: 5200, effectiveFrom: `${YEAR}-02-01` },
      });
    }));

  it('pays a tutor the academy default where neither they nor the subject has a rate (ADR-042 §3)', () =>
    inRollback(async (pricing, tx, ids) => {
      await tx.$executeRaw`delete from public.tutoring_pricing_settings
        where org_id = ${ids.org}::uuid and kind in ('subject_rate', 'tutor_rate')`;
      await tx.$executeRaw`insert into public.educator_profile_subjects (org_id, profile_id, subject)
        values (${ids.org}::uuid, ${ids.tutor}::uuid, 'Algebra')`;
      const publish = (currency: string, amount: number) =>
        pricing.publishDefault('staff-auth', ids.org, {
          kind: 'organization_rate',
          currency,
          amount,
          effectiveFrom: TODAY,
          reason: 'Academy default',
        });
      await publish('USD', 3000);
      await publish('GBP', 2400);
      await publish('USD', 3100);
      const { subjects } = await pricing.listTutorRates(
        'staff-auth',
        ids.org,
        ids.tutor,
        undefined,
        TODAY,
      );
      expect(subjects[0]).toMatchObject({
        defaultRate: { amountMinor: 3100 },
        defaultRateSource: 'academy',
      });
    }));

  it('does not show another organization its classroom', () =>
    inRollback(async (pricing, _tx, ids) => {
      await expect(
        pricing.getClassroomBilling(
          'staff-auth',
          '00000000-0000-4000-8000-000000000000',
          ids.classroom,
          TODAY,
        ),
      ).rejects.toThrow('Classroom not found');
    }));
});
