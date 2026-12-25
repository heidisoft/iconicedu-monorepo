/**
 * ADR-033 against a real Postgres with the Supabase migrations applied: a parent
 * sends their child's tutor a gift, Stripe's webhook records it, the tutor
 * thanks the family, and staff pass the gift on with the tutor's pay. Stripe
 * itself is stubbed. Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest gifts.db
 *
 * Each test runs in one transaction that is rolled back.
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import type { PaymentProvidersService } from '@iconicedu/api/modules/payments/payment-providers.service';
import type { StripePaymentProvider } from '@iconicedu/api/modules/payments/stripe/stripe-payment-provider';
import { recordTutorGiftPayment } from '@iconicedu/api/modules/payments/verified-tutor-gift';
import { GiftsService } from './gifts.service';

jest.mock('@iconicedu/api/modules/billing/require-billing-staff', () => ({
  requireBillingStaff: jest.fn(),
}));
const { requireBillingStaff } = jest.requireMock(
  '@iconicedu/api/modules/billing/require-billing-staff',
) as { requireBillingStaff: jest.Mock };

jest.mock('@iconicedu/api/lib/flags/posthog-openfeature', () => ({
  evaluateApiBooleanFlag: jest.fn(),
}));
const { evaluateApiBooleanFlag } = jest.requireMock(
  '@iconicedu/api/lib/flags/posthog-openfeature',
) as { evaluateApiBooleanFlag: jest.Mock };

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

class Rollback extends Error {}

type Fixture = Awaited<ReturnType<typeof seed>>;

describeDb('tutor gifts (database)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(() => {
    jest.clearAllMocks();
    evaluateApiBooleanFlag.mockResolvedValue(true);
  });

  async function inRollback(
    run: (
      gifts: GiftsService,
      tx: Prisma.TransactionClient,
      ids: Fixture,
      createGiftCheckoutSession: jest.Mock,
    ) => Promise<void>,
  ) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const ids = await seed(tx);
          requireBillingStaff.mockResolvedValue(ids.staff);
          const scoped = new Proxy(tx, {
            get: (target, key) =>
              key === '$transaction'
                ? (fn: (inner: Prisma.TransactionClient) => unknown) => fn(target)
                : Reflect.get(target, key),
          }) as unknown as PrismaService;
          const createGiftCheckoutSession = jest.fn(
            async ({ giftId }: { giftId: string }) => ({
              id: `cs_test_${giftId}`,
              url: 'https://checkout.stripe.test/session',
              clientSecret: null,
            }),
          );
          const payments = {
            requireStripeCheckoutAccount: jest.fn().mockResolvedValue('acct_gifts'),
            checkoutClient: jest.fn().mockResolvedValue(null),
          } as unknown as PaymentProvidersService;
          const stripe = {
            gateway: { createGiftCheckoutSession },
          } as unknown as StripePaymentProvider;
          await run(
            new GiftsService(scoped, payments, stripe),
            tx,
            ids,
            createGiftCheckoutSession,
          );
          throw new Rollback();
        },
        { timeout: 30_000 },
      ),
    ).rejects.toBeInstanceOf(Rollback);
  }

  const card = { cardDesign: 'festive' as const, message: 'Merry Christmas, Ms Kumari!' };

  it('offers the tutors who teach the family’s children, and nobody else', () =>
    inRollback(async (gifts, _tx, ids) => {
      const options = await gifts.options(ids.guardianAuth, ids.org);
      expect(options.settings).toMatchObject({
        enabled: true,
        currency: 'USD',
        feeBasisPoints: 290,
      });
      expect(options.tutors).toEqual([
        expect.objectContaining({
          tutorProfileId: ids.tutor,
          displayName: 'Ms Kumari',
          learners: [{ profileId: ids.learner, displayName: 'Nethmi' }],
          classroomTitles: ['English with Ms Kumari'],
        }),
      ]);
      await expect(
        gifts.send(ids.guardianAuth, ids.org, {
          tutorProfileId: ids.otherTutor,
          giftMinor: 2500,
          operationKey: randomUUID(),
          ...card,
        }),
      ).rejects.toThrow('You can send a gift to a tutor who teaches your child');
    }));

  it('charges the gift plus its fee, records it once from the webhook, and tells the tutor', () =>
    inRollback(async (gifts, tx, ids, createGiftCheckoutSession) => {
      const sent = await gifts.send(ids.guardianAuth, ids.org, {
        tutorProfileId: ids.tutor,
        learnerProfileId: ids.learner,
        giftMinor: 2500,
        operationKey: randomUUID(),
        returnUrl: '/gifts-org/gifts',
        ...card,
      });
      // 2.9% of $25.00 is 72.5 cents, rounded to 73, plus 30 cents.
      expect(sent).toMatchObject({
        giftMinor: 2500,
        feeMinor: 103,
        totalMinor: 2603,
        currency: 'USD',
      });
      expect(sent.checkout).toEqual({
        kind: 'redirect',
        url: 'https://checkout.stripe.test/session',
      });
      expect(createGiftCheckoutSession).toHaveBeenCalledWith(
        expect.objectContaining({
          giftMinor: 2500,
          feeMinor: 103,
          tutorName: 'Ms Kumari',
          accountId: 'acct_gifts',
        }),
      );
      const sessionId = `cs_test_${sent.giftId}`;
      await expect(
        gifts.checkoutState(ids.guardianAuth, ids.org, sessionId),
      ).resolves.toEqual({
        kind: 'gift',
        state: 'pending',
        bookingOutcome: null,
      });

      // A payment that doesn't match the gift's total is refused.
      await expect(
        recordTutorGiftPayment(tx, 'acct_gifts', {
          giftId: sent.giftId,
          paymentIntentId: 'pi_gift',
          amountMinor: 2500,
          currency: 'USD',
        }),
      ).rejects.toThrow('does not match a gift');

      const paid = {
        giftId: sent.giftId,
        paymentIntentId: 'pi_gift',
        amountMinor: 2603,
        currency: 'USD',
      };
      await recordTutorGiftPayment(tx, 'acct_gifts', paid);
      await recordTutorGiftPayment(tx, 'acct_gifts', paid);
      await expect(
        gifts.checkoutState(ids.guardianAuth, ids.org, sessionId),
      ).resolves.toMatchObject({
        state: 'settled',
      });
      const notices = await outbox(tx, ids.org);
      expect(notices).toEqual([
        expect.objectContaining({
          verb: 'billing.gift.received',
          recipientProfileIds: [ids.tutor],
          amountMinor: 2500,
          fromName: 'Nethmi',
          giftFor: 'tutor',
        }),
      ]);

      // The tutor sees the gift and the card, never the fee.
      const [received] = await gifts.received(ids.tutorAuth, ids.org);
      expect(received).toMatchObject({
        id: sent.giftId,
        status: 'paid',
        giftMinor: 2500,
        feeMinor: null,
        fromName: 'Nethmi',
        message: 'Merry Christmas, Ms Kumari!',
        cardDesign: 'festive',
      });
    }));

  it('lets the tutor thank the family once, and keeps contact details out of notes', () =>
    inRollback(async (gifts, tx, ids) => {
      const giftId = await paidGift(gifts, tx, ids);
      await expect(
        gifts.thank(
          ids.tutorAuth,
          ids.org,
          giftId,
          'Thank you! WhatsApp me on 077 123 4567',
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'contact_details' }),
      });

      const thanked = await gifts.thank(
        ids.tutorAuth,
        ids.org,
        giftId,
        'Thank you, Nethmi! Your story about the lantern made my week.',
      );
      expect(thanked.thankYouNote).toBe(
        'Thank you, Nethmi! Your story about the lantern made my week.',
      );
      await expect(gifts.thank(ids.tutorAuth, ids.org, giftId, 'Again')).rejects.toThrow(
        'already sent a thank-you note',
      );
      const notice = (await outbox(tx, ids.org)).find(
        (row) => row.verb === 'billing.gift.thanked',
      );
      // The parent who paid and the child the card was from both get the note.
      expect(notice).toMatchObject({
        recipientProfileIds: [ids.guardianProfile, ids.learner],
        tutorName: 'Ms Kumari',
        giftFor: 'family',
      });

      // The family sees the note; so does the child, signed in.
      const [sent] = await gifts.sent(ids.guardianAuth, ids.org);
      expect(sent).toMatchObject({
        id: giftId,
        feeMinor: 103,
        thankYouNote: expect.stringContaining('lantern'),
      });
      const [fromChild] = await gifts.sent(ids.learnerAuth, ids.org);
      expect(fromChild).toMatchObject({
        id: giftId,
        feeMinor: null,
        thankYouNote: expect.any(String),
      });
    }));

  it('shows staff what each tutor is owed, and passes gifts on with a payout', () =>
    inRollback(async (gifts, tx, ids) => {
      const giftId = await paidGift(gifts, tx, ids);
      const owed = await gifts.toPassOn('auth', ids.org);
      expect(owed.tutors).toEqual([
        {
          tutorProfileId: ids.tutor,
          tutorName: 'Ms Kumari',
          owedMinor: 2500,
          giftCount: 1,
        },
      ]);

      const [payout] = await tx.$queryRaw<Array<{ id: string }>>`
        insert into public.tutor_payouts (org_id, tutor_profile_id, currency, amount_minor, paid_on,
          method, recorded_by_account_id)
        values (${ids.org}::uuid, ${ids.tutor}::uuid, 'USD', 42500, current_date, 'bank_transfer',
          ${ids.staff}::uuid)
        returning id
      `;
      const after = await gifts.markPassedOn('auth', ids.org, {
        giftIds: [giftId],
        payoutId: payout!.id,
        note: 'With December pay',
      });
      expect(after.tutors).toEqual([]);
      await expect(
        gifts.markPassedOn('auth', ids.org, { giftIds: [giftId] }),
      ).rejects.toThrow('already passed on');
      const notice = (await outbox(tx, ids.org)).find(
        (row) => row.verb === 'billing.gift.passed_on',
      );
      expect(notice).toMatchObject({
        recipientProfileIds: [ids.tutor],
        amountMinor: 2500,
      });
      const [received] = await gifts.received(ids.tutorAuth, ids.org);
      expect(received!.passedOnAt).not.toBeNull();
    }));

  it('opens a moment during its dates, and stops gifts when the academy turns them off', () =>
    inRollback(async (gifts, _tx, ids) => {
      // The academy's calendar day: its billing timezone is Asia/Colombo.
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo' }).format(
        new Date(),
      );
      await gifts.saveMoment('auth', ids.org, {
        title: 'Christmas',
        prompt: 'Thank your tutor this Christmas',
        startsOn: today,
        endsOn: today,
      });
      await expect(gifts.options(ids.guardianAuth, ids.org)).resolves.toMatchObject({
        moment: { title: 'Christmas', prompt: 'Thank your tutor this Christmas' },
      });
      await gifts.updateSettings('auth', ids.org, {
        enabled: false,
        presetAmountsMinor: [1000],
        minAmountMinor: 500,
        maxAmountMinor: 10000,
        feeBasisPoints: 0,
        feeFixedMinor: 0,
      });
      await expect(
        gifts.send(ids.guardianAuth, ids.org, {
          tutorProfileId: ids.tutor,
          giftMinor: 1000,
          operationKey: randomUUID(),
          ...card,
        }),
      ).rejects.toThrow('Gifts are switched off');
    }));

  it('refuses new gifts and notes while enable-tutor-gifts is off', () =>
    inRollback(async (gifts, _tx, ids, createGiftCheckoutSession) => {
      evaluateApiBooleanFlag.mockResolvedValue(false);
      await expect(gifts.options(ids.guardianAuth, ids.org)).rejects.toThrow(
        'Gifts to tutors are not available yet.',
      );
      await expect(
        gifts.send(ids.guardianAuth, ids.org, {
          tutorProfileId: ids.tutor,
          giftMinor: 1000,
          operationKey: randomUUID(),
          ...card,
        }),
      ).rejects.toThrow('Gifts to tutors are not available yet.');
      expect(createGiftCheckoutSession).not.toHaveBeenCalled();
      expect(evaluateApiBooleanFlag).toHaveBeenCalledWith(
        expect.objectContaining({
          flagKey: 'enable-tutor-gifts',
          distinctId: ids.guardianProfile,
        }),
      );
      // Cards already sent stay readable.
      await expect(gifts.sent(ids.guardianAuth, ids.org)).resolves.toEqual([]);
    }));

  it('keeps a gift’s amount and card fixed once written', () =>
    inRollback(async (gifts, tx, ids) => {
      const giftId = await paidGift(gifts, tx, ids);
      await expect(
        tx.$executeRaw`update public.tutor_gifts set gift_minor = 1 where id = ${giftId}::uuid`,
      ).rejects.toThrow(/cannot change/);
    }));
});

async function paidGift(gifts: GiftsService, tx: Prisma.TransactionClient, ids: Fixture) {
  const sent = await gifts.send(ids.guardianAuth, ids.org, {
    tutorProfileId: ids.tutor,
    learnerProfileId: ids.learner,
    giftMinor: 2500,
    cardDesign: 'lantern',
    message: 'Happy Vesak!',
    operationKey: randomUUID(),
  });
  await recordTutorGiftPayment(tx, 'acct_gifts', {
    giftId: sent.giftId,
    paymentIntentId: `pi_${sent.giftId}`,
    amountMinor: sent.totalMinor,
    currency: 'USD',
  });
  return sent.giftId;
}

async function outbox(tx: Prisma.TransactionClient, orgId: string) {
  const rows = await tx.$queryRaw<Array<{ payload: Record<string, unknown> }>>`
    select payload from public.event_outbox
     where org_id = ${orgId}::uuid and dedupe_key like 'tutor_gift:%' order by created_at, id
  `;
  return rows.map((row) => row.payload);
}

async function seed(tx: Prisma.TransactionClient) {
  const ids = {
    org: randomUUID(),
    family: randomUUID(),
    staff: randomUUID(),
    guardianAuth: randomUUID(),
    guardianAccount: randomUUID(),
    guardianProfile: randomUUID(),
    learnerAuth: randomUUID(),
    learnerAccount: randomUUID(),
    learner: randomUUID(),
    tutorAuth: randomUUID(),
    tutorAccount: randomUUID(),
    tutor: randomUUID(),
    otherTutorAccount: randomUUID(),
    otherTutor: randomUUID(),
    space: randomUUID(),
  };
  const users = [ids.guardianAuth, ids.learnerAuth, ids.tutorAuth];
  for (const id of users)
    await tx.$executeRaw`
      insert into auth.users (instance_id, id, aud, role, email)
      values ('00000000-0000-0000-0000-000000000000', ${id}::uuid, 'authenticated', 'authenticated',
              ${`${id}@example.invalid`})
    `;
  await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${ids.org}::uuid, 'Gifts', ${`gifts-${ids.org}`})`;
  await tx.$executeRaw`
    insert into public.accounts (id, org_id, auth_user_id, email, status) values
      (${ids.staff}::uuid, ${ids.org}::uuid, null, null, 'active'),
      (${ids.guardianAccount}::uuid, ${ids.org}::uuid, ${ids.guardianAuth}::uuid, 'parent@example.invalid', 'active'),
      (${ids.learnerAccount}::uuid, ${ids.org}::uuid, ${ids.learnerAuth}::uuid, null, 'active'),
      (${ids.tutorAccount}::uuid, ${ids.org}::uuid, ${ids.tutorAuth}::uuid, null, 'active'),
      (${ids.otherTutorAccount}::uuid, ${ids.org}::uuid, null, null, 'active')
  `;
  await tx.$executeRaw`
    insert into public.profiles (id, org_id, account_id, kind, display_name) values
      (${ids.guardianProfile}::uuid, ${ids.org}::uuid, ${ids.guardianAccount}::uuid, 'guardian', 'Dilani'),
      (${ids.learner}::uuid, ${ids.org}::uuid, ${ids.learnerAccount}::uuid, 'child', 'Nethmi'),
      (${ids.tutor}::uuid, ${ids.org}::uuid, ${ids.tutorAccount}::uuid, 'educator', 'Ms Kumari'),
      (${ids.otherTutor}::uuid, ${ids.org}::uuid, ${ids.otherTutorAccount}::uuid, 'educator', 'Mr Other')
  `;
  await tx.$executeRaw`
    insert into public.educator_profiles (profile_id, org_id) values
      (${ids.tutor}::uuid, ${ids.org}::uuid), (${ids.otherTutor}::uuid, ${ids.org}::uuid)
  `;
  await tx.$executeRaw`
    insert into public.org_billing_settings (org_id, effective_from, currency, billing_timezone, created_by_account_id)
    values (${ids.org}::uuid, '2020-01-01', 'USD', 'Asia/Colombo', ${ids.staff}::uuid)
  `;
  await tx.$executeRaw`insert into public.families (id, org_id, display_name) values (${ids.family}::uuid, ${ids.org}::uuid, 'Perera')`;
  await tx.$executeRaw`
    insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
    values (${ids.org}::uuid, ${ids.family}::uuid, ${ids.guardianAccount}::uuid, ${ids.learnerAccount}::uuid, 'guardian')
  `;
  await tx.$executeRaw`
    insert into public.learning_spaces (id, org_id, kind, status, title)
    values (${ids.space}::uuid, ${ids.org}::uuid, 'one_on_one', 'active', 'English with Ms Kumari')
  `;
  await tx.$executeRaw`
    insert into public.learning_space_participants (org_id, learning_space_id, profile_id) values
      (${ids.org}::uuid, ${ids.space}::uuid, ${ids.tutor}::uuid),
      (${ids.org}::uuid, ${ids.space}::uuid, ${ids.learner}::uuid)
  `;
  return ids;
}
