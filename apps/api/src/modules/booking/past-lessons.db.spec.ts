/**
 * ADR-045 against a real Postgres: a classroom starts billing from a past date. Its
 * completed lessons are previewed, charged once and billed (or paid from credit), and
 * nothing goes out before they are posted. Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest past-lessons.db
 *
 * Dates are relative to today, because activation reads the clock. Each test runs in one
 * transaction that is rolled back; the services' own transactions are savepoints in it.
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { PreviewPastLessonsPayload } from '@iconicedu/shared-types';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { BillingDocumentsService } from '@iconicedu/api/modules/billing/billing-documents.service';
import {
  addDays,
  monthStart,
} from '@iconicedu/api/modules/billing/billing-documents-plan';
import {
  postLedgerOperation,
  readBalances,
} from '@iconicedu/api/modules/billing/credit-ledger.repository';
import { JoinCoverageService } from '@iconicedu/api/modules/billing/join-coverage.service';
import { LessonChargesService } from '@iconicedu/api/modules/billing/lesson-charges.service';
import {
  confirmLesson,
  fixedOccurrences,
  ledgerInvariants,
  minutesAfter,
  Rollback,
  seedExistingClassroom,
  type ExistingClassroom,
  type Tx,
} from '../../../test/existing-classroom.db-fixture';
import {
  ClassroomActivationService,
  type ClassroomActivationInput,
} from './classroom-activation.service';

jest.mock('@iconicedu/api/modules/billing/require-billing-staff', () => ({
  requireBillingStaff: jest.fn(),
}));
const { requireBillingStaff } = jest.requireMock(
  '@iconicedu/api/modules/billing/require-billing-staff',
) as { requireBillingStaff: jest.Mock };

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

const TODAY = new Date().toISOString().slice(0, 10);
const day = (offset: number) => addDays(TODAY, offset);
const lessonOn = (offset: number) => new Date(`${day(offset)}T17:00:00.000Z`);
const START = day(-21);
/** Three taught lessons, then one still to come before regular billing. */
const PAST = [-20, -13, -6].map(lessonOn) as [Date, Date, Date];
const REGULAR = day(10);
/** After the cutoff, so every charge until then is billable. */
const BILL_RUN = new Date(`${addDays(monthStart(day(10), 1), 4)}T12:00:00Z`);

/** A client whose transactions are savepoints, so one that fails is really undone. */
function savepointClient(tx: Tx) {
  let depth = 0;
  return new Proxy(tx, {
    get: (target, key) =>
      key === '$transaction'
        ? async (fn: (inner: Tx) => Promise<unknown>) => {
            const name = `nested_${(depth += 1)}`;
            await target.$executeRawUnsafe(`savepoint ${name}`);
            try {
              return await fn(target);
            } catch (error) {
              await target.$executeRawUnsafe(`rollback to savepoint ${name}`);
              throw error;
            }
          }
        : Reflect.get(target, key),
  }) as unknown as PrismaService;
}

interface Services {
  activation: ClassroomActivationService;
  documents: BillingDocumentsService;
  charges: LessonChargesService;
  coverage: JoinCoverageService;
}

describeDb('billing from a past date (database)', () => {
  let prisma: PrismaClient;
  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());

  async function inRollback(
    run: (services: Services, tx: Tx, ids: ExistingClassroom) => Promise<void>,
    lessons: Date[] = PAST,
  ) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const ids = await seedExistingClassroom(tx, { firstLessonAt: lessons[0]! });
          requireBillingStaff.mockResolvedValue(ids.staff);
          const client = savepointClient(tx);
          const occurrences = fixedOccurrences(lessons);
          const activation = new ClassroomActivationService(client);
          activation.useOccurrenceLister(occurrences);
          const documents = new BillingDocumentsService(client);
          documents.useOccurrenceLister(occurrences);
          const charges = new LessonChargesService(client);
          charges.useOccurrenceLookup(async (_org, _schedule, start) => ({
            endAt: minutesAfter(start, 60),
          }));
          const coverage = new JoinCoverageService(client);
          coverage.listOccurrences = occurrences;
          await run({ activation, documents, charges, coverage }, tx, ids);
          for (const account of await tx.familyBillingAccount.findMany({
            where: { orgId: ids.org },
          }))
            expect(await ledgerInvariants(tx, account.id)).toEqual({
              unbalanced: [],
              negative: [],
              overAllocated: [],
            });
          await tx.$executeRaw`set constraints all immediate`;
          throw new Rollback();
        },
        { timeout: 60_000 },
      ),
    ).rejects.toThrow(Rollback);
  }

  /** The sweep, for this organization only: the local database can hold other lessons. */
  async function sweep(charges: LessonChargesService, orgId: string, now = new Date()) {
    const due = (await charges.dueLessons(now, 500)).filter((row) => row.orgId === orgId);
    for (const scope of due) await charges.evaluate(scope, now);
    return due.length;
  }

  const activateInput = (
    ids: ExistingClassroom,
    overrides: Partial<ClassroomActivationInput> = {},
  ): ClassroomActivationInput => ({
    learnerProfileId: ids.learner,
    billingFamilyId: ids.family,
    paymentOption: 'lesson_credit',
    billingStartDate: START,
    regularBillingFrom: REGULAR,
    pastLessonsPayment: 'bill',
    legacyCollectionClosed: true,
    reason: 'Billed outside the app until now',
    ...overrides,
  });
  const previewInput = (
    ids: ExistingClassroom,
    student: Partial<PreviewPastLessonsPayload['students'][number]> = {},
  ): PreviewPastLessonsPayload => ({
    billingStartDate: START,
    regularBillingFrom: REGULAR,
    students: [
      {
        learnerProfileId: ids.learner,
        billingFamilyId: ids.family,
        pastLessonsPayment: 'bill',
        ...student,
      },
    ],
  });
  const chargesOf = (tx: Tx, ids: ExistingClassroom) =>
    tx.lessonCharge.findMany({
      where: { orgId: ids.org },
      orderBy: [{ occurrenceKey: 'asc' }, { version: 'asc' }],
    });
  const balancesOf = async (tx: Tx, ids: ExistingClassroom) =>
    readBalances(
      tx,
      (
        await tx.familyBillingAccount.findFirstOrThrow({
          where: { orgId: ids.org, familyId: ids.family },
        })
      ).id,
    );

  it('previews without saving, charges once, and bills a pay-before class only after every lesson is posted', () =>
    inRollback(async ({ activation, documents, charges }, tx, ids) => {
      await tx.$executeRaw`update public.org_billing_settings set month_end_review = 'auto_send'
        where org_id = ${ids.org}::uuid`;
      await confirmLesson(tx, ids, PAST[0]);
      await confirmLesson(tx, ids, PAST[1]);
      const preview = await activation.previewPastLessons(
        'auth',
        ids.org,
        ids.classroom,
        previewInput(ids),
      );
      expect(preview.blockers).toEqual([]);
      expect(preview.lessons.map((row) => [row.status, row.priceMinor])).toEqual([
        ['charged', 4500],
        ['charged', 4500],
        ['unanswered', 4500],
      ]);
      expect(preview.students).toMatchObject([
        { chargedCount: 2, chargedMinor: 9000, tutorPayMinor: 8000, openCount: 1 },
      ]);
      expect(
        preview.students[0]!.bills.reduce((sum, bill) => sum + bill.lessons, 0),
      ).toBe(2);
      await expect(
        tx.tutoringEnrollment.count({ where: { orgId: ids.org } }),
      ).resolves.toBe(0);

      const result = await activation.activate(
        'auth',
        ids.org,
        ids.classroom,
        activateInput(ids),
      );
      expect(result).toMatchObject({
        billingStartDate: START,
        regularBillingFrom: REGULAR,
        pastLessons: 2,
      });

      // One lesson posted, one not: the family waits, whatever is due.
      const [first] = (await charges.dueLessons(new Date(), 500)).filter(
        (row) => row.orgId === ids.org,
      );
      await charges.evaluate(first!);
      await documents.runOrg(ids.org, BILL_RUN);
      await expect(tx.billingDocument.count({ where: { orgId: ids.org } })).resolves.toBe(
        0,
      );

      await expect(sweep(charges, ids.org)).resolves.toBe(1);
      await expect(sweep(charges, ids.org)).resolves.toBe(0);
      const charged = await chargesOf(tx, ids);
      // Never owed at the door, though the class pays before its lessons.
      expect(
        charged.map((row) => [row.paymentOption, row.owedMinor, row.familyPriceMinor]),
      ).toEqual([
        ['pay_after', 0n, 4500n],
        ['pay_after', 0n, 4500n],
      ]);

      await documents.runOrg(ids.org, BILL_RUN);
      await documents.runOrg(ids.org, BILL_RUN);
      const bills = await tx.billingDocument.findMany({
        where: { orgId: ids.org, kind: 'lessons_bill' },
      });
      // A draft even though this academy sends bills by itself.
      expect(bills).toMatchObject([{ status: 'draft', subtotalMinor: 9000n }]);
      const review = await documents.reviewList('auth', ids.org);
      expect(review.items[0]!.flags).toEqual(['past_lessons', 'first_bill']);
    }));

  it('uses the credit for lessons already paid for, and bills a late one once it has run out', () =>
    inRollback(async ({ activation, documents, charges }, tx, ids) => {
      await confirmLesson(tx, ids, PAST[0]);
      await confirmLesson(tx, ids, PAST[1]);
      const credit = (openingCreditMinor: number) =>
        activateInput(ids, {
          pastLessonsPayment: 'credit',
          openingCreditMinor,
          openingCreditReference: 'december-paid',
        });
      // The lesson nobody confirmed counts: 3 × 45.00.
      await expect(
        activation.activate('auth', ids.org, ids.classroom, credit(13_499)),
      ).rejects.toThrow(/credit is less/);
      await expect(
        tx.tutoringEnrollment.count({ where: { orgId: ids.org } }),
      ).resolves.toBe(0);
      await activation.activate('auth', ids.org, ids.classroom, credit(13_500));
      await sweep(charges, ids.org);
      expect(await balancesOf(tx, ids)).toMatchObject({
        paid_available: 4500,
        recognized: 9000,
      });

      // The spare credit goes elsewhere before the last lesson is confirmed.
      const account = await tx.familyBillingAccount.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      await postLedgerOperation(tx, {
        orgId: ids.org,
        billingAccountId: account.id,
        operationKey: 'spec:spent',
        operation: { type: 'staff_adjustment', credit: 'paid', deltaMinor: -2000 },
        actor: { kind: 'staff', id: ids.staff },
        reason: 'Spent',
        externalReference: 'spec',
      });
      await confirmLesson(tx, ids, PAST[2]);
      await sweep(charges, ids.org);
      const late = (await chargesOf(tx, ids)).at(-1)!;
      expect(late).toMatchObject({
        paymentOption: 'pay_after',
        owedMinor: 0n,
        creditUsedMinor: 0n,
      });
      // Read again with more credit, it stays on the bill.
      await tx.$executeRaw`update public.class_session_completions set updated_at = now() + interval '1 minute'
        where org_id = ${ids.org}::uuid and occurrence_key = ${PAST[2]}`;
      await sweep(charges, ids.org);
      await expect(chargesOf(tx, ids)).resolves.toHaveLength(3);

      await documents.runOrg(ids.org, BILL_RUN);
      const bill = await tx.billingDocument.findFirstOrThrow({
        where: { orgId: ids.org, kind: 'lessons_bill' },
      });
      expect(bill).toMatchObject({ status: 'draft', subtotalMinor: 4500n });
      await documents.issueDrafts('auth', ids.org, [bill.id]);
      await expect(
        tx.billingDocument.findUniqueOrThrow({ where: { id: bill.id } }),
      ).resolves.toMatchObject({ creditAppliedMinor: 2500n, totalDueMinor: 2000n });
    }));

  it('keeps credit for a lesson still to come before regular billing, ahead of any top-up', () =>
    inRollback(
      async ({ activation, documents, charges, coverage }, tx, ids) => {
        await confirmLesson(tx, ids, PAST[0]);
        await activation.activate(
          'auth',
          ids.org,
          ids.classroom,
          activateInput(ids, {
            pastLessonsPayment: 'credit',
            openingCreditMinor: 9000,
            openingCreditReference: 'december-paid',
          }),
        );
        await sweep(charges, ids.org);
        // No credit is asked for at the door of a past lesson.
        await expect(
          coverage.forLearner(
            ids.org,
            ids.channel,
            ids.learner,
            minutesAfter(lessonOn(2), -5),
          ),
        ).resolves.toMatchObject({ status: 'not_applicable' });
        await documents.runOrg(ids.org);
        await documents.runOrg(ids.org);
        expect(await balancesOf(tx, ids)).toMatchObject({
          paid_available: 0,
          paid_reserved: 4500,
          recognized: 4500,
        });
      },
      [PAST[0], lessonOn(2)],
    ));

  it('holds a disputed lesson and never charges it while it waits', () =>
    inRollback(async ({ activation, charges }, tx, ids) => {
      await confirmLesson(tx, ids, PAST[0]);
      await tx.$executeRaw`update public.class_session_completions
          set status = 'disputed', disputed_at = resolved_at
        where org_id = ${ids.org}::uuid and profile_id = ${ids.learner}::uuid`;
      const { lessons, blockers } = await activation.previewPastLessons(
        'auth',
        ids.org,
        ids.classroom,
        previewInput(ids),
      );
      expect(lessons[0]).toMatchObject({ status: 'on_hold', priceMinor: 4500 });
      expect(blockers).toEqual([]);
      await activation.activate('auth', ids.org, ids.classroom, activateInput(ids));
      await sweep(charges, ids.org);
      await expect(chargesOf(tx, ids)).resolves.toEqual([]);
    }));

  it('refuses while a lesson has no price, went to another tutor, or was paid by a link', () =>
    inRollback(async ({ activation }, tx, ids) => {
      await confirmLesson(tx, ids, PAST[0]);
      await confirmLesson(tx, ids, PAST[1]);
      const codes = async (input = previewInput(ids)) =>
        (
          await activation.previewPastLessons('auth', ids.org, ids.classroom, input)
        ).blockers.map((row) => row.code);

      await tx.$executeRaw`savepoint priced`;
      await tx.$executeRaw`update public.tutoring_pricing_settings set effective_from = ${day(-10)}::date
        where org_id = ${ids.org}::uuid`;
      await expect(codes()).resolves.toEqual(['no_price']);
      await expect(
        activation.activate('auth', ids.org, ids.classroom, activateInput(ids)),
      ).rejects.toThrow(day(-20));
      await tx.$executeRaw`rollback to savepoint priced`;

      const account = randomUUID();
      const other = randomUUID();
      await tx.$executeRaw`insert into public.accounts (id, org_id) values (${account}::uuid, ${ids.org}::uuid)`;
      await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind)
        values (${other}::uuid, ${ids.org}::uuid, ${account}::uuid, 'educator')`;
      await tx.$executeRaw`savepoint taught`;
      await tx.$executeRaw`delete from public.class_session_completions
        where org_id = ${ids.org}::uuid and profile_id = ${ids.learner}::uuid`;
      await tx.$executeRaw`update public.class_session_completions set profile_id = ${other}::uuid
        where org_id = ${ids.org}::uuid and occurrence_key = ${PAST[0]}`;
      await expect(codes()).resolves.toEqual(['other_tutor']);
      await tx.$executeRaw`rollback to savepoint taught`;

      const billing = await tx.familyBillingAccount.create({
        data: { orgId: ids.org, familyId: ids.family, currency: 'USD' },
      });
      await tx.$executeRaw`insert into public.legacy_stripe_payments
          (org_id, family_id, billing_account_id, currency, source_account_id, transaction_id,
           amount_minor, historical_minor, paid_on, verification, import_source,
           recorded_by_account_id, reason)
        values (${ids.org}::uuid, ${ids.family}::uuid, ${billing.id}::uuid, 'USD', 'acct_old',
                'pi_old', 9000, 9000, ${day(-15)}::date, 'unverified', 'manual', ${ids.staff}::uuid, 'Old link')`;
      await expect(codes()).resolves.toEqual(['payment_link']);
      await expect(
        codes({ ...previewInput(ids), pastPaymentsReviewed: true }),
      ).resolves.toEqual([]);
    }));

  it('starts a group class together, splitting each lesson’s tutor pay', () =>
    inRollback(async ({ activation, charges }, tx, ids) => {
      const second = await addStudent(tx, ids);
      await confirmLesson(tx, ids, PAST[0]);
      await expect(
        activation.activate('auth', ids.org, ids.classroom, activateInput(ids)),
      ).rejects.toThrow(/every student/);
      const result = await activation.activate(
        'auth',
        ids.org,
        ids.classroom,
        activateInput(ids, {
          classmates: [
            {
              learnerProfileId: second.learner,
              billingFamilyId: second.family,
              paymentOption: 'lesson_credit',
            },
          ],
        }),
      );
      expect(result.pastLessons).toBe(2);
      await sweep(charges, ids.org);
      expect((await chargesOf(tx, ids)).map((row) => row.tutorPayMinor)).toEqual([
        2000n,
        2000n,
      ]);
      // A third student can't change what the first two were charged.
      const third = await addStudent(tx, ids);
      const later = (overrides: Partial<ClassroomActivationInput>) =>
        activation.activate(
          'auth',
          ids.org,
          ids.classroom,
          activateInput(ids, {
            learnerProfileId: third.learner,
            billingFamilyId: third.family,
            ...overrides,
          }),
        );
      await expect(later({})).rejects.toThrow(/already charged/);
      await expect(
        later({ billingStartDate: TODAY, regularBillingFrom: undefined }),
      ).resolves.toMatchObject({ regularBillingFrom: null });
    }));

  it('brings earlier lessons into a classroom activated already, until one is charged', () =>
    inRollback(async ({ activation, charges }, tx, ids) => {
      await confirmLesson(tx, ids, PAST[0]);
      await activation.activate(
        'auth',
        ids.org,
        ids.classroom,
        activateInput(ids, { billingStartDate: REGULAR, regularBillingFrom: undefined }),
      );
      const { activated } = await activation.dryRun('auth', ids.org);
      expect(activated).toMatchObject([
        { learningSpaceId: ids.classroom, billingStartDate: REGULAR },
      ]);
      // Read once while it was before billing started.
      await tx.$executeRaw`insert into public.lesson_billing_states
          (org_id, enrollment_id, occurrence_key, schedule_id, status, inputs_seen_at)
        select ${ids.org}::uuid, id, ${PAST[0]}, ${ids.schedule}::uuid, 'outside_billing', now()
          from public.tutoring_enrollments where org_id = ${ids.org}::uuid`;
      const input = previewInput(ids);
      await expect(
        activation.previewPastLessons('auth', ids.org, ids.classroom, input),
      ).resolves.toMatchObject({
        regularBillingFrom: REGULAR,
        blockers: [],
        students: [{ chargedCount: 1, openCount: 2 }],
      });
      await expect(
        tx.tutoringEnrollment.findFirstOrThrow({ where: { orgId: ids.org } }),
      ).resolves.toMatchObject({ regularBillingFrom: null });
      const add = () =>
        activation.addEarlierLessons('auth', ids.org, ids.classroom, {
          ...input,
          legacyCollectionClosed: true,
          reason: 'December was taught before activation',
        });
      await expect(add()).resolves.toMatchObject({
        billingStartDate: START,
        pastLessons: 1,
      });
      await sweep(charges, ids.org);
      await expect(chargesOf(tx, ids)).resolves.toMatchObject([
        { paymentOption: 'pay_after', familyPriceMinor: 4500n },
      ]);
      await expect(
        activation.addEarlierLessons('auth', ids.org, ids.classroom, {
          ...input,
          billingStartDate: day(-30),
          legacyCollectionClosed: true,
          reason: 'Even earlier',
        }),
      ).rejects.toThrow(/already charged/);
      await expect(activation.dryRun('auth', ids.org)).resolves.toMatchObject({
        activated: [],
      });
    }));
});

/** Another family's child joins the class. */
async function addStudent(tx: Tx, ids: ExistingClassroom) {
  const student = { family: randomUUID(), account: randomUUID(), learner: randomUUID() };
  await tx.$executeRaw`insert into public.families (id, org_id, display_name)
    values (${student.family}::uuid, ${ids.org}::uuid, 'Another family')`;
  await tx.$executeRaw`insert into public.accounts (id, org_id)
    values (${student.account}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind)
    values (${student.learner}::uuid, ${ids.org}::uuid, ${student.account}::uuid, 'child')`;
  await tx.$executeRaw`insert into public.child_profiles (profile_id, org_id)
    values (${student.learner}::uuid, ${ids.org}::uuid) on conflict do nothing`;
  await tx.$executeRaw`insert into public.child_profile_grade_level (org_id, profile_id, grade_id)
    values (${ids.org}::uuid, ${student.learner}::uuid, 'grade_6')`;
  await tx.$executeRaw`insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
    values (${ids.org}::uuid, ${student.family}::uuid, ${ids.guardian}::uuid, ${student.account}::uuid, 'guardian')`;
  await tx.$executeRaw`insert into public.learning_space_participants (org_id, learning_space_id, profile_id)
    values (${ids.org}::uuid, ${ids.classroom}::uuid, ${student.learner}::uuid)`;
  return student;
}
