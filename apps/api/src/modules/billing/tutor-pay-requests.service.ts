import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type PrismaClient } from '@prisma/client';
import { isCurrencyCode } from '@iconicedu/utils';
import type {
  ApproveTutorPayRequestPayload,
  DeclineTutorPayRequestPayload,
  SubmitTutorPayRequestPayload,
  TutorPayRequestSubjectVM,
  TutorPayRequestVM,
} from '@iconicedu/shared-types';
import { subjectKeySql } from '@iconicedu/api/lib/subjects/subject-key-sql';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { requireBillingStaff } from './require-billing-staff';
import { assertTutorRateWithinBounds } from './tutor-rate-bounds';
import { monthOf, payCurrencyFor } from './tutor-pay-fx';
import { assertPayCurrencyChangeAllowed } from './tutor-pay-currency-guard';
import {
  notifyPayRequestDecided,
  notifyPayRequestSubmitted,
} from './tutor-pay-request-notices';

const REQUEST_SOURCE = 'billing-api';
/** Hourly rates above this (in minor units) are a typing mistake, not a rate. */
const MAX_HOURLY_MINOR = 2_000_000_000;

type Row = Prisma.TutorPayRequestGetPayload<object>;
type Db = Pick<PrismaClient, 'tutorPayRequest' | 'orgBillingSetting' | '$queryRaw'>;

/** A subject's rate for its base lesson length from an hourly rate, rounded half up. */
export function rateForBaseMinutes(hourlyRateMinor: number, baseMinutes: number) {
  if (!Number.isSafeInteger(hourlyRateMinor) || hourlyRateMinor <= 0)
    throw new RangeError('Invalid hourly rate');
  if (!Number.isInteger(baseMinutes) || baseMinutes <= 0)
    throw new RangeError('Invalid lesson length');
  return Math.round((hourlyRateMinor * baseMinutes) / 60);
}

function requireCurrency(value: string) {
  const currency = value.trim().toUpperCase();
  if (!isCurrencyCode(currency)) throw new BadRequestException('Unknown currency');
  return currency;
}

function requireHourly(value: number) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > MAX_HOURLY_MINOR)
    throw new BadRequestException('Enter an hourly rate above zero');
  return value;
}

async function billingCurrencyOf(
  db: Pick<PrismaClient, 'orgBillingSetting'>,
  orgId: string,
) {
  const setting = await db.orgBillingSetting.findFirst({
    where: { orgId, effectiveFrom: { lte: new Date() } },
    orderBy: { effectiveFrom: 'desc' },
    select: { currency: true },
  });
  return setting?.currency ?? 'USD';
}

/** Staff's per-subject hourly rates, checked against the subjects the tutor teaches. */
function subjectHourlyRates(
  overrides: ApproveTutorPayRequestPayload['subjectHourlyRates'],
  subjects: ReadonlyArray<{ subjectId: string; subject: string }>,
) {
  const rates = new Map<string, number>();
  for (const { subjectId, hourlyRateMinor } of overrides ?? []) {
    if (!subjects.some((subject) => subject.subjectId === subjectId))
      throw new BadRequestException('That is not a subject this tutor teaches');
    if (rates.has(subjectId))
      throw new BadRequestException('Give a subject’s hourly rate once per subject');
    rates.set(subjectId, requireHourly(hourlyRateMinor));
  }
  return rates;
}

/**
 * The active catalog subjects a tutor teaches, with the lesson length each
 * hourly rate is scaled to (the subject's offering, else the academy's).
 */
async function readTeachingSubjects(
  db: Pick<PrismaClient, '$queryRaw'>,
  orgId: string,
  tutorProfileId: string,
  onDate: Date,
) {
  return db.$queryRaw<
    Array<{ subjectId: string; subject: string; baseMinutes: number | null }>
  >`
    select subject.id as "subjectId", subject.subject,
           coalesce(
             (select offering.base_minutes from public.tutoring_class_offerings offering
               where offering.org_id = subject.org_id and offering.subject_id = subject.id
                 and offering.effective_from <= ${onDate}::date
               order by offering.effective_from desc limit 1),
             (select offering.base_minutes from public.tutoring_class_offerings offering
               where offering.org_id = subject.org_id and offering.subject_id is null
                 and offering.effective_from <= ${onDate}::date
               order by offering.effective_from desc limit 1)
           ) as "baseMinutes"
      from public.org_subject_catalog subject
     where subject.org_id = ${orgId}::uuid and subject.is_active
       and subject.deleted_at is null
       and exists (
         select 1 from public.educator_profile_subjects qualification
          where qualification.org_id = subject.org_id
            and qualification.profile_id = ${tutorProfileId}::uuid
            and qualification.deleted_at is null
            and ${subjectKeySql('qualification.subject')} = subject.subject_key)
     order by subject.subject
  `;
}

function toVM(
  row: Row,
  billingCurrency: string,
  tutorDisplayName: string | null,
): TutorPayRequestVM {
  return {
    id: row.id,
    tutorProfileId: row.tutorProfileId,
    tutorDisplayName,
    currency: row.currency,
    hourlyRateMinor: Number(row.hourlyRateMinor),
    note: row.note,
    status: row.status as TutorPayRequestVM['status'],
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    decisionReason: row.decisionReason,
    approvedCurrency: row.approvedCurrency,
    approvedHourlyRateMinor:
      row.approvedHourlyRateMinor === null ? null : Number(row.approvedHourlyRateMinor),
    approvedEffectiveMonth: row.approvedEffectiveMonth?.toISOString().slice(0, 7) ?? null,
    billingCurrency,
  };
}

/** A tutor's newest pay request that wasn't replaced, for the staff Rates tab. */
export async function readLatestPayRequest(
  db: Db,
  orgId: string,
  tutorProfileId: string,
): Promise<TutorPayRequestVM | null> {
  const row = await db.tutorPayRequest.findFirst({
    where: { orgId, tutorProfileId, status: { not: 'replaced' } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  if (!row) return null;
  return toVM(row, await billingCurrencyOf(db, orgId), null);
}

/**
 * ADR-026 step 2c: the pay currency and hourly rate a tutor asks for at
 * sign-up. Staff approve it, which sets the tutor's pay currency and an
 * approved rate in each subject they teach, or decline it with a reason.
 */
@Injectable()
export class TutorPayRequestsService {
  constructor(private readonly prisma: PrismaService) {}

  async own(authUserId: string, orgId: string): Promise<TutorPayRequestVM | null> {
    const tutor = await this.requireTutor(authUserId, orgId);
    return readLatestPayRequest(this.prisma, orgId, tutor.profileId);
  }

  /** Asking again replaces a request still waiting. */
  async submit(
    authUserId: string,
    orgId: string,
    input: SubmitTutorPayRequestPayload,
  ): Promise<TutorPayRequestVM> {
    const tutor = await this.requireTutor(authUserId, orgId);
    const currency = requireCurrency(input.currency);
    const hourlyRateMinor = requireHourly(input.hourlyRateMinor);
    const note = input.note?.trim() || null;
    const billingCurrency = await billingCurrencyOf(this.prisma, orgId);
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.tutorPayRequest.updateMany({
        where: { orgId, tutorProfileId: tutor.profileId, status: 'pending' },
        data: { status: 'replaced' },
      });
      const created = await tx.tutorPayRequest.create({
        data: {
          orgId,
          tutorProfileId: tutor.profileId,
          currency,
          hourlyRateMinor: BigInt(hourlyRateMinor),
          note,
          createdByAccountId: tutor.accountId,
        },
      });
      await tx.billingAuditEvent.create({
        data: {
          orgId,
          actorId: tutor.accountId,
          actorKind: 'tutor',
          action: 'tutor_pay_request_submitted',
          targetId: created.id,
          reason: note ?? 'Pay asked for at sign-up',
          requestSource: REQUEST_SOURCE,
          beforeValues: {},
          afterValues: { currency, hourlyRateMinor },
        },
      });
      await notifyPayRequestSubmitted(tx, orgId, created, tutor.accountId);
      return created;
    });
    return toVM(row, billingCurrency, null);
  }

  async listPending(
    authUserId: string,
    orgId: string,
    now = new Date(),
  ): Promise<TutorPayRequestVM[]> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const rows = await this.prisma.tutorPayRequest.findMany({
      where: { orgId, status: 'pending' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    if (!rows.length) return [];
    const names = await this.prisma.$queryRaw<Array<{ id: string; name: string | null }>>`
      select id::text as id, display_name as name from public.profiles
       where org_id = ${orgId}::uuid
         and id = any(${rows.map((row) => row.tutorProfileId)}::uuid[])
    `;
    const billingCurrency = await billingCurrencyOf(this.prisma, orgId);
    // The subjects each tutor teaches, so staff can set a rate per subject.
    const today = new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
    const subjects = new Map<string, TutorPayRequestSubjectVM[]>();
    for (const tutorProfileId of new Set(rows.map((row) => row.tutorProfileId))) {
      const taught = await readTeachingSubjects(
        this.prisma,
        orgId,
        tutorProfileId,
        today,
      );
      subjects.set(
        tutorProfileId,
        taught.map((subject) => ({
          subjectId: subject.subjectId,
          subject: subject.subject,
          baseMinutes: subject.baseMinutes ?? 60,
        })),
      );
    }
    return rows.map((row) => ({
      ...toVM(
        row,
        billingCurrency,
        names.find((name) => name.id === row.tutorProfileId)?.name ?? null,
      ),
      subjects: subjects.get(row.tutorProfileId) ?? [],
    }));
  }

  /**
   * Approves a request, at the amount and currency staff settle on: the tutor
   * is paid in that currency from `effectiveMonth`, and each subject they teach
   * gets an approved rate for its base lesson length. All or nothing.
   */
  async approve(
    authUserId: string,
    orgId: string,
    requestId: string,
    input: ApproveTutorPayRequestPayload,
    now = new Date(),
  ) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.close');
    const currency = requireCurrency(input.currency);
    const hourlyRateMinor = requireHourly(input.hourlyRateMinor);
    const reason = input.reason.trim();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.effectiveMonth))
      throw new BadRequestException('Month must be YYYY-MM');
    const today = now.toISOString().slice(0, 10);
    const effectiveMonth = monthOf(`${input.effectiveMonth}-01`);
    if (effectiveMonth < monthOf(today))
      throw new BadRequestException('Pay starts this month or later');
    // Rates can't be back-dated: this month's start from today.
    const monthStart = effectiveMonth.toISOString().slice(0, 10);
    const ratesFrom = new Date(
      `${monthStart > today ? monthStart : today}T00:00:00.000Z`,
    );

    try {
      return await this.prisma.$transaction(async (tx) => {
        const request = await this.requirePending(tx, orgId, requestId);
        const tutorProfileId = request.tutorProfileId;
        const billingCurrency = await billingCurrencyOf(tx, orgId);
        const subjects = await readTeachingSubjects(tx, orgId, tutorProfileId, ratesFrom);
        if (!subjects.length)
          throw new BadRequestException(
            'The tutor has no subjects yet: add their subjects before approving their pay',
          );

        const payCurrencyBefore = await payCurrencyFor(
          tx,
          orgId,
          tutorProfileId,
          effectiveMonth,
          billingCurrency,
        );
        const existingForMonth = await tx.tutorPayCurrency.findFirst({
          where: { orgId, tutorProfileId, effectiveMonth },
          select: { currency: true },
        });
        if (existingForMonth && existingForMonth.currency !== currency)
          throw new ConflictException(
            `The tutor is already set to be paid in ${existingForMonth.currency} from that month`,
          );
        if (payCurrencyBefore !== currency) {
          await assertPayCurrencyChangeAllowed(tx, {
            orgId,
            tutorProfileId,
            effectiveMonth,
            now,
          });
        }
        if (payCurrencyBefore !== currency && !existingForMonth)
          await tx.tutorPayCurrency.create({
            data: {
              orgId,
              tutorProfileId,
              currency,
              effectiveMonth,
              reason: `Pay request approved: ${reason}`,
              createdByAccountId: actorId,
            },
          });

        const hourlyFor = subjectHourlyRates(input.subjectHourlyRates, subjects);
        const rates: Array<{
          subjectId: string;
          subject: string;
          hourlyRateMinor: number;
          amount: number;
        }> = [];
        for (const subject of subjects) {
          const hourly = hourlyFor.get(subject.subjectId) ?? hourlyRateMinor;
          const amount = rateForBaseMinutes(hourly, subject.baseMinutes ?? 60);
          await assertTutorRateWithinBounds(tx.tutoringRateBound, {
            orgId,
            subjectId: subject.subjectId,
            currency,
            effectiveFrom: ratesFrom,
            amount,
          });
          await tx.tutoringPricingSetting.create({
            data: {
              orgId,
              kind: 'tutor_rate',
              subjectId: subject.subjectId,
              tutorProfileId,
              effectiveFrom: ratesFrom,
              currency,
              amount,
              createdAt: now,
              approvedAt: now,
            },
          });
          rates.push({
            subjectId: subject.subjectId,
            subject: subject.subject,
            hourlyRateMinor: hourly,
            amount,
          });
        }

        const decided = await tx.tutorPayRequest.update({
          where: { id: request.id },
          data: {
            status: 'approved',
            decidedByAccountId: actorId,
            decidedAt: now,
            decisionReason: reason,
            approvedCurrency: currency,
            approvedHourlyRateMinor: BigInt(hourlyRateMinor),
            approvedEffectiveMonth: effectiveMonth,
          },
        });
        await tx.billingAuditEvent.create({
          data: {
            orgId,
            actorId,
            actorKind: 'staff',
            action: 'tutor_pay_request_approved',
            targetId: request.id,
            reason,
            requestSource: REQUEST_SOURCE,
            beforeValues: {
              currency: request.currency,
              hourlyRateMinor: Number(request.hourlyRateMinor),
              payCurrency: payCurrencyBefore,
            },
            afterValues: {
              currency,
              hourlyRateMinor,
              effectiveMonth: input.effectiveMonth,
              ratesFrom: ratesFrom.toISOString().slice(0, 10),
              rates,
            },
          },
        });
        await notifyPayRequestDecided(tx, orgId, decided, 'approved');
        return {
          request: toVM(decided, billingCurrency, null),
          rates,
          // ADR-027: families pay the converted pay plus the margin, unless a family price applies.
          paidInOtherCurrency: currency !== billingCurrency,
        };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException(
          'A rate for one of the tutor’s subjects already starts on that date',
        );
      throw error;
    }
  }

  async decline(
    authUserId: string,
    orgId: string,
    requestId: string,
    input: DeclineTutorPayRequestPayload,
    now = new Date(),
  ) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.close');
    const reason = input.reason.trim();
    return this.prisma.$transaction(async (tx) => {
      const request = await this.requirePending(tx, orgId, requestId);
      const decided = await tx.tutorPayRequest.update({
        where: { id: request.id },
        data: {
          status: 'declined',
          decidedByAccountId: actorId,
          decidedAt: now,
          decisionReason: reason,
        },
      });
      await tx.billingAuditEvent.create({
        data: {
          orgId,
          actorId,
          actorKind: 'staff',
          action: 'tutor_pay_request_declined',
          targetId: request.id,
          reason,
          requestSource: REQUEST_SOURCE,
          beforeValues: { status: 'pending' },
          afterValues: { status: 'declined' },
        },
      });
      await notifyPayRequestDecided(tx, orgId, decided, 'declined');
      return toVM(decided, await billingCurrencyOf(tx, orgId), null);
    });
  }

  private async requirePending(
    tx: Prisma.TransactionClient,
    orgId: string,
    requestId: string,
  ) {
    // Locks the request so two staff can't decide it at once.
    const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
      select id from public.tutor_pay_requests
       where org_id = ${orgId}::uuid and id = ${requestId}::uuid
       for update
    `;
    if (!locked) throw new NotFoundException('Pay request not found');
    const request = await tx.tutorPayRequest.findUniqueOrThrow({
      where: { id: locked.id },
    });
    if (request.status !== 'pending')
      throw new ConflictException(`This pay request is already ${request.status}`);
    return request;
  }

  private async requireTutor(authUserId: string, orgId: string) {
    const tutors = await this.prisma.$queryRaw<
      Array<{ profileId: string; accountId: string }>
    >`
      select profile.id as "profileId", account.id as "accountId"
        from public.accounts account
        join public.profiles profile on profile.org_id = account.org_id and profile.account_id = account.id
        join public.educator_profiles tutor on tutor.org_id = profile.org_id and tutor.profile_id = profile.id
       where account.org_id = ${orgId}::uuid and account.auth_user_id = ${authUserId}::uuid
         and account.status = 'active' and account.deleted_at is null
         and profile.kind = 'educator' and profile.deleted_at is null and tutor.deleted_at is null
       limit 2
    `;
    const [tutor] = tutors;
    if (!tutor || tutors.length !== 1)
      throw new ForbiddenException('Tutor account required');
    return tutor;
  }
}
