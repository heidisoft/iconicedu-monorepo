import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  CONTACT_DETAILS_MESSAGE,
  findContactDetails,
  giftProcessingFeeMinor,
} from '@iconicedu/utils';
import {
  GIFT_CARD_DESIGNS,
  platformFeatureFlagKeys,
  type CheckoutStateVM,
  type GiftAdminVM,
  type GiftCardDesign,
  type GiftMomentVM,
  type GiftOptionsVM,
  type GiftSettingsVM,
  type GiftableTutorVM,
  type GiftsToPassOnVM,
  type MarkGiftsPassedOnPayload,
  type SaveGiftMomentPayload,
  type SendTutorGiftPayload,
  type SendTutorGiftResultVM,
  type TutorGiftVM,
  type UpdateGiftSettingsPayload,
} from '@iconicedu/shared-types';
import { evaluateApiBooleanFlag } from '@iconicedu/api/lib/flags/posthog-openfeature';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';
import { requireBillingStaff } from '@iconicedu/api/modules/billing/require-billing-staff';
import {
  checkoutUiFor,
  toCheckoutStart,
} from '@iconicedu/api/modules/payments/checkout-start';
import { PaymentProvidersService } from '@iconicedu/api/modules/payments/payment-providers.service';
import { StripePaymentProvider } from '@iconicedu/api/modules/payments/stripe/stripe-payment-provider';
import { webOrigin, webReturnUrl } from '@iconicedu/api/modules/payments/web-return-url';
import { notifyGiftThanked, notifyGiftsPassedOn } from './gift-notices';

const REQUEST_SOURCE = 'gifts-api';
/** A gift page Stripe has closed (its 30-minute lifetime) is abandoned. */
const OPEN_GIFT_MINUTES = 31;

export const DEFAULT_GIFT_SETTINGS = {
  enabled: true,
  presetAmountsMinor: [1000, 2500, 5000],
  minAmountMinor: 500,
  maxAmountMinor: 50000,
  feeBasisPoints: 290,
  feeFixedMinor: 30,
} as const;

type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;

interface Guardian {
  accountId: string;
  profileId: string;
  email: string | null;
  familyIds: string[];
}

interface GiftRow {
  id: string;
  status: TutorGiftVM['status'];
  currency: string;
  giftMinor: bigint;
  feeMinor: bigint;
  cardDesign: GiftCardDesign;
  message: string | null;
  fromName: string | null;
  giverName: string | null;
  tutorProfileId: string;
  tutorName: string | null;
  momentTitle: string | null;
  createdAt: Date;
  paidAt: Date | null;
  thankYouNote: string | null;
  thankedAt: Date | null;
  passedOnAt: Date | null;
}

/** Trims a card message or note, refusing contact details (ADR-033 §5). */
export function cleanGiftText(value: string | undefined | null, label: string) {
  const text = value?.trim() ?? '';
  if (!text) return null;
  if (text.length > 1000)
    throw new BadRequestException(`${label} is 1,000 characters at most`);
  if (findContactDetails(text).length)
    throw new BadRequestException({
      code: 'contact_details',
      message: CONTACT_DETAILS_MESSAGE,
    });
  return text;
}

/** Checks staff's gift settings: amounts the form can offer and a fee within reason. */
export function validateGiftSettings(input: UpdateGiftSettingsPayload) {
  const whole = (value: number) => Number.isSafeInteger(value) && value > 0;
  if (!whole(input.minAmountMinor) || !whole(input.maxAmountMinor))
    throw new BadRequestException('Set the smallest and largest gift above zero');
  if (input.maxAmountMinor < input.minAmountMinor)
    throw new BadRequestException('The largest gift must be at least the smallest');
  const presets = [...new Set(input.presetAmountsMinor)].sort((a, b) => a - b);
  if (!presets.length || presets.length > 6)
    throw new BadRequestException('Offer between one and six suggested amounts');
  if (
    presets.some(
      (amount) =>
        !whole(amount) || amount < input.minAmountMinor || amount > input.maxAmountMinor,
    )
  )
    throw new BadRequestException(
      'Each suggested amount must be within the smallest and largest gift',
    );
  if (
    !Number.isInteger(input.feeBasisPoints) ||
    input.feeBasisPoints < 0 ||
    input.feeBasisPoints > 1000
  )
    throw new BadRequestException('The processing fee rate is between 0% and 10%');
  if (
    !Number.isSafeInteger(input.feeFixedMinor) ||
    input.feeFixedMinor < 0 ||
    input.feeFixedMinor > 10000
  )
    throw new BadRequestException('The fixed processing fee is out of range');
  return { ...input, presetAmountsMinor: presets };
}

/** A moment's dates: valid local dates, in order, no longer than two months. */
export function validateMoment(input: SaveGiftMomentPayload) {
  const title = input.title?.trim();
  if (!title || title.length > 80)
    throw new BadRequestException('Give the moment a short name');
  const prompt = input.prompt?.trim() || null;
  if (prompt && prompt.length > 280)
    throw new BadRequestException('Keep the invitation under 280 characters');
  const date = /^\d{4}-\d{2}-\d{2}$/;
  if (!date.test(input.startsOn) || !date.test(input.endsOn))
    throw new BadRequestException('Use dates like 2026-12-15');
  const start = new Date(`${input.startsOn}T00:00:00Z`);
  const end = new Date(`${input.endsOn}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()))
    throw new BadRequestException('Use real dates');
  const days = (end.getTime() - start.getTime()) / 86_400_000;
  if (days < 0) throw new BadRequestException('The moment ends on or after it starts');
  if (days > 62) throw new BadRequestException('A moment lasts two months at most');
  return { title, prompt, startsOn: start, endsOn: end };
}

function toDate(value: Date) {
  return value.toISOString().slice(0, 10);
}

/**
 * `enable-tutor-gifts` (default off) gates starting a gift and writing a thank-you
 * note. Reading cards, staff settings and passing gifts on stay open, and a gift
 * already paid still settles from Stripe's webhook, so switching it off strands nothing.
 */
async function assertGiftsAvailable(profileId: string) {
  const enabled = await evaluateApiBooleanFlag({
    flagKey: platformFeatureFlagKeys.enableTutorGifts,
    distinctId: profileId,
  });
  if (!enabled) throw new ForbiddenException('Gifts to tutors are not available yet.');
}

@Injectable()
export class GiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentProvidersService,
    private readonly stripe: StripePaymentProvider,
  ) {}

  // ---------------------------------------------------------------------------
  // Families
  // ---------------------------------------------------------------------------

  async options(authUserId: string, orgId: string): Promise<GiftOptionsVM> {
    const guardian = await this.requireGuardian(authUserId, orgId);
    await assertGiftsAvailable(guardian.profileId);
    const [settings, moment, tutors] = await Promise.all([
      this.readSettings(orgId),
      this.currentMoment(orgId),
      this.giftableTutors(orgId, guardian),
    ]);
    return { settings, moment, tutors };
  }

  async send(
    authUserId: string,
    orgId: string,
    input: SendTutorGiftPayload,
  ): Promise<SendTutorGiftResultVM> {
    const guardian = await this.requireGuardian(authUserId, orgId);
    await assertGiftsAvailable(guardian.profileId);
    const settings = await this.readSettings(orgId);
    if (!settings.enabled)
      throw new ForbiddenException('Gifts are switched off at this academy');
    if (!GIFT_CARD_DESIGNS.includes(input.cardDesign))
      throw new BadRequestException('Choose a card');
    const giftMinor = input.giftMinor;
    if (
      !Number.isSafeInteger(giftMinor) ||
      giftMinor < settings.minAmountMinor ||
      giftMinor > settings.maxAmountMinor
    )
      throw new BadRequestException('Choose an amount within the academy’s range');
    const message = cleanGiftText(input.message, 'A card message');
    const operationKey = input.operationKey?.trim();
    if (!operationKey || operationKey.length > 200)
      throw new BadRequestException('Missing operation key');

    const tutors = await this.giftableTutors(orgId, guardian);
    const tutor = tutors.find((row) => row.tutorProfileId === input.tutorProfileId);
    if (!tutor)
      throw new ForbiddenException(
        'You can send a gift to a tutor who teaches your child',
      );
    const familyId = await this.familyFor(
      orgId,
      guardian,
      tutor.tutorProfileId,
      input.learnerProfileId,
    );
    const feeMinor = giftProcessingFeeMinor(giftMinor, settings);

    const existing = await this.prisma.tutorGift.findUnique({
      where: { orgId_operationKey: { orgId, operationKey } },
    });
    if (existing) {
      if (existing.giverAccountId !== guardian.accountId)
        throw new ConflictException('Start the gift again');
      if (existing.status === 'paid')
        throw new ConflictException('This gift was already sent');
      throw new ConflictException({
        code: 'checkout_closed',
        message: 'This gift page has closed. Start the gift again.',
      });
    }

    const stripeAccountId = await this.payments.requireStripeCheckoutAccount(orgId);
    const gateway = this.stripe.gateway;
    if (!gateway)
      throw new ConflictException('Online payment is unavailable for this academy');
    const moment = await this.currentMoment(orgId);
    const gift = await this.prisma.tutorGift.create({
      data: {
        orgId,
        familyId,
        giverAccountId: guardian.accountId,
        giverProfileId: guardian.profileId,
        tutorProfileId: tutor.tutorProfileId,
        learnerProfileId: input.learnerProfileId ?? null,
        currency: settings.currency,
        giftMinor: BigInt(giftMinor),
        feeMinor: BigInt(feeMinor),
        cardDesign: input.cardDesign,
        message,
        momentId: moment?.id ?? null,
        stripeAccountId,
        operationKey,
      },
    });

    const origin = webOrigin();
    const returnUrl =
      (origin && input.returnUrl && webReturnUrl(origin, input.returnUrl)) ||
      (origin ? new URL('/', origin).toString() : null);
    if (!returnUrl)
      throw new ConflictException('The web address for payments is not set up');
    const client = await this.payments.checkoutClient(orgId, stripeAccountId);
    const ui = checkoutUiFor(input.ui, client);
    const session = await gateway.createGiftCheckoutSession({
      giftId: gift.id,
      accountId: stripeAccountId,
      currency: settings.currency,
      giftMinor,
      feeMinor,
      tutorName: tutor.displayName,
      customerEmail: guardian.email ?? undefined,
      successUrl: withQuery(returnUrl, { gift: gift.id, payment: 'success' }),
      cancelUrl: withQuery(returnUrl, { gift: gift.id, payment: 'cancelled' }),
      ui,
    });
    await this.prisma.tutorGift.update({
      where: { id: gift.id },
      data: { stripeSessionId: session.id },
    });
    return {
      giftId: gift.id,
      giftMinor,
      feeMinor,
      totalMinor: giftMinor + feeMinor,
      currency: settings.currency,
      checkout: toCheckoutStart(session, client),
    };
  }

  /** Where a gift's payment stands, for the page waiting on the webhook (ADR-030). */
  async checkoutState(
    authUserId: string,
    orgId: string,
    sessionId: string,
  ): Promise<CheckoutStateVM> {
    const guardian = await this.requireGuardian(authUserId, orgId).catch(() => null);
    const gift = await this.prisma.tutorGift.findFirst({
      where: { orgId, stripeSessionId: sessionId },
      select: { giverAccountId: true, familyId: true, status: true, createdAt: true },
    });
    if (!gift || !guardian || !guardian.familyIds.includes(gift.familyId))
      throw new NotFoundException('Checkout not found');
    const state =
      gift.status === 'paid'
        ? 'settled'
        : gift.status === 'failed'
          ? 'failed'
          : gift.status === 'expired' || isAbandoned(gift.createdAt)
            ? 'expired'
            : 'pending';
    return { kind: 'gift', state, bookingOutcome: null };
  }

  /**
   * Gifts a family sent, with the tutor's thank-you notes. A guardian sees their
   * families' gifts; a child signed in sees the cards sent in their name.
   */
  async sent(authUserId: string, orgId: string): Promise<TutorGiftVM[]> {
    const me = await this.readMember(authUserId, orgId);
    const guardian = await this.requireGuardian(authUserId, orgId).catch(() => null);
    const familyIds = guardian?.familyIds ?? [];
    if (!familyIds.length && me.kind !== 'child') return [];
    const rows = await this.readGifts(this.prisma, orgId, {
      familyIds,
      learnerProfileId: me.kind === 'child' ? me.profileId : null,
    });
    return rows.map((row) => toVM(row, { showFee: Boolean(guardian) }));
  }

  // ---------------------------------------------------------------------------
  // Tutors
  // ---------------------------------------------------------------------------

  async received(authUserId: string, orgId: string): Promise<TutorGiftVM[]> {
    const tutor = await this.requireTutor(authUserId, orgId);
    const rows = await this.readGifts(this.prisma, orgId, {
      tutorProfileId: tutor.profileId,
    });
    return rows.map((row) => toVM(row, { showFee: false }));
  }

  async thank(
    authUserId: string,
    orgId: string,
    giftId: string,
    note: string,
  ): Promise<TutorGiftVM> {
    const tutor = await this.requireTutor(authUserId, orgId);
    await assertGiftsAvailable(tutor.profileId);
    const text = cleanGiftText(note, 'A thank-you note');
    if (!text) throw new BadRequestException('Write a few words of thanks');
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.$executeRaw`
        update public.tutor_gifts set thank_you_note = ${text}, thanked_at = now()
         where org_id = ${orgId}::uuid and id = ${giftId}::uuid
           and tutor_profile_id = ${tutor.profileId}::uuid
           and status = 'paid' and thanked_at is null
      `;
      if (updated !== 1) {
        const gift = await tx.tutorGift.findFirst({
          where: { orgId, id: giftId, tutorProfileId: tutor.profileId },
          select: { status: true, thankedAt: true },
        });
        if (!gift || gift.status !== 'paid')
          throw new NotFoundException('Gift not found');
        throw new ConflictException('You already sent a thank-you note for this gift');
      }
      await notifyGiftThanked(tx, orgId, giftId);
      const [row] = await this.readGifts(tx, orgId, { giftId });
      return toVM(row!, { showFee: false });
    });
  }

  // ---------------------------------------------------------------------------
  // Staff
  // ---------------------------------------------------------------------------

  async admin(authUserId: string, orgId: string): Promise<GiftAdminVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const [settings, moments] = await Promise.all([
      this.readSettings(orgId),
      this.prisma.giftMoment.findMany({
        where: { orgId, deletedAt: null },
        orderBy: { startsOn: 'desc' },
        take: 50,
      }),
    ]);
    return { settings, moments: moments.map(toMomentVM) };
  }

  async updateSettings(
    authUserId: string,
    orgId: string,
    input: UpdateGiftSettingsPayload,
  ) {
    const accountId = await requireBillingStaff(authUserId, orgId, 'billing.settings');
    const next = validateGiftSettings(input);
    const before = await this.readSettings(orgId);
    await this.prisma.$transaction(async (tx) => {
      const data = {
        enabled: next.enabled,
        presetAmountsMinor: next.presetAmountsMinor.map(BigInt),
        minAmountMinor: BigInt(next.minAmountMinor),
        maxAmountMinor: BigInt(next.maxAmountMinor),
        feeBasisPoints: next.feeBasisPoints,
        feeFixedMinor: BigInt(next.feeFixedMinor),
        updatedByAccountId: accountId,
        updatedAt: new Date(),
      };
      await tx.orgGiftSetting.upsert({
        where: { orgId },
        create: { orgId, ...data },
        update: data,
      });
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId: accountId,
        action: 'gift_settings_changed',
        targetId: orgId,
        reason: 'Staff changed gift settings',
        requestSource: REQUEST_SOURCE,
        beforeValues: { ...before },
        afterValues: { ...next },
      });
    });
    return this.admin(authUserId, orgId);
  }

  async saveMoment(authUserId: string, orgId: string, input: SaveGiftMomentPayload) {
    const accountId = await requireBillingStaff(authUserId, orgId, 'billing.settings');
    const moment = validateMoment(input);
    await this.prisma.giftMoment.create({
      data: { orgId, ...moment, createdByAccountId: accountId },
    });
    return this.admin(authUserId, orgId);
  }

  async removeMoment(authUserId: string, orgId: string, momentId: string) {
    await requireBillingStaff(authUserId, orgId, 'billing.settings');
    const removed = await this.prisma.giftMoment.updateMany({
      where: { orgId, id: momentId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (!removed.count) throw new NotFoundException('Moment not found');
    return this.admin(authUserId, orgId);
  }

  /** What the academy owes each tutor in gifts, and the latest paid gifts. */
  async toPassOn(authUserId: string, orgId: string): Promise<GiftsToPassOnVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const settings = await this.readSettings(orgId);
    const [owed, rows] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{
          tutorProfileId: string;
          tutorName: string | null;
          owedMinor: bigint;
          giftCount: bigint;
        }>
      >`
        select gift.tutor_profile_id as "tutorProfileId", tutor.display_name as "tutorName",
               sum(gift.gift_minor) as "owedMinor", count(*) as "giftCount"
          from public.tutor_gifts gift
          join public.profiles tutor on tutor.id = gift.tutor_profile_id
         where gift.org_id = ${orgId}::uuid and gift.status = 'paid' and gift.passed_on_at is null
           and gift.currency = ${settings.currency}
         group by gift.tutor_profile_id, tutor.display_name
         order by tutor.display_name
      `,
      this.readGifts(this.prisma, orgId, { paidOnly: true, limit: 200 }),
    ]);
    return {
      currency: settings.currency,
      tutors: owed.map((row) => ({
        tutorProfileId: row.tutorProfileId,
        tutorName: row.tutorName ?? 'Tutor',
        owedMinor: Number(row.owedMinor),
        giftCount: Number(row.giftCount),
      })),
      gifts: rows.map((row) => toVM(row, { showFee: true })),
    };
  }

  async markPassedOn(authUserId: string, orgId: string, input: MarkGiftsPassedOnPayload) {
    const accountId = await requireBillingStaff(authUserId, orgId, 'billing.close');
    const giftIds = [...new Set(input.giftIds)];
    if (!giftIds.length || giftIds.length > 200)
      throw new BadRequestException('Choose between one and 200 gifts');
    const note = input.note?.trim() || null;
    if (note && note.length > 500)
      throw new BadRequestException('Keep the note under 500 characters');
    await this.prisma.$transaction(async (tx) => {
      const gifts = await tx.$queryRaw<
        Array<{ id: string; tutorProfileId: string; giftMinor: bigint; currency: string }>
      >`
        select id, tutor_profile_id as "tutorProfileId", gift_minor as "giftMinor", currency
          from public.tutor_gifts
         where org_id = ${orgId}::uuid and id = any(${giftIds}::uuid[])
           and status = 'paid' and passed_on_at is null
         for update
      `;
      if (gifts.length !== giftIds.length)
        throw new ConflictException(
          'Some of these gifts were already passed on. Refresh and try again.',
        );
      if (input.payoutId) {
        const payout = await tx.tutorPayout.findFirst({
          where: { orgId, id: input.payoutId },
          select: { tutorProfileId: true },
        });
        if (!payout) throw new NotFoundException('Payout not found');
        if (gifts.some((gift) => gift.tutorProfileId !== payout.tutorProfileId))
          throw new BadRequestException('A payout covers one tutor’s gifts');
      }
      await tx.$executeRaw`
        update public.tutor_gifts
           set passed_on_at = now(), passed_on_by_account_id = ${accountId}::uuid,
               passed_on_payout_id = ${input.payoutId ?? null}::uuid, passed_on_note = ${note}
         where org_id = ${orgId}::uuid and id = any(${giftIds}::uuid[])
      `;
      const byTutor = new Map<string, typeof gifts>();
      for (const gift of gifts)
        byTutor.set(gift.tutorProfileId, [
          ...(byTutor.get(gift.tutorProfileId) ?? []),
          gift,
        ]);
      for (const [tutorProfileId, tutorGifts] of byTutor) {
        await notifyGiftsPassedOn(tx, orgId, {
          tutorProfileId,
          giftIds: tutorGifts.map((gift) => gift.id),
          amountMinor: tutorGifts.reduce(
            (total, gift) => total + Number(gift.giftMinor),
            0,
          ),
          currency: tutorGifts[0]!.currency,
        });
      }
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId: accountId,
        action: 'gifts_passed_on',
        targetId: giftIds[0]!,
        reason: note ?? 'Staff passed gifts on to tutors',
        requestSource: REQUEST_SOURCE,
        afterValues: { giftIds, payoutId: input.payoutId ?? null },
      });
    });
    return this.toPassOn(authUserId, orgId);
  }

  // ---------------------------------------------------------------------------
  // Reads
  // ---------------------------------------------------------------------------

  private async readSettings(orgId: string): Promise<GiftSettingsVM> {
    const [row, billing] = await Promise.all([
      this.prisma.orgGiftSetting.findUnique({ where: { orgId } }),
      this.prisma.orgBillingSetting.findFirst({
        where: { orgId, effectiveFrom: { lte: new Date() } },
        orderBy: { effectiveFrom: 'desc' },
        select: { currency: true },
      }),
    ]);
    const currency = billing?.currency ?? 'USD';
    if (!row)
      return {
        ...DEFAULT_GIFT_SETTINGS,
        presetAmountsMinor: [...DEFAULT_GIFT_SETTINGS.presetAmountsMinor],
        currency,
      };
    return {
      enabled: row.enabled,
      currency,
      presetAmountsMinor: row.presetAmountsMinor.map(Number),
      minAmountMinor: Number(row.minAmountMinor),
      maxAmountMinor: Number(row.maxAmountMinor),
      feeBasisPoints: row.feeBasisPoints,
      feeFixedMinor: Number(row.feeFixedMinor),
    };
  }

  /** Today's moment, by the academy's billing calendar. */
  private async currentMoment(orgId: string): Promise<GiftMomentVM | null> {
    const [row] = await this.prisma.$queryRaw<
      Array<{
        id: string;
        title: string;
        prompt: string | null;
        startsOn: Date;
        endsOn: Date;
      }>
    >`
      with today as (
        select (now() at time zone coalesce((
          select billing_timezone from public.org_billing_settings
           where org_id = ${orgId}::uuid and effective_from <= now()
           order by effective_from desc limit 1), 'UTC'))::date as day
      )
      select moment.id, moment.title, moment.prompt, moment.starts_on as "startsOn",
             moment.ends_on as "endsOn"
        from public.gift_moments moment, today
       where moment.org_id = ${orgId}::uuid and moment.deleted_at is null
         and today.day between moment.starts_on and moment.ends_on
       order by moment.starts_on desc limit 1
    `;
    return row ? toMomentVM(row) : null;
  }

  /** Tutors who share an active classroom with one of the guardian's children. */
  private async giftableTutors(
    orgId: string,
    guardian: Guardian,
  ): Promise<GiftableTutorVM[]> {
    if (!guardian.familyIds.length) return [];
    const rows = await this.prisma.$queryRaw<
      Array<{
        tutorProfileId: string;
        tutorName: string | null;
        avatarUrl: string | null;
        learnerProfileId: string;
        learnerName: string | null;
        classroomTitle: string;
      }>
    >`
      select distinct tutor.id as "tutorProfileId", tutor.display_name as "tutorName",
             tutor.avatar_url as "avatarUrl", learner.id as "learnerProfileId",
             learner.display_name as "learnerName", space.title as "classroomTitle"
        from public.family_links link
        join public.profiles learner on learner.org_id = link.org_id
         and learner.account_id = link.child_account_id and learner.kind = 'child'
         and learner.deleted_at is null
        join public.learning_space_participants learner_seat on learner_seat.org_id = learner.org_id
         and learner_seat.profile_id = learner.id and learner_seat.deleted_at is null
        join public.learning_spaces space on space.org_id = learner_seat.org_id
         and space.id = learner_seat.learning_space_id and space.status = 'active'
         and space.deleted_at is null
        join public.learning_space_participants tutor_seat on tutor_seat.org_id = space.org_id
         and tutor_seat.learning_space_id = space.id and tutor_seat.deleted_at is null
        join public.profiles tutor on tutor.org_id = tutor_seat.org_id
         and tutor.id = tutor_seat.profile_id and tutor.kind = 'educator' and tutor.deleted_at is null
        join public.educator_profiles educator on educator.org_id = tutor.org_id
         and educator.profile_id = tutor.id and educator.deleted_at is null
       where link.org_id = ${orgId}::uuid and link.guardian_account_id = ${guardian.accountId}::uuid
         and link.family_id = any(${guardian.familyIds}::uuid[])
         and link.deleted_at is null and link.child_account_id <> link.guardian_account_id
       order by "tutorName", "learnerName"
    `;
    const tutors = new Map<string, GiftableTutorVM>();
    for (const row of rows) {
      const tutor =
        tutors.get(row.tutorProfileId) ??
        ({
          tutorProfileId: row.tutorProfileId,
          displayName: row.tutorName ?? 'Your tutor',
          avatarUrl: row.avatarUrl,
          learners: [],
          classroomTitles: [],
        } satisfies GiftableTutorVM);
      if (!tutor.learners.some((learner) => learner.profileId === row.learnerProfileId))
        tutor.learners.push({
          profileId: row.learnerProfileId,
          displayName: row.learnerName ?? 'Your child',
        });
      if (!tutor.classroomTitles.includes(row.classroomTitle))
        tutor.classroomTitles.push(row.classroomTitle);
      tutors.set(row.tutorProfileId, tutor);
    }
    return [...tutors.values()];
  }

  /** The family a gift belongs to: the named child's, else one whose child the tutor teaches. */
  private async familyFor(
    orgId: string,
    guardian: Guardian,
    tutorProfileId: string,
    learnerProfileId: string | undefined,
  ) {
    const [row] = await this.prisma.$queryRaw<Array<{ familyId: string }>>`
      select link.family_id as "familyId"
        from public.family_links link
        join public.profiles learner on learner.org_id = link.org_id
         and learner.account_id = link.child_account_id and learner.kind = 'child'
         and learner.deleted_at is null
       where link.org_id = ${orgId}::uuid and link.guardian_account_id = ${guardian.accountId}::uuid
         and link.family_id = any(${guardian.familyIds}::uuid[]) and link.deleted_at is null
         and (${learnerProfileId ?? null}::uuid is null or learner.id = ${learnerProfileId ?? null}::uuid)
         and exists (
           select 1 from public.learning_space_participants learner_seat
             join public.learning_space_participants tutor_seat
               on tutor_seat.org_id = learner_seat.org_id
              and tutor_seat.learning_space_id = learner_seat.learning_space_id
              and tutor_seat.profile_id = ${tutorProfileId}::uuid and tutor_seat.deleted_at is null
             join public.learning_spaces space on space.id = learner_seat.learning_space_id
              and space.status = 'active' and space.deleted_at is null
            where learner_seat.org_id = learner.org_id and learner_seat.profile_id = learner.id
              and learner_seat.deleted_at is null)
       order by link.created_at limit 1
    `;
    if (!row) throw new ForbiddenException('That child isn’t in a class with this tutor');
    return row.familyId;
  }

  private readGifts(
    db: Db,
    orgId: string,
    filter: {
      giftId?: string;
      familyIds?: string[];
      learnerProfileId?: string | null;
      tutorProfileId?: string;
      paidOnly?: boolean;
      limit?: number;
    },
  ): Promise<GiftRow[]> {
    const familyIds = filter.familyIds ?? [];
    const byFamily = filter.familyIds !== undefined;
    return db.$queryRaw<GiftRow[]>`
      select gift.id, gift.status, gift.currency, gift.gift_minor as "giftMinor",
             gift.fee_minor as "feeMinor", gift.card_design as "cardDesign", gift.message,
             coalesce(learner.display_name, giver.display_name) as "fromName",
             giver.display_name as "giverName", gift.tutor_profile_id as "tutorProfileId",
             tutor.display_name as "tutorName", moment.title as "momentTitle",
             gift.created_at as "createdAt", gift.paid_at as "paidAt",
             gift.thank_you_note as "thankYouNote", gift.thanked_at as "thankedAt",
             gift.passed_on_at as "passedOnAt"
        from public.tutor_gifts gift
        join public.profiles giver on giver.id = gift.giver_profile_id
        join public.profiles tutor on tutor.id = gift.tutor_profile_id
        left join public.profiles learner on learner.id = gift.learner_profile_id
        left join public.gift_moments moment on moment.id = gift.moment_id
       where gift.org_id = ${orgId}::uuid
         and (${filter.giftId ?? null}::uuid is null or gift.id = ${filter.giftId ?? null}::uuid)
         and (${filter.tutorProfileId ?? null}::uuid is null
              or gift.tutor_profile_id = ${filter.tutorProfileId ?? null}::uuid)
         and (not ${byFamily} or gift.family_id = any(${familyIds}::uuid[])
              or gift.learner_profile_id = ${filter.learnerProfileId ?? null}::uuid)
         and (gift.status = 'paid' or (not ${Boolean(filter.paidOnly || filter.tutorProfileId)}
              and gift.status = 'open' and gift.created_at > now() - make_interval(mins => ${OPEN_GIFT_MINUTES})))
       order by gift.created_at desc
       limit ${filter.limit ?? 100}
    `;
  }

  // ---------------------------------------------------------------------------
  // Who is asking
  // ---------------------------------------------------------------------------

  private async requireGuardian(authUserId: string, orgId: string): Promise<Guardian> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        accountId: string;
        profileId: string;
        email: string | null;
        familyId: string;
      }>
    >`
      select guardian.id as "accountId", profile.id as "profileId", guardian.email,
             link.family_id as "familyId"
        from public.accounts guardian
        join public.profiles profile on profile.org_id = guardian.org_id
         and profile.account_id = guardian.id and profile.kind = 'guardian' and profile.deleted_at is null
        join public.family_links link on link.org_id = guardian.org_id
         and link.guardian_account_id = guardian.id and link.deleted_at is null
         and (link.permissions_scope is null or 'billing' = any(link.permissions_scope))
         and link.child_account_id <> guardian.id
        join public.families family on family.org_id = link.org_id and family.id = link.family_id
         and family.deleted_at is null
       where guardian.org_id = ${orgId}::uuid and guardian.auth_user_id = ${authUserId}::uuid
         and guardian.status = 'active' and guardian.deleted_at is null
    `;
    const [first] = rows;
    if (!first)
      throw new ForbiddenException(
        'Only a parent who pays for the family can send a gift',
      );
    return {
      accountId: first.accountId,
      profileId: first.profileId,
      email: first.email,
      familyIds: [...new Set(rows.map((row) => row.familyId))],
    };
  }

  private async readMember(authUserId: string, orgId: string) {
    const [me] = await this.prisma.$queryRaw<Array<{ profileId: string; kind: string }>>`
      select profile.id as "profileId", profile.kind::text as kind
        from public.accounts account
        join public.profiles profile on profile.org_id = account.org_id
         and profile.account_id = account.id and profile.deleted_at is null
       where account.org_id = ${orgId}::uuid and account.auth_user_id = ${authUserId}::uuid
         and account.status = 'active' and account.deleted_at is null
       order by (profile.id = account.active_profile_id) desc nulls last
       limit 1
    `;
    if (!me) throw new ForbiddenException('Not a member of this academy');
    return me;
  }

  private async requireTutor(authUserId: string, orgId: string) {
    const [tutor] = await this.prisma.$queryRaw<
      Array<{ profileId: string; accountId: string }>
    >`
      select profile.id as "profileId", account.id as "accountId"
        from public.accounts account
        join public.profiles profile on profile.org_id = account.org_id and profile.account_id = account.id
        join public.educator_profiles educator on educator.org_id = profile.org_id
         and educator.profile_id = profile.id and educator.deleted_at is null
       where account.org_id = ${orgId}::uuid and account.auth_user_id = ${authUserId}::uuid
         and account.status = 'active' and account.deleted_at is null
         and profile.kind = 'educator' and profile.deleted_at is null
       limit 1
    `;
    if (!tutor) throw new ForbiddenException('Only tutors receive gifts');
    return tutor;
  }
}

function isAbandoned(createdAt: Date) {
  return Date.now() - createdAt.getTime() > OPEN_GIFT_MINUTES * 60_000;
}

function withQuery(url: string, params: Record<string, string>) {
  const next = new URL(url);
  for (const [key, value] of Object.entries(params)) next.searchParams.set(key, value);
  return next.toString();
}

function toMomentVM(row: {
  id: string;
  title: string;
  prompt: string | null;
  startsOn: Date;
  endsOn: Date;
}): GiftMomentVM {
  return {
    id: row.id,
    title: row.title,
    prompt: row.prompt,
    startsOn: toDate(row.startsOn),
    endsOn: toDate(row.endsOn),
  };
}

export function toVM(row: GiftRow, options: { showFee: boolean }): TutorGiftVM {
  return {
    id: row.id,
    status: row.status,
    currency: row.currency,
    giftMinor: Number(row.giftMinor),
    feeMinor: options.showFee ? Number(row.feeMinor) : null,
    cardDesign: row.cardDesign,
    message: row.message,
    fromName: row.fromName ?? 'A family',
    giverName: row.giverName,
    tutorProfileId: row.tutorProfileId,
    tutorName: row.tutorName ?? 'Your tutor',
    momentTitle: row.momentTitle,
    createdAt: row.createdAt.toISOString(),
    paidAt: row.paidAt?.toISOString() ?? null,
    thankYouNote: row.thankYouNote,
    thankedAt: row.thankedAt?.toISOString() ?? null,
    passedOnAt: row.passedOnAt?.toISOString() ?? null,
  };
}
