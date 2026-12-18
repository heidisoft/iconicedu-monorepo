import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  AutomaticOfferPayload,
  BillingSettingsOverviewVM,
  OfferCombinationPayload,
} from '@iconicedu/shared-types';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { requireBillingStaff } from './require-billing-staff';
import { parsePricingDate } from './tutoring-pricing-reader';

const PERSON_NAME = Prisma.raw(
  `coalesce(nullif(btrim(p.display_name), ''), nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), 'Unnamed')`,
);

function requireDate(date: string) {
  try {
    return parsePricingDate(date);
  } catch {
    throw new BadRequestException('Invalid effective date');
  }
}

function rethrowConflict(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw new ConflictException('A rule already exists for this scope and date');
  }
  throw error;
}

/** Which ids each scope needs; every other id must be absent. */
const SCOPE_IDS: Record<
  AutomaticOfferPayload['scope'],
  Array<'subjectId' | 'tutorProfileId' | 'classroomId'>
> = {
  organization: [],
  subject: ['subjectId'],
  tutor: ['tutorProfileId'],
  tutor_subject: ['tutorProfileId', 'subjectId'],
  classroom: ['classroomId'],
};

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

/** What `minCount` means for each type, and its bounds. */
const COUNT_LIMITS: Record<AutomaticOfferPayload['offerType'], [number, number, string]> =
  {
    family: [2, 10, 'Children in classes'],
    weekly_plan: [2, 10, 'Weekly classes per child'],
    monthly_lessons: [1, 60, 'Lessons in a month'],
    new_child: [1, 12, 'Welcome weeks'],
    topup_bonus: [1, 1, 'Unused'],
  };

/** ADR-023: staff publish automatic offer rules and how they combine. */
@Injectable()
export class AutomaticOffersService {
  constructor(private readonly prisma: PrismaService) {}

  async publishOffer(authUserId: string, orgId: string, input: AutomaticOfferPayload) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.settings');
    const effectiveFrom = requireDate(input.effectiveFrom);
    const needed = SCOPE_IDS[input.scope];
    if (!needed) throw new BadRequestException('Unknown offer scope');
    for (const key of ['subjectId', 'tutorProfileId', 'classroomId'] as const) {
      if (needed.includes(key) !== !!input[key])
        throw new BadRequestException(
          needed.length
            ? `This scope needs ${needed.join(' and ')} and nothing else`
            : 'An academy-wide offer applies to everyone',
        );
    }
    const [low, high, what] = COUNT_LIMITS[input.offerType];
    if (
      input.offerType !== 'topup_bonus' &&
      (input.minCount < low || input.minCount > high)
    )
      throw new BadRequestException(`${what} must be between ${low} and ${high}`);
    if (input.offerType === 'topup_bonus') {
      if (input.scope !== 'organization')
        throw new BadRequestException('A top-up bonus applies to the whole academy');
      if (!input.minAmountMinor || input.minAmountMinor <= 0)
        throw new BadRequestException(
          'A top-up bonus needs the smallest top-up it rewards',
        );
    } else if (input.minAmountMinor !== undefined) {
      throw new BadRequestException('Only a top-up bonus has a smallest top-up');
    }
    const label = input.label.trim();
    const values = {
      offerType: input.offerType,
      scope: input.scope,
      subjectId: input.subjectId ?? null,
      tutorProfileId: input.tutorProfileId ?? null,
      classroomId: input.classroomId ?? null,
      enabled: input.enabled,
      minCount: input.offerType === 'topup_bonus' ? 1 : input.minCount,
      basisPoints: input.basisPoints,
      label,
    };
    const minAmountMinor =
      input.offerType === 'topup_bonus' ? BigInt(input.minAmountMinor!) : null;
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (values.subjectId) {
          const [row] = await tx.$queryRaw<Array<{ id: string }>>`
            select id from public.org_subject_catalog
             where org_id = ${orgId}::uuid and id = ${values.subjectId}::uuid and deleted_at is null
          `;
          if (!row) throw new BadRequestException('Subject not found');
        }
        if (values.tutorProfileId) {
          const [row] = await tx.$queryRaw<Array<{ id: string }>>`
            select id from public.profiles
             where org_id = ${orgId}::uuid and id = ${values.tutorProfileId}::uuid
               and kind = 'educator' and deleted_at is null
          `;
          if (!row) throw new BadRequestException('Tutor not found');
        }
        if (values.classroomId) {
          const [row] = await tx.$queryRaw<Array<{ id: string }>>`
            select id from public.learning_spaces
             where org_id = ${orgId}::uuid and id = ${values.classroomId}::uuid and deleted_at is null
          `;
          if (!row) throw new BadRequestException('Classroom not found');
        }
        const offer = await tx.tutoringAutomaticOffer.create({
          data: {
            orgId,
            effectiveFrom,
            createdByAccountId: actorId,
            ...values,
            minAmountMinor,
          },
          select: { id: true },
        });
        await tx.billingAuditEvent.create({
          data: {
            orgId,
            actorId,
            actorKind: 'staff',
            action: 'automatic_offer_published',
            targetId: offer.id,
            reason: input.reason.trim(),
            requestSource: 'billing-api',
            beforeValues: {},
            afterValues: {
              ...values,
              minAmountMinor: input.minAmountMinor ?? null,
              effectiveFrom: input.effectiveFrom,
            },
          },
        });
        return offer;
      });
    } catch (error) {
      rethrowConflict(error);
    }
  }

  async publishCombination(
    authUserId: string,
    orgId: string,
    input: OfferCombinationPayload,
  ) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.settings');
    const effectiveFrom = requireDate(input.effectiveFrom);
    const values = { mode: input.mode, capBasisPoints: input.capBasisPoints };
    try {
      return await this.prisma.$transaction(async (tx) => {
        const rule = await tx.tutoringOfferCombinationRule.create({
          data: { orgId, effectiveFrom, createdByAccountId: actorId, ...values },
          select: { id: true },
        });
        await tx.billingAuditEvent.create({
          data: {
            orgId,
            actorId,
            actorKind: 'staff',
            action: 'offer_combination_published',
            targetId: rule.id,
            reason: input.reason.trim(),
            requestSource: 'billing-api',
            beforeValues: {},
            afterValues: { ...values, effectiveFrom: input.effectiveFrom },
          },
        });
        return rule;
      });
    } catch (error) {
      rethrowConflict(error);
    }
  }

  /** The offer parts of the settings overview. The caller has checked access. */
  async overviewParts(orgId: string): Promise<
    Pick<Required<BillingSettingsOverviewVM>, 'tutors' | 'classrooms'> & {
      offers: Array<
        Omit<NonNullable<BillingSettingsOverviewVM['automaticOffers']>[number], 'current'>
      >;
      combinations: Array<
        Omit<
          NonNullable<BillingSettingsOverviewVM['offerCombinations']>[number],
          'current'
        >
      >;
    }
  > {
    const [offers, combinations, tutors, classrooms] = await Promise.all([
      this.prisma.tutoringAutomaticOffer.findMany({ where: { orgId } }),
      this.prisma.tutoringOfferCombinationRule.findMany({ where: { orgId } }),
      this.prisma.$queryRaw<Array<{ id: string; name: string }>>`
        select p.id::text as id, ${PERSON_NAME} as name
          from public.profiles p
         where p.org_id = ${orgId}::uuid and p.kind = 'educator' and p.deleted_at is null
         order by 2
         limit 500
      `,
      this.prisma.$queryRaw<Array<{ id: string; name: string }>>`
        select space.id::text as id, space.title as name
          from public.learning_spaces space
         where space.org_id = ${orgId}::uuid and space.deleted_at is null
           and exists (
             select 1 from public.tutoring_enrollments enrollment
              where enrollment.org_id = space.org_id and enrollment.classroom_id = space.id
           )
         order by 2
         limit 500
      `,
    ]);
    return {
      tutors,
      classrooms,
      offers: offers.map((row) => ({
        id: row.id,
        effectiveFrom: isoDate(row.effectiveFrom),
        offerType: row.offerType as NonNullable<
          BillingSettingsOverviewVM['automaticOffers']
        >[number]['offerType'],
        scope: row.scope as NonNullable<
          BillingSettingsOverviewVM['automaticOffers']
        >[number]['scope'],
        subjectId: row.subjectId,
        tutorProfileId: row.tutorProfileId,
        classroomId: row.classroomId,
        enabled: row.enabled,
        minCount: row.minCount,
        basisPoints: row.basisPoints,
        minAmountMinor: row.minAmountMinor === null ? null : Number(row.minAmountMinor),
        label: row.label,
      })),
      combinations: combinations.map((row) => ({
        id: row.id,
        effectiveFrom: isoDate(row.effectiveFrom),
        mode: row.mode as 'best_single' | 'add_up',
        capBasisPoints: row.capBasisPoints,
      })),
    };
  }
}
