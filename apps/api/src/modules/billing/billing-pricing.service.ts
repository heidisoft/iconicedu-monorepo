import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  PendingTutorRateVM,
  TutorPricingWithBoundsVM,
  TutorSubjectRateVM,
} from '@iconicedu/shared-types';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { requireBillingStaff } from './require-billing-staff';
import { approveTutorRateWithAudit } from './tutor-rate-approval';
import { assertTutorRateWithinBounds } from './tutor-rate-bounds';
import { parsePricingDate } from './tutoring-pricing-reader';
import { subjectKeySql } from '@iconicedu/api/lib/subjects/subject-key-sql';

interface PricingAmountSubmission {
  currency: string;
  effectiveFrom: string;
  amount: number;
  reason: string;
}

interface TutorRateSubmission extends PricingAmountSubmission {
  subjectId: string;
  tutorProfileId: string;
}

export interface PricingDefaultSubmission extends PricingAmountSubmission {
  kind: 'subject_rate' | 'subject_margin' | 'organization_margin';
  subjectId?: string;
  marginUnit?: 'fixed' | 'percentage';
}

export interface ClassroomPriceOverride extends PricingAmountSubmission {
  kind: 'classroom_rate' | 'classroom_margin';
  marginUnit?: 'fixed' | 'percentage';
  tutorAgreement?: string;
}

function requirePricingDate(date: string) {
  try {
    return parsePricingDate(date);
  } catch {
    throw new BadRequestException('Invalid pricing effective date');
  }
}

function rethrowPricingConflict(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw new ConflictException(
      'A pricing setting already exists for this effective date',
    );
  }
  throw error;
}

@Injectable()
export class BillingPricingService {
  constructor(private readonly prisma: PrismaService) {}

  private requireBillingStaff(authUserId: string, orgId: string) {
    return requireBillingStaff(authUserId, orgId);
  }

  async listPending(authUserId: string, orgId: string): Promise<PendingTutorRateVM[]> {
    await this.requireBillingStaff(authUserId, orgId);
    const rows = await this.prisma.tutoringPricingSetting.findMany({
      where: { orgId, kind: 'tutor_rate', approvedAt: null },
      select: {
        id: true,
        subjectId: true,
        tutorProfileId: true,
        currency: true,
        effectiveFrom: true,
        amount: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    if (!rows.length) return [];
    // Names staff need to decide; both reads stay inside this tenant.
    const names = await this.prisma.$queryRaw<
      Array<{ kind: 'subject' | 'tutor'; id: string; name: string }>
    >`
      select 'subject' as kind, id::text as id, subject as name
        from public.org_subject_catalog
       where org_id = ${orgId}::uuid
         and id = any(${rows.flatMap((row) => (row.subjectId ? [row.subjectId] : []))}::uuid[])
      union all
      select 'tutor', id::text, display_name
        from public.profiles
       where org_id = ${orgId}::uuid
         and id = any(${rows.flatMap((row) => (row.tutorProfileId ? [row.tutorProfileId] : []))}::uuid[])
    `;
    const nameOf = (kind: 'subject' | 'tutor', id: string | null) =>
      (id && names.find((name) => name.kind === kind && name.id === id)?.name) ?? null;
    return rows.map((row) => ({
      id: row.id,
      subjectId: row.subjectId,
      subject: nameOf('subject', row.subjectId),
      tutorProfileId: row.tutorProfileId,
      tutorDisplayName: nameOf('tutor', row.tutorProfileId),
      currency: row.currency,
      effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10),
      amountMinor: row.amount,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async approve(authUserId: string, orgId: string, settingId: string, reason: string) {
    const staffActorId = await this.requireBillingStaff(authUserId, orgId);
    const status = await approveTutorRateWithAudit(this.prisma, {
      orgId,
      settingId,
      staffActorId,
      reason,
      requestSource: 'billing-api',
      approvedAt: new Date(),
    });
    return { status };
  }

  async submit(authUserId: string, orgId: string, input: TutorRateSubmission) {
    const actorId = await this.requireBillingStaff(authUserId, orgId);
    return this.submitRate(orgId, input, { id: actorId, kind: 'staff' });
  }

  async submitAsTutor(
    authUserId: string,
    orgId: string,
    input: Omit<TutorRateSubmission, 'tutorProfileId'>,
  ) {
    const tutor = await this.requireTutor(authUserId, orgId);
    return this.submitRate(
      orgId,
      { ...input, tutorProfileId: tutor.id },
      { id: tutor.account_id, kind: 'tutor' },
    );
  }

  async listOwnRates(
    authUserId: string,
    orgId: string,
    requestedCurrency: string | undefined,
    asOf: string,
  ): Promise<TutorPricingWithBoundsVM> {
    const tutor = await this.requireTutor(authUserId, orgId);
    const date = requirePricingDate(asOf);
    const currency =
      requestedCurrency ??
      (
        await this.prisma.orgBillingSetting.findFirst({
          where: { orgId, effectiveFrom: { lte: date } },
          orderBy: { effectiveFrom: 'desc' },
          select: { currency: true },
        })
      )?.currency;
    if (!currency) {
      throw new BadRequestException('Billing is not set up for this organization yet');
    }
    const bounds = await this.prisma.tutoringRateBound.findFirst({
      where: { orgId, currency, effectiveFrom: { lte: date } },
      orderBy: { effectiveFrom: 'desc' },
      select: {
        effectiveFrom: true,
        minimum: true,
        maximum: true,
        allowTutorSubmission: true,
        requireStaffApproval: true,
      },
    });
    const subjects = await this.prisma.$queryRaw<TutorSubjectRateVM[]>`
      select subject.id as "subjectId", subject.subject,
             defaults.rate as "defaultRate", current_rate.rate as "currentRate",
             upcoming.rate as "upcomingRate", pending.rate as "pendingRate"
      from public.org_subject_catalog subject
      left join lateral (
        select jsonb_build_object('amountMinor', amount, 'effectiveFrom', to_char(effective_from, 'YYYY-MM-DD')) as rate
        from public.tutoring_pricing_settings
        where org_id = subject.org_id and subject_id = subject.id and currency = ${currency}
          and kind = 'subject_rate' and effective_from <= ${date}::date
        order by effective_from desc limit 1
      ) defaults on true
      left join lateral (
        select jsonb_build_object('amountMinor', amount, 'effectiveFrom', to_char(effective_from, 'YYYY-MM-DD')) as rate
        from public.tutoring_pricing_settings
        where org_id = subject.org_id and subject_id = subject.id and currency = ${currency}
          and kind = 'tutor_rate' and tutor_profile_id = ${tutor.id}::uuid
          and approved_at <= now() and effective_from <= ${date}::date
        order by effective_from desc limit 1
      ) current_rate on true
      left join lateral (
        select jsonb_build_object('amountMinor', amount, 'effectiveFrom', to_char(effective_from, 'YYYY-MM-DD')) as rate
        from public.tutoring_pricing_settings
        where org_id = subject.org_id and subject_id = subject.id and currency = ${currency}
          and kind = 'tutor_rate' and tutor_profile_id = ${tutor.id}::uuid
          and approved_at <= now() and effective_from > ${date}::date
        order by effective_from asc limit 1
      ) upcoming on true
      left join lateral (
        select jsonb_build_object('amountMinor', amount, 'effectiveFrom', to_char(effective_from, 'YYYY-MM-DD')) as rate
        from public.tutoring_pricing_settings
        where org_id = subject.org_id and subject_id = subject.id and currency = ${currency}
          and kind = 'tutor_rate' and tutor_profile_id = ${tutor.id}::uuid and approved_at is null
        order by effective_from asc limit 1
      ) pending on true
      where subject.org_id = ${orgId}::uuid and subject.is_active and subject.deleted_at is null
        and exists (
          select 1 from public.educator_profile_subjects qualification
          where qualification.org_id = subject.org_id and qualification.profile_id = ${tutor.id}::uuid
            and qualification.deleted_at is null
            and ${subjectKeySql('qualification.subject')} = subject.subject_key
        )
      order by subject.sort_order, subject.subject, subject.id
    `;
    return {
      currency,
      asOf,
      subjects,
      bounds: bounds
        ? {
            effectiveFrom: bounds.effectiveFrom.toISOString().slice(0, 10),
            minimumMinor: bounds.minimum,
            maximumMinor: bounds.maximum,
            allowTutorSubmission: bounds.allowTutorSubmission,
            requireStaffApproval: bounds.requireStaffApproval,
          }
        : null,
    };
  }

  private async requireTutor(authUserId: string, orgId: string) {
    const tutors = await this.prisma.$queryRaw<Array<{ id: string; account_id: string }>>`
      select profile.id, account.id as account_id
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
      throw new ForbiddenException('Active tutor account required');
    return tutor;
  }

  private async submitRate(
    orgId: string,
    input: TutorRateSubmission,
    actor: { id: string; kind: 'staff' | 'tutor' },
  ) {
    const effectiveFrom = requirePricingDate(input.effectiveFrom);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const qualified = await tx.$queryRaw<Array<{ qualified: boolean }>>`
          select exists (
            select 1 from public.org_subject_catalog subject
            join public.educator_profile_subjects qualification
              on qualification.org_id = subject.org_id
             and ${subjectKeySql('qualification.subject')} = subject.subject_key
             and qualification.deleted_at is null
            join public.educator_profiles tutor
              on tutor.org_id = qualification.org_id
             and tutor.profile_id = qualification.profile_id
             and tutor.deleted_at is null
            where subject.org_id = ${orgId}::uuid
              and subject.id = ${input.subjectId}::uuid
              and subject.is_active and subject.deleted_at is null
              and tutor.profile_id = ${input.tutorProfileId}::uuid
          ) as qualified
        `;
        if (!qualified[0]?.qualified) {
          throw new BadRequestException('Tutor is not qualified for this subject');
        }
        const bounds = await assertTutorRateWithinBounds(tx.tutoringRateBound, {
          orgId,
          currency: input.currency,
          effectiveFrom,
          amount: input.amount,
        });
        if (actor.kind === 'tutor' && !bounds?.allowTutorSubmission) {
          throw new ForbiddenException('Tutor rate submission is disabled');
        }
        const createdAt = new Date();
        const approvedAt =
          actor.kind === 'tutor' && bounds?.requireStaffApproval === false
            ? createdAt
            : null;
        const rate = await tx.tutoringPricingSetting.create({
          data: {
            orgId,
            kind: 'tutor_rate',
            subjectId: input.subjectId,
            tutorProfileId: input.tutorProfileId,
            effectiveFrom,
            currency: input.currency,
            amount: input.amount,
            createdAt,
            approvedAt,
          },
          select: { id: true },
        });
        await tx.billingAuditEvent.create({
          data: {
            orgId,
            actorId: actor.id,
            actorKind: actor.kind,
            action: 'tutor_rate_submitted',
            targetId: rate.id,
            reason: input.reason.trim(),
            requestSource: 'billing-api',
            beforeValues: {},
            afterValues: {
              subjectId: input.subjectId,
              tutorProfileId: input.tutorProfileId,
              effectiveFrom: input.effectiveFrom,
              currency: input.currency,
              amount: input.amount,
              approvedAt: approvedAt?.toISOString() ?? null,
            },
          },
        });
        return { id: rate.id };
      });
    } catch (error) {
      rethrowPricingConflict(error);
    }
  }

  async publishDefault(
    authUserId: string,
    orgId: string,
    input: PricingDefaultSubmission,
  ) {
    const actorId = await this.requireBillingStaff(authUserId, orgId);
    const effectiveFrom = requirePricingDate(input.effectiveFrom);
    const { kind, subjectId, marginUnit, currency, amount } = input;
    if ((kind === 'organization_margin') === !!subjectId) {
      throw new BadRequestException(
        'Subject pricing requires a subject and organization margins apply to the whole tenant',
      );
    }
    if ((kind === 'subject_rate') === !!marginUnit) {
      throw new BadRequestException('Each margin requires a unit');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        if (subjectId) {
          const [subject] = await tx.$queryRaw<Array<{ id: string }>>`
            select id from public.org_subject_catalog
             where org_id = ${orgId}::uuid and id = ${subjectId}::uuid
               and is_active and deleted_at is null
          `;
          if (!subject) throw new BadRequestException('Active subject required');
        }
        const setting = await tx.tutoringPricingSetting.create({
          data: { orgId, kind, subjectId, marginUnit, currency, amount, effectiveFrom },
          select: { id: true },
        });
        await tx.billingAuditEvent.create({
          data: {
            orgId,
            actorId,
            actorKind: 'staff',
            action: 'pricing_default_published',
            targetId: setting.id,
            reason: input.reason.trim(),
            requestSource: 'billing-api',
            beforeValues: {},
            afterValues: {
              kind,
              subjectId: subjectId ?? null,
              marginUnit: marginUnit ?? null,
              currency,
              amount,
              effectiveFrom: input.effectiveFrom,
            },
          },
        });
        return setting;
      });
    } catch (error) {
      rethrowPricingConflict(error);
    }
  }

  async publishClassroomOverride(
    authUserId: string,
    orgId: string,
    classroomId: string,
    input: ClassroomPriceOverride,
  ) {
    const actorId = await this.requireBillingStaff(authUserId, orgId);
    const effectiveFrom = requirePricingDate(input.effectiveFrom);
    const { kind, marginUnit, currency, amount } = input;
    const tutorAgreement = input.tutorAgreement?.trim();
    if (
      kind === 'classroom_rate'
        ? !tutorAgreement || marginUnit
        : !marginUnit || tutorAgreement
    ) {
      throw new BadRequestException(
        'Rate overrides require a tutor agreement and margin overrides require a margin unit',
      );
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const [classroom] = await tx.$queryRaw<Array<{ id: string }>>`
          select id from public.learning_spaces
           where org_id = ${orgId}::uuid and id = ${classroomId}::uuid
             and kind = 'one_on_one' and status = 'active'
             and deleted_at is null and archived_at is null
        `;
        if (!classroom)
          throw new BadRequestException('Active one-to-one classroom required');
        const setting = await tx.tutoringPricingSetting.create({
          data: { orgId, kind, classroomId, marginUnit, currency, amount, effectiveFrom },
          select: { id: true },
        });
        await tx.billingAuditEvent.create({
          data: {
            orgId,
            actorId,
            actorKind: 'staff',
            action: 'classroom_pricing_override_published',
            targetId: setting.id,
            reason: input.reason.trim(),
            requestSource: 'billing-api',
            beforeValues: {},
            afterValues: {
              classroomId,
              kind,
              marginUnit: marginUnit ?? null,
              currency,
              amount,
              effectiveFrom: input.effectiveFrom,
              tutorAgreement: tutorAgreement ?? null,
            },
          },
        });
        return setting;
      });
    } catch (error) {
      rethrowPricingConflict(error);
    }
  }

  async publishRateBounds(
    authUserId: string,
    orgId: string,
    input: Pick<PricingAmountSubmission, 'currency' | 'effectiveFrom' | 'reason'> & {
      minimum: number;
      maximum: number;
      allowTutorSubmission?: boolean;
      requireStaffApproval?: boolean;
    },
  ) {
    const actorId = await this.requireBillingStaff(authUserId, orgId);
    const effectiveFrom = requirePricingDate(input.effectiveFrom);
    const { currency, minimum, maximum } = input;
    const allowTutorSubmission = input.allowTutorSubmission ?? false;
    const requireStaffApproval = input.requireStaffApproval ?? true;
    if (minimum > maximum)
      throw new BadRequestException('Minimum rate exceeds maximum rate');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const bounds = await tx.tutoringRateBound.create({
          data: {
            orgId,
            currency,
            effectiveFrom,
            minimum,
            maximum,
            allowTutorSubmission,
            requireStaffApproval,
          },
          select: { id: true },
        });
        await tx.billingAuditEvent.create({
          data: {
            orgId,
            actorId,
            actorKind: 'staff',
            action: 'tutor_rate_bounds_published',
            targetId: bounds.id,
            reason: input.reason.trim(),
            requestSource: 'billing-api',
            beforeValues: {},
            afterValues: {
              currency,
              effectiveFrom: input.effectiveFrom,
              minimum,
              maximum,
              allowTutorSubmission,
              requireStaffApproval,
            },
          },
        });
        return bounds;
      });
    } catch (error) {
      rethrowPricingConflict(error);
    }
  }
}
