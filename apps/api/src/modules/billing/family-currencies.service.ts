import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type {
  FamilyBillingCurrencyVM,
  FamilyCurrenciesVM,
  FamilyCurrencyChangeBlock,
  PublishFamilyCurrencyPayload,
  SetFamilyBillingCurrencyPayload,
} from '@iconicedu/shared-types';
import type { Prisma } from '@prisma/client';
import { isCurrencyCode } from '@iconicedu/utils';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { requireGuardianForFamily } from '@iconicedu/api/modules/booking/booking-access';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';
import { requireBillingStaff } from './require-billing-staff';
import {
  academyCurrencyOf,
  familyCurrenciesFlagOn,
  readFamilyCurrencySettings,
  storedFamilyCurrency,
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
  const [settings, counts, [total]] = await Promise.all([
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
  ]);
  const byCurrency = new Map(counts.map((row) => [row.currency, Number(row.families)]));
  const elsewhere = [...byCurrency.entries()]
    .filter(([currency]) => currency !== academyCurrency)
    .reduce((sum, [, families]) => sum + families, 0);
  return {
    academyCurrency,
    currencies: [...settings.values()].map((state) => ({
      currency: state.currency,
      academy: state.currency === academyCurrency,
      enabled: state.enabled,
      roundingStepMinor: state.roundingStepMinor,
      roundingStepIsDefault: state.roundingStepIsDefault,
      familyCount:
        state.currency === academyCurrency
          ? Math.max(Number(total?.families ?? 0) - elsewhere, 0)
          : (byCurrency.get(state.currency) ?? 0),
    })),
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
    await this.requireFlag(orgId);
    return readFamilyCurrenciesVM(this.prisma, orgId, await this.academyCurrency(orgId));
  }

  /** Staff enable or disable a currency, or change its rounding step. */
  async publish(authUserId: string, orgId: string, input: PublishFamilyCurrencyPayload) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.settings');
    await this.requireFlag(orgId);
    const currency = input.currency.toUpperCase();
    if (!isCurrencyCode(currency)) throw new BadRequestException('Unknown currency');
    const academyCurrency = await this.academyCurrency(orgId);
    if (currency === academyCurrency)
      throw new BadRequestException(
        'The academy currency is always enabled and is never rounded.',
      );
    const step = input.roundingStepMinor;
    if (
      step !== null &&
      (!Number.isSafeInteger(step) || step < 1 || step > MAX_ROUNDING_STEP_MINOR)
    )
      throw new BadRequestException('The rounding step is out of range');
    const reason = input.reason.trim();
    if (!reason) throw new BadRequestException('A reason is required');
    return this.prisma.$transaction(async (tx) => {
      const setting = await tx.familyCurrencySetting.create({
        data: {
          orgId,
          currency,
          enabled: input.enabled,
          roundingStepMinor: step === null ? null : BigInt(step),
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
        afterValues: { currency, enabled: input.enabled, roundingStepMinor: step },
      });
      return setting;
    });
  }

  /** A family's currency and what it may switch to, for its guardian. */
  async forGuardian(authUserId: string, orgId: string, familyId: string) {
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    await this.requireFlag(orgId);
    return this.familyVM(orgId, familyId);
  }

  async forStaff(authUserId: string, orgId: string, familyId: string) {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    await this.requireFlag(orgId);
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
    await this.requireFlag(orgId);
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
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    await this.requireFlag(orgId);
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
        const before =
          (await storedFamilyCurrency(tx, orgId, familyId)) ?? academyCurrency;
        if (before === currency) return;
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
    const [settings, stored, blockedBy] = await Promise.all([
      readFamilyCurrencySettings(this.prisma, orgId, academyCurrency),
      storedFamilyCurrency(this.prisma, orgId, familyId),
      this.blockers(this.prisma, orgId, familyId),
    ]);
    return {
      familyId,
      currency: stored ?? academyCurrency,
      academyCurrency,
      options: [...settings.values()]
        .filter((state) => state.enabled)
        .map((state) => state.currency),
      blockedBy,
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

  private async requireFlag(orgId: string) {
    if (!(await familyCurrenciesFlagOn(orgId)))
      throw new ForbiddenException(
        'Family currencies are not available for this organization',
      );
  }

  private async academyCurrency(orgId: string) {
    const currency = await academyCurrencyOf(this.prisma, orgId, new Date());
    if (!currency)
      throw new ConflictException('Billing is not set up for this organization');
    return currency;
  }
}
