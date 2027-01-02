import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import type {
  FamilyBillingCurrencyVM,
  FamilyCurrenciesVM,
  FamilyCurrencyChangeBlock,
  FamilyCurrencyChoicesVM,
  PublishFamilyCurrencyPayload,
  SetFamilyBillingCurrencyPayload,
} from '@iconicedu/shared-types';
import type { Prisma } from '@prisma/client';
import { currencyForCountry, isCurrencyCode } from '@iconicedu/utils';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { requireGuardianForFamily } from '@iconicedu/api/modules/booking/booking-access';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';
import { requireBillingStaff } from './require-billing-staff';
import {
  academyCurrencyOf,
  readFamilyCurrencySettings,
  cardMatchesCurrency,
  familyCardCountries,
  familyWaitingFor,
  resolveFamilyCurrency,
} from './family-currency';

type Db = Pick<
  PrismaService,
  '$queryRaw' | 'familyCurrencySetting' | 'orgBillingSetting'
>;

const MAX_ROUNDING_STEP_MINOR = 100_000_000;

/** The staff Currencies section: every currency families may pay in, with how many use it. */
export async function readFamilyCurrenciesVM(
  db: Db,
  orgId: string,
  academyCurrency: string,
): Promise<FamilyCurrenciesVM> {
  const [settings, counts, [total], review, tutors] = await Promise.all([
    readFamilyCurrencySettings(db, orgId, academyCurrency),
    db.$queryRaw<Array<{ currency: string; families: bigint }>>`
      select latest.currency, count(*)::bigint as families
        from (
          select distinct on (choice.family_id) choice.currency
            from public.family_billing_currencies choice
            join public.families family
              on family.org_id = choice.org_id and family.id = choice.family_id
             and family.deleted_at is null
           where choice.org_id = ${orgId}::uuid
           order by choice.family_id, choice.created_at desc, choice.id desc
        ) latest
       group by latest.currency
    `,
    db.$queryRaw<Array<{ families: bigint }>>`
      select count(*)::bigint as families from public.families
       where org_id = ${orgId}::uuid and deleted_at is null
    `,
    // Families billed outside the academy currency, with their first guardian's
    // country and their saved cards' countries.
    db.$queryRaw<
      Array<{
        familyId: string;
        familyName: string;
        currency: string;
        profileCountry: string | null;
        cardCountries: string[];
      }>
    >`
      select latest.family_id as "familyId", family.display_name as "familyName",
             latest.currency,
             (select profile.country_code
                from public.family_links link
                join public.profiles profile on profile.org_id = link.org_id
                 and profile.account_id = link.guardian_account_id
                 and profile.kind = 'guardian' and profile.deleted_at is null
               where link.org_id = latest.org_id and link.family_id = latest.family_id
                 and link.deleted_at is null and profile.country_code is not null
               order by link.created_at, link.id
               limit 1) as "profileCountry",
             coalesce(array(
               select distinct method.card_country
                 from public.family_payment_methods method
                 join public.family_billing_accounts account
                   on account.org_id = method.org_id and account.id = method.billing_account_id
                where account.org_id = latest.org_id and account.family_id = latest.family_id
                  and method.card_country is not null and method.status <> 'pending'
                order by 1
             ), '{}') as "cardCountries"
        from (
          select distinct on (choice.family_id) choice.org_id, choice.family_id, choice.currency
            from public.family_billing_currencies choice
           where choice.org_id = ${orgId}::uuid
           order by choice.family_id, choice.created_at desc, choice.id desc
        ) latest
        join public.families family
          on family.org_id = latest.org_id and family.id = latest.family_id
         and family.deleted_at is null
       where latest.currency <> ${academyCurrency}
       order by family.display_name, latest.family_id
    `,
    // ADR-040 §9: active tutors by the currency they are paid in this month.
    db.$queryRaw<Array<{ currency: string; tutors: bigint }>>`
      select coalesce(pay.currency, ${academyCurrency}) as currency,
             count(*)::bigint as tutors
        from public.profiles profile
        join public.accounts account
          on account.org_id = profile.org_id and account.id = profile.account_id
         and account.status = 'active' and account.deleted_at is null
        join public.educator_profiles tutor
          on tutor.org_id = profile.org_id and tutor.profile_id = profile.id
         and tutor.deleted_at is null
        left join lateral (
          select choice.currency from public.tutor_pay_currencies choice
           where choice.org_id = profile.org_id and choice.tutor_profile_id = profile.id
             and choice.effective_month <= date_trunc('month', current_date)::date
           order by choice.effective_month desc
           limit 1
        ) pay on true
       where profile.org_id = ${orgId}::uuid and profile.kind = 'educator'
         and profile.deleted_at is null
       group by 1
    `,
  ]);
  const byCurrency = new Map(counts.map((row) => [row.currency, Number(row.families)]));
  const elsewhere = [...byCurrency.entries()]
    .filter(([currency]) => currency !== academyCurrency)
    .reduce((sum, [, families]) => sum + families, 0);
  return {
    academyCurrency,
    tutorCounts: Object.fromEntries(
      tutors.map((row) => [row.currency, Number(row.tutors)]),
    ),
    currencies: [...settings.values()].map((state) => ({
      currency: state.currency,
      academy: state.currency === academyCurrency,
      enabled: state.enabled,
      roundingStepMinor: state.roundingStepMinor,
      roundingStepIsDefault: state.roundingStepIsDefault,
      regional: state.regional,
      familyCount:
        state.currency === academyCurrency
          ? Math.max(Number(total?.families ?? 0) - elsewhere, 0)
          : (byCurrency.get(state.currency) ?? 0),
    })),
    // ADR-035: a family is listed when neither its guardian's country nor any
    // saved card uses its currency. Regional currencies come first.
    review: review
      .filter(
        (row) =>
          currencyForCountry(row.profileCountry) !== row.currency &&
          !cardMatchesCurrency(row.cardCountries, row.currency),
      )
      .map((row) => ({ ...row, regional: settings.get(row.currency)?.regional ?? false }))
      .sort((a, b) => Number(b.regional) - Number(a.regional)),
  };
}

/**
 * ADR-035 phase 3: families billed in their own currency. Staff enable the
 * currencies families may pay in; a guardian chooses their family's currency
 * while nothing is in flight, and staff may change it at any time with a
 * reason. Classes already booked keep billing in the currency they were booked
 * in; new bookings, top-ups and bills use the new one.
 */
/** Moves a family's booked classes to its new currency (ADR-035 phase 3a-2). */
export type MoveClasses = (
  tx: Prisma.TransactionClient,
  input: {
    orgId: string;
    familyId: string;
    currency: string;
    reason: string;
    staffId: string;
    operationKey: string;
  },
) => Promise<string[]>;

@Injectable()
export class FamilyCurrenciesService {
  constructor(private readonly prisma: PrismaService) {}

  async overview(authUserId: string, orgId: string): Promise<FamilyCurrenciesVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    return readFamilyCurrenciesVM(this.prisma, orgId, await this.academyCurrency(orgId));
  }

  /** Staff enable or disable a currency, or change its rounding step. */
  async publish(authUserId: string, orgId: string, input: PublishFamilyCurrencyPayload) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.settings');
    const currency = input.currency.toUpperCase();
    if (!isCurrencyCode(currency)) throw new BadRequestException('Unknown currency');
    const academyCurrency = await this.academyCurrency(orgId);
    if (currency === academyCurrency && !input.enabled)
      throw new BadRequestException('The academy currency is always enabled.');
    if (currency === academyCurrency && input.regional)
      throw new BadRequestException(
        'The academy currency sets the reference prices and cannot be regional.',
      );
    const step = input.roundingStepMinor;
    if (
      step !== null &&
      (!Number.isSafeInteger(step) || step < 1 || step > MAX_ROUNDING_STEP_MINOR)
    )
      throw new BadRequestException('The rounding step is out of range');
    const reason = input.reason.trim();
    if (!reason) throw new BadRequestException('A reason is required');
    // Left out, `regional` keeps the currency's current value.
    const regional =
      input.regional ??
      (await readFamilyCurrencySettings(this.prisma, orgId, academyCurrency)).get(
        currency,
      )?.regional ??
      false;
    return this.prisma.$transaction(async (tx) => {
      const setting = await tx.familyCurrencySetting.create({
        data: {
          orgId,
          currency,
          enabled: input.enabled,
          roundingStepMinor: step === null ? null : BigInt(step),
          regional,
          createdByAccountId: actorId,
        },
        select: { id: true },
      });
      await recordBillingAudit(tx, {
        orgId,
        actorId,
        actorKind: 'staff',
        action: 'family_currencies_published',
        targetId: setting.id,
        reason,
        requestSource: 'billing-api',
        beforeValues: {},
        afterValues: {
          currency,
          enabled: input.enabled,
          roundingStepMinor: step,
          regional,
        },
      });
      return setting;
    });
  }

  /** ADR-043 §3: what a parent chooses from at sign-up. Any member may read it. */
  async choices(authUserId: string, orgId: string): Promise<FamilyCurrencyChoicesVM> {
    await loadOrgAccess(authUserId, orgId);
    const academyCurrency = await academyCurrencyOf(this.prisma, orgId, new Date());
    if (!academyCurrency) return { academyCurrency, offered: [], regional: [] };
    const enabled = [
      ...(await readFamilyCurrencySettings(this.prisma, orgId, academyCurrency)).values(),
    ].filter((state) => state.enabled);
    const named = (regional: boolean) =>
      enabled
        .filter((state) => state.regional === regional)
        .map(({ currency }) => currency);
    return { academyCurrency, offered: named(false), regional: named(true) };
  }

  /** A family's currency and what it may switch to, for its guardian. */
  async forGuardian(authUserId: string, orgId: string, familyId: string) {
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    return this.familyVM(orgId, familyId);
  }

  async forStaff(authUserId: string, orgId: string, familyId: string) {
    await requireBillingStaff(authUserId, orgId, 'billing.view', { familyId });
    return this.familyVM(orgId, familyId);
  }

  /** A guardian changes their family's currency while nothing is in flight. */
  async setByGuardian(
    authUserId: string,
    orgId: string,
    familyId: string,
    input: SetFamilyBillingCurrencyPayload,
  ) {
    const guardianId = await requireGuardianForFamily(this.prisma, {
      authUserId,
      orgId,
      familyId,
    });
    return this.change(orgId, familyId, input.currency, {
      kind: 'guardian',
      accountId: guardianId,
      reason: null,
    });
  }

  /**
   * Staff change a family's currency with a reason, even with classes active
   * (ADR-035 question 3). Those classes keep billing in their booked currency.
   */
  /**
   * Staff can move a family at any time. `moveClasses` (phase 3a-2) moves its
   * booked classes to the new currency in the same transaction, so the family
   * and its classes never disagree.
   */
  async setByStaff(
    authUserId: string,
    orgId: string,
    familyId: string,
    input: SetFamilyBillingCurrencyPayload,
    moveClasses?: MoveClasses,
  ) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.operate', {
      familyId,
    });
    const reason = input.reason?.trim();
    if (!reason) throw new BadRequestException('A reason is required');
    return this.change(
      orgId,
      familyId,
      input.currency,
      { kind: 'staff', accountId: actorId, reason },
      moveClasses,
    );
  }

  private async change(
    orgId: string,
    familyId: string,
    requested: string,
    by: { kind: 'guardian' | 'staff'; accountId: string; reason: string | null },
    moveClasses?: MoveClasses,
  ): Promise<FamilyBillingCurrencyVM> {
    const currency = requested.toUpperCase();
    const academyCurrency = await this.academyCurrency(orgId);
    const settings = await readFamilyCurrencySettings(
      this.prisma,
      orgId,
      academyCurrency,
    );
    if (!settings.get(currency)?.enabled)
      throw new BadRequestException('Families cannot pay in that currency.');
    let movedClassCount = 0;
    await this.prisma.$transaction(
      async (tx) => {
        // One change at a time per family.
        await tx.$queryRaw`
        select id from public.families
         where org_id = ${orgId}::uuid and id = ${familyId}::uuid for update
      `;
        const before = await resolveFamilyCurrency(tx, {
          orgId,
          familyId,
          academyCurrency,
        });
        // A waiting family has nothing stored: choosing the academy currency settles it.
        if (
          before === currency &&
          !(await familyWaitingFor(tx, { orgId, familyId, academyCurrency }))
        )
          return;
        if (by.kind === 'guardian' && settings.get(currency)?.regional) {
          // ADR-035: regional prices need a card from a country using the currency.
          const cards = await familyCardCountries(tx, orgId, familyId);
          if (!cardMatchesCurrency(cards, currency))
            throw new ConflictException({
              code: 'currency_needs_matching_card',
              message: `To pay in ${currency}, save a card issued in a country that uses ${currency}, or ask the academy.`,
            });
        }
        if (by.kind === 'guardian') {
          const blockedBy = await this.blockers(tx, orgId, familyId);
          if (blockedBy.length)
            throw new ConflictException({
              code: 'currency_change_blocked',
              message:
                'Your billing currency can change only when no class is active, no booking is waiting for payment and no bill is unpaid. Ask the academy to change it.',
              blockedBy,
            });
        }
        const row = await tx.familyBillingCurrency.create({
          data: {
            orgId,
            familyId,
            currency,
            changedByKind: by.kind,
            reason: by.reason,
            createdByAccountId: by.accountId,
          },
          select: { id: true },
        });
        const moved =
          by.kind === 'staff' && moveClasses
            ? await moveClasses(tx, {
                orgId,
                familyId,
                currency,
                reason: by.reason!,
                staffId: by.accountId,
                operationKey: `family-currency:${row.id}`,
              })
            : [];
        movedClassCount = moved.length;
        if (by.kind === 'staff')
          await recordBillingAudit(tx, {
            orgId,
            actorId: by.accountId,
            actorKind: 'staff',
            action: 'family_currency_changed',
            targetId: row.id,
            reason: by.reason!,
            requestSource: 'billing-api',
            beforeValues: { familyId, currency: before },
            afterValues: { familyId, currency, movedEnrollmentIds: moved },
          });
      },
      { timeout: 120_000, maxWait: 10_000 },
    );
    return { ...(await this.familyVM(orgId, familyId)), movedClassCount };
  }

  private async familyVM(
    orgId: string,
    familyId: string,
  ): Promise<FamilyBillingCurrencyVM> {
    const academyCurrency = await this.academyCurrency(orgId);
    const [settings, stored, waitingFor, blockedBy, cards] = await Promise.all([
      readFamilyCurrencySettings(this.prisma, orgId, academyCurrency),
      resolveFamilyCurrency(this.prisma, { orgId, familyId, academyCurrency }),
      familyWaitingFor(this.prisma, { orgId, familyId, academyCurrency }),
      this.blockers(this.prisma, orgId, familyId),
      familyCardCountries(this.prisma, orgId, familyId),
    ]);
    const enabled = [...settings.values()].filter((state) => state.enabled);
    return {
      familyId,
      currency: stored,
      waitingFor,
      academyCurrency,
      options: enabled.map((state) => state.currency),
      blockedBy,
      cardRequired: enabled
        .filter(
          (state) =>
            state.regional &&
            state.currency !== stored &&
            !cardMatchesCurrency(cards, state.currency),
        )
        .map((state) => state.currency),
    };
  }

  /** What stops a guardian changing the currency: anything priced in the old one. */
  private async blockers(
    db: Pick<PrismaService, '$queryRaw'>,
    orgId: string,
    familyId: string,
  ): Promise<FamilyCurrencyChangeBlock[]> {
    const [row] = await db.$queryRaw<
      Array<{ activeClass: boolean; bookingHold: boolean; unpaidBill: boolean }>
    >`
      select
        exists (
          select 1 from public.tutoring_enrollments enrollment
           where enrollment.org_id = ${orgId}::uuid
             and enrollment.billing_family_id = ${familyId}::uuid
             and enrollment.status <> 'withdrawn'
        ) as "activeClass",
        exists (
          select 1 from public.booking_holds hold
           where hold.org_id = ${orgId}::uuid
             and hold.billing_family_id = ${familyId}::uuid
             and hold.status = 'held' and hold.expires_at > now()
        ) as "bookingHold",
        exists (
          select 1 from public.billing_documents document
            join public.family_billing_accounts account
              on account.org_id = document.org_id and account.id = document.billing_account_id
           where document.org_id = ${orgId}::uuid
             and account.family_id = ${familyId}::uuid
             and document.status = 'issued' and document.kind <> 'credit_note'
        ) as "unpaidBill"
    `;
    const blocks: FamilyCurrencyChangeBlock[] = [];
    if (row?.activeClass) blocks.push('active_class');
    if (row?.bookingHold) blocks.push('booking_hold');
    if (row?.unpaidBill) blocks.push('unpaid_bill');
    return blocks;
  }

  private async academyCurrency(orgId: string) {
    const currency = await academyCurrencyOf(this.prisma, orgId, new Date());
    if (!currency)
      throw new ConflictException('Billing is not set up for this organization');
    return currency;
  }
}
