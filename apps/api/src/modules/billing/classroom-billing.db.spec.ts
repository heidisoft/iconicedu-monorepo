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
        enrollment: null,
        tutor: { profileId: ids.tutor, name: 'Ana' },
        rateCurrency: 'USD',
        billingCurrency: 'USD',
        rates: { classroomId: ids.classroom, inBilling: false, academyRate: null },
        history: [],
      });
    }));

  it('shows an agreed classroom rate and its audited change, with who made it', () =>
    inRollback(async (pricing, _tx, ids) => {
      await pricing.publishClassroomOverride('staff-auth', ids.org, ids.classroom, {
        kind: 'classroom_rate',
        currency: 'USD',
        amount: 5200,
        effectiveFrom: TODAY,
        reason: 'Exam preparation',
        tutorAgreement: 'Agreed by email',
      });
      await pricing.publishClassroomOverride('staff-auth', ids.org, ids.classroom, {
        kind: 'classroom_family_price',
        currency: 'USD',
        amount: 6500,
        effectiveFrom: TODAY,
        reason: 'Price agreed with the family',
      });

      const view = await pricing.getClassroomBilling(
        'staff-auth',
        ids.org,
        ids.classroom,
        TODAY,
      );
      expect(view.rates).toMatchObject({
        academyRate: { amountMinor: 5200, effectiveFrom: TODAY },
        familyPrice: { current: { amountMinor: 6500 } },
      });
      expect(view.history).toEqual([
        expect.objectContaining({
          kind: 'classroom_family_price',
          amountMinor: 6500,
          actorName: 'Sam Staff',
          reason: 'Price agreed with the family',
        }),
        expect.objectContaining({
          kind: 'classroom_rate',
          amountMinor: 5200,
          tutorAgreement: 'Agreed by email',
          reason: 'Exam preparation',
        }),
      ]);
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
