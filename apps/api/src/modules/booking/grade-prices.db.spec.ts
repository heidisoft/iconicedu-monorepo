/**
 * ADR-043: prices by grade, the family's price agreed when billing starts, class prices
 * in the family's own currency, and new grades, against a real Postgres with the
 * Supabase migrations applied. Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest grade-prices.db
 *
 * Each test runs in one rolled-back transaction.
 */
import { priceTableRanges, type SavePriceTablePayload } from '@iconicedu/shared-types';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  fixedOccurrences,
  Rollback,
  scopedClient,
  seedExistingClassroom,
  type ExistingClassroom,
  type Tx,
} from '../../../test/existing-classroom.db-fixture';
import { BillingPricingService } from '@iconicedu/api/modules/billing/billing-pricing.service';
import { PriceTableService } from '@iconicedu/api/modules/billing/price-table.service';
import { readUsualPrice } from '@iconicedu/api/modules/billing/usual-price';
import { ClassroomActivationService } from './classroom-activation.service';
import { EnrollmentChangesService } from './enrollment-changes.service';
import { GradeChangesService } from './grade-changes.service';

jest.mock('@iconicedu/api/lib/auth/org-access', () => ({ loadOrgAccess: jest.fn() }));
const { loadOrgAccess } = jest.requireMock('@iconicedu/api/lib/auth/org-access') as {
  loadOrgAccess: jest.Mock;
};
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
const START = `${YEAR}-01-01`;
const LESSONS = [5, 12, 19, 26].map((day) => new Date(Date.UTC(YEAR, 0, day, 17)));

describeDb('prices by grade (database)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(() => {
    jest
      .spyOn(BillingPricingService.prototype, 'seesClassFamilyPrices')
      .mockResolvedValue(true);
  });

  async function inRollback(
    run: (world: {
      tx: Tx;
      ids: ExistingClassroom;
      pricing: BillingPricingService;
      grades: GradeChangesService;
      tables: PriceTableService;
      activate: () => Promise<unknown>;
      price: (row: Record<string, unknown>) => Promise<unknown>;
      usual: (gradeId: string | null, date?: string) => Promise<number | null>;
    }) => Promise<void>,
  ) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const ids = await seedExistingClassroom(tx, { firstLessonAt: LESSONS[0]! });
          requireBillingStaff.mockResolvedValue(ids.staff);
          loadOrgAccess.mockResolvedValue({
            accountId: ids.staff,
            permissions: ['billing.view', 'billing.settings'],
          });
          await tx.$executeRaw`insert into public.educator_profile_subjects (org_id, profile_id, subject)
            values (${ids.org}::uuid, ${ids.tutor}::uuid, 'Algebra')`;
          await tx.$executeRaw`insert into public.profiles (org_id, account_id, kind, display_name)
            values (${ids.org}::uuid, ${ids.staff}::uuid, 'staff', 'Sam Staff')`;
          const scoped = scopedClient(tx);
          const activation = new ClassroomActivationService(scoped);
          activation.useOccurrenceLister(fixedOccurrences(LESSONS));
          const changes = new EnrollmentChangesService(
            scoped,
            {} as never,
            {} as never,
            { reconcileAllSchedulesForLearningSpace: jest.fn() } as never,
          );
          changes.listOccurrences = fixedOccurrences(LESSONS);
          await run({
            tx,
            ids,
            pricing: new BillingPricingService(scoped),
            grades: new GradeChangesService(scoped, changes),
            tables: new PriceTableService(scoped),
            activate: () =>
              activation.activate('auth', ids.org, ids.classroom, {
                billingFamilyId: ids.family,
                billingStartDate: START,
                legacyCollectionClosed: true,
                reason: 'Moving the family off the legacy payment link',
                paymentOption: 'lesson_credit',
              }),
            price: (row) =>
              tx.tutoringPricingSetting.create({
                data: {
                  orgId: ids.org,
                  subjectId: ids.subject,
                  currency: 'USD',
                  effectiveFrom: new Date('2026-01-01T00:00:00Z'),
                  ...row,
                } as never,
              }),
            usual: async (gradeId, date = START) => {
              const quote = await readUsualPrice(tx, {
                orgId: ids.org,
                currency: 'USD',
                subjectId: ids.subject,
                tutorProfileId: ids.tutor,
                gradeId,
                baseMinutes: 60,
                lessonMinutes: 60,
                date,
                now: new Date(),
              });
              return quote ? quote.snapshot.familySubtotalMinor : null;
            },
          });
          throw new Rollback();
        },
        { timeout: 120_000 },
      ),
    ).rejects.toThrow(Rollback);
  }

  it('uses the grade’s price, then the one for every grade, at each level (ADR-043 §1)', () =>
    inRollback(async ({ ids, price, usual }) => {
      const tutor = { kind: 'tutor_subject_family_price', tutorProfileId: ids.tutor };
      await price({ kind: 'subject_family_price', amount: 5000 });
      await price({ kind: 'subject_family_price', amount: 5500, gradeId: 'grade_6' });
      expect([await usual('grade_6'), await usual('grade_3'), await usual(null)]).toEqual(
        [5500, 5000, 5000],
      );
      // What was agreed with a person wins over a general default for the grade.
      await price({ ...tutor, amount: 6000 });
      expect(await usual('grade_6')).toBe(6000);
      await price({ ...tutor, amount: 6600, gradeId: 'grade_6' });
      // A newer price for every grade doesn't replace the grade's own.
      await price({
        ...tutor,
        amount: 6100,
        effectiveFrom: new Date(`${YEAR}-01-10T00:00:00Z`),
      });
      const later = `${YEAR}-01-12`;
      expect([await usual('grade_6', later), await usual('grade_3', later)]).toEqual([
        6600, 6100,
      ]);
      // An amount of 0 clears the grade's price.
      await price({
        ...tutor,
        amount: 0,
        gradeId: 'grade_6',
        effectiveFrom: new Date(`${YEAR}-01-20T00:00:00Z`),
      });
      expect(await usual('grade_6', `${YEAR}-01-21`)).toBe(6100);
    }));

  it('pays the tutor by grade too', () =>
    inRollback(async ({ ids, price, usual }) => {
      const rate = {
        kind: 'tutor_rate',
        tutorProfileId: ids.tutor,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        approvedAt: new Date('2026-01-01T00:00:00Z'),
      };
      await price({ ...rate, amount: 4200 });
      await price({ ...rate, amount: 4800, gradeId: 'grade_6' });
      // The academy adds 5.00 to the tutor's rate.
      expect([await usual('grade_6'), await usual('grade_3')]).toEqual([5300, 4700]);
    }));

  it('keeps the price agreed at the start when prices change, and shows both to staff (ADR-043 §5)', () =>
    inRollback(async ({ tx, ids, price, pricing, activate }) => {
      const family = { kind: 'tutor_subject_family_price', tutorProfileId: ids.tutor };
      await price({ ...family, amount: 6000, gradeId: 'grade_6' });
      await activate();
      expect(
        await tx.tutoringEnrollment.findFirstOrThrow({ where: { orgId: ids.org } }),
      ).toMatchObject({ gradeId: 'grade_6', agreedHourlyMinor: 6000 });
      await price({
        ...family,
        amount: 6900,
        gradeId: 'grade_6',
        effectiveFrom: new Date(`${TODAY}T00:00:00Z`),
      });
      const read = async () =>
        (await pricing.getClassroomBilling('auth', ids.org, ids.classroom, TODAY))
          .students[0]!;
      expect(await read()).toMatchObject({
        gradeId: 'grade_6',
        agreedHourlyMinor: 6000,
        usualHourlyMinor: 6900,
        hourlyPrice: { familyMinor: 6000, source: 'agreed_family_price' },
      });
      // A class price comes first; ending it returns to what was agreed.
      const set = (amountMinor: number, effectiveFrom: string) =>
        pricing.publishClassroomPrices('auth', ids.org, ids.classroom, {
          familyPrices: [{ currency: 'USD', amountMinor }],
          effectiveFrom,
          reason: 'Agreed with the family',
        });
      await set(5800, START);
      expect(await read()).toMatchObject({
        hourlyPrice: { familyMinor: 5800, source: 'classroom_family_price' },
      });
      await set(0, START);
      expect(await read()).toMatchObject({
        hourlyPrice: { familyMinor: 6000, source: 'agreed_family_price' },
      });
    }));

  it('shows and saves a class price in the family’s currency, not the academy’s', () =>
    inRollback(async ({ tx, ids, pricing, activate }) => {
      await tx.familyCurrencySetting.create({
        data: {
          orgId: ids.org,
          currency: 'AUD',
          enabled: true,
          createdByAccountId: ids.staff,
        },
      });
      await tx.$executeRaw`insert into public.family_billing_currencies
          (org_id, family_id, currency, changed_by_kind, created_by_account_id, reason)
        values (${ids.org}::uuid, ${ids.family}::uuid, 'AUD', 'staff', ${ids.staff}::uuid, 'Lives in Australia')`;
      for (const month of [`${TODAY.slice(0, 7)}-01`, START])
        await tx.tutorPayFxRate.create({
          data: {
            orgId: ids.org,
            periodMonth: new Date(`${month}T00:00:00Z`),
            billingCurrency: 'AUD',
            payCurrency: 'USD',
            rate: '0.5',
            source: 'feed',
          },
        });
      await activate();
      await pricing.publishClassroomPrices('auth', ids.org, ids.classroom, {
        familyPrices: [{ currency: 'AUD', amountMinor: 9900 }],
        tutorPay: { currency: 'USD', amountMinor: 4100 },
        effectiveFrom: START,
        reason: 'Agreed with both',
      });
      const view = await pricing.getClassroomBilling(
        'auth',
        ids.org,
        ids.classroom,
        TODAY,
      );
      expect(view).toMatchObject({
        billingCurrency: 'USD',
        familyPrices: [
          { currency: 'AUD', price: { upcoming: { amountMinor: 9900 }, current: null } },
        ],
        students: [
          {
            billingCurrency: 'AUD',
            // 40.00 USD at 0.5, plus 5.00 USD.
            agreedHourlyMinor: 9000,
            tutorHourly: { amountMinor: 4100, source: 'classroom' },
            hourlyPrice: { familyMinor: 9900, source: 'classroom_family_price' },
          },
        ],
      });
    }));

  it('lists a student whose new grade costs more, and moves or keeps the price (ADR-043 §5)', () =>
    inRollback(async ({ tx, ids, price, pricing, grades, activate }) => {
      const family = { kind: 'tutor_subject_family_price', tutorProfileId: ids.tutor };
      await price({ ...family, amount: 6000 });
      await activate();
      const enrollment = await tx.tutoringEnrollment.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      const moveTo = (gradeId: string) =>
        tx.$executeRaw`update public.child_profile_grade_level set grade_id = ${gradeId}
          where org_id = ${ids.org}::uuid`;
      // The new grade costs the same, or is another spelling: nothing to decide.
      await moveTo('Grade 6');
      await expect(grades.list('auth', ids.org)).resolves.toEqual([]);
      await moveTo('grade_7');
      await expect(grades.list('auth', ids.org)).resolves.toEqual([]);

      await price({ ...family, amount: 7000, gradeId: 'grade_7' });
      await expect(grades.list('auth', ids.org)).resolves.toEqual([
        expect.objectContaining({
          enrollmentId: enrollment.id,
          previousGradeId: 'grade_6',
          gradeId: 'grade_7',
          currentHourlyMinor: 6000,
          usualHourlyMinor: 7000,
          hasClassPrice: false,
        }),
      ]);
      const accept = (gradeId: string, choice: 'new' | 'keep', operationKey: string) =>
        grades.accept('auth', ids.org, {
          items: [{ enrollmentId: enrollment.id, gradeId, choice }],
          operationKey,
        });
      await expect(accept('grade_7', 'keep', 'keep-grade-7')).resolves.toMatchObject({
        changed: 1,
        startsFrom: null,
        failed: [],
      });
      await expect(grades.list('auth', ids.org)).resolves.toEqual([]);

      await price({ ...family, amount: 8000, gradeId: 'grade_8' });
      await moveTo('grade_8');
      await expect(accept('grade_9', 'new', 'wrong-grade')).resolves.toMatchObject({
        changed: 0,
        failed: [{ enrollmentId: enrollment.id }],
      });
      await expect(accept('grade_8', 'new', 'take-grade-8')).resolves.toMatchObject({
        changed: 1,
        failed: [],
      });
      const recorded = await tx.tutoringEnrollmentChange.findMany({
        where: { orgId: ids.org, kind: 'grade' },
        orderBy: { createdAt: 'asc' },
      });
      expect(
        recorded.map((row) => [row.gradeId, row.applyNewRate, row.agreedHourlyMinor]),
      ).toEqual([
        ['grade_7', false, null],
        ['grade_8', true, 8000],
      ]);
      const view = await pricing.getClassroomBilling(
        'auth',
        ids.org,
        ids.classroom,
        `${YEAR}-02-20`,
      );
      expect(view.students[0]).toMatchObject({
        gradeId: 'grade_8',
        agreedHourlyMinor: 8000,
        hourlyPrice: { familyMinor: 8000 },
      });
    }));

  it('saves a tutor’s table by range, and reads each row back per hour', () =>
    inRollback(async ({ tx, ids, tables, usual }) => {
      const MIDDLE = ['grade_6', 'grade_7', 'grade_8'];
      const save = (rows: SavePriceTablePayload['rows'], extra = {}) =>
        tables.saveForTutor('auth', ids.org, ids.tutor, {
          payCurrency: 'USD',
          familyCurrency: 'USD',
          rows,
          effectiveFrom: TODAY,
          reason: 'Rates agreed for the year',
          ...extra,
        });
      await expect(
        save([
          {
            subjectId: ids.subject,
            gradeIds: null,
            tutorPayMinor: 800,
            familyPricing: { method: 'fixed_rate', amount: 1200 },
          },
          {
            subjectId: ids.subject,
            gradeIds: MIDDLE,
            tutorPayMinor: 1000,
            familyPricing: { method: 'fixed_rate', amount: 1500 },
          },
        ]),
      ).resolves.toEqual({ saved: 8, classes: [] });
      expect([await usual('grade_7'), await usual('grade_3')]).toEqual([1500, 1200]);

      const read = async (query = {}) =>
        (await tables.readForTutor('auth', ids.org, ids.tutor, { asOf: TODAY, ...query }))
          .subjects[0]!;
      const subject = await read();
      expect(priceTableRanges(subject.rows).map((range) => range.gradeIds)).toEqual([
        null,
        MIDDLE,
      ]);
      expect(subject.rows.find((row) => row.gradeId === 'grade_7')).toMatchObject({
        tutorPay: { current: { amountMinor: 1000 }, upcoming: null },
        tutorHourly: { amountMinor: 1000, source: 'tutor' },
        familyPricing: { current: { method: 'fixed_rate', amount: 1500 } },
        hourlyPrice: { familyMinor: 1500, marginMinor: 500 },
      });
      // One entry for each side of each range, whatever number of grades it covers.
      await expect(
        tx.auditEvent.count({
          where: { orgId: ids.org, action: 'billing.price_table_saved' },
        }),
      ).resolves.toBe(4);

      // Clearing one grade splits the range; the grade goes back to the all-grades row.
      await save([
        {
          subjectId: ids.subject,
          gradeIds: ['grade_7'],
          tutorPayMinor: 0,
          familyPricing: { method: 'none', amount: 0 },
        },
      ]);
      expect((await read()).rows.map((row) => row.gradeId)).toEqual([
        null,
        'grade_6',
        'grade_8',
      ]);
      expect(await usual('grade_7')).toBe(1200);

      await expect(
        save([
          { subjectId: ids.subject, gradeIds: ['grade_1'], tutorPayMinor: 900 },
          { subjectId: ids.subject, gradeIds: ['grade_1'], tutorPayMinor: 950 },
        ]),
      ).rejects.toThrow('two prices for the same grade');

      // A reader who may not see family prices gets only the tutor's side.
      loadOrgAccess.mockResolvedValue({
        accountId: ids.staff,
        permissions: ['billing.view'],
      });
      const hidden = JSON.stringify(await read());
      expect(hidden).not.toContain('familyPricing');
      expect(hidden).not.toContain('hourlyPrice');
    }));

  it('sets a subject’s defaults by grade, which keep a price for all grades', () =>
    inRollback(async ({ ids, tables, usual }) => {
      const save = (row: Omit<SavePriceTablePayload['rows'][number], 'subjectId'>) =>
        tables.saveForSubject('auth', ids.org, ids.subject, {
          payCurrency: 'USD',
          familyCurrency: 'USD',
          rows: [{ subjectId: ids.subject, ...row }],
          effectiveFrom: TODAY,
          reason: 'Defaults for the year',
        });
      await save({
        gradeIds: ['grade_6'],
        tutorPayMinor: 4400,
        familyPricing: { method: 'plus_amount', amount: 700 },
      });
      expect([await usual('grade_6'), await usual('grade_3')]).toEqual([5100, 4500]);
      await expect(save({ gradeIds: null, tutorPayMinor: 0 })).rejects.toThrow(
        'keeps its rate',
      );
    }));

  it('gives a new rate to the classes staff choose, and leaves the others (ADR-043 §7)', () =>
    inRollback(async ({ ids, tables, pricing, activate }) => {
      await activate();
      await expect(
        tables.listClasses('auth', ids.org, ids.tutor, TODAY),
      ).resolves.toEqual([
        {
          classroomId: ids.classroom,
          classroom: 'Algebra with Sam',
          subjectId: ids.subject,
          gradeIds: ['grade_6'],
          tutorHourlyMinor: 4000,
          families: [{ currency: 'USD', hourlyMinor: 4500, count: 1 }],
          margin: { currency: 'USD', amountMinor: 500, exchangeRate: null },
        },
      ]);
      const save = (tutorPayMinor: number, classroomIds: string[]) =>
        tables.saveForTutor('auth', ids.org, ids.tutor, {
          payCurrency: 'USD',
          familyCurrency: 'USD',
          rows: [{ subjectId: ids.subject, gradeIds: ['grade_6'], tutorPayMinor }],
          classroomIds,
          effectiveFrom: TODAY,
          reason: 'A raise',
        });
      const earns = async () =>
        (await pricing.getClassroomBilling('auth', ids.org, ids.classroom, TODAY))
          .students[0]!;
      await save(4200, []);
      expect(await earns()).toMatchObject({ tutorHourly: { amountMinor: 4000 } });
      await expect(save(4300, [ids.classroom])).resolves.toMatchObject({
        classes: [{ classroomId: ids.classroom, effectiveFrom: TODAY }],
      });
      // The family keeps paying what it agreed to; the academy keeps less.
      expect(await earns()).toMatchObject({
        tutorHourly: { amountMinor: 4300, source: 'classroom' },
        hourlyPrice: { familyMinor: 4500, marginMinor: 200 },
      });
    }));
});
