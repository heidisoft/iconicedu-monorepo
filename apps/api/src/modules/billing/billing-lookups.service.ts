import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { BillingLookupFamily, BillingLookupsVM } from '@iconicedu/shared-types';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { requireBillingStaff } from './require-billing-staff';

const LIMIT = 2000;

type Row = { id: string; name: string };
type LinkRow = { familyId: string; id: string; name: string };
type GuardianRow = LinkRow & { timezone: string | null };
type EnrollmentRow = LinkRow;

/** A person's name as staff know it: display name, else first and last name. */
const PERSON_NAME = Prisma.raw(
  `coalesce(nullif(btrim(p.display_name), ''), nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), 'Unnamed')`,
);

/**
 * The names behind the IDs staff billing forms need (families with their
 * guardians and learners, subjects, tutors and classrooms), so the forms offer
 * selects instead of asking for pasted UUIDs.
 */
@Injectable()
export class BillingLookupsService {
  constructor(private readonly prisma: PrismaService) {}

  async lookups(authUserId: string, orgId: string): Promise<BillingLookupsVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const [subjects, families, guardians, learners, tutors, classrooms, enrollments] =
      await Promise.all([
        this.prisma.$queryRaw<Row[]>`
          select id::text as id, subject as name from public.org_subject_catalog
           where org_id = ${orgId}::uuid and is_active and deleted_at is null
           order by subject
           limit ${LIMIT}
        `,
        this.prisma.$queryRaw<Row[]>`
          select id::text as id, coalesce(nullif(btrim(display_name), ''), 'Family') as name
            from public.families
           where org_id = ${orgId}::uuid and deleted_at is null
           order by 2
           limit ${LIMIT}
        `,
        this.prisma.$queryRaw<
          GuardianRow[]
        >`select distinct link.family_id::text as "familyId", link.guardian_account_id::text as id,
                  ${PERSON_NAME} as name, nullif(btrim(p.timezone), '') as timezone
             from public.family_links link
             join public.profiles p
               on p.account_id = link.guardian_account_id and p.org_id = link.org_id
              and p.kind = 'guardian' and p.deleted_at is null
            where link.org_id = ${orgId}::uuid and link.deleted_at is null
            order by 3
            limit ${LIMIT}`,
        this.prisma.$queryRaw<
          LinkRow[]
        >`select distinct link.family_id::text as "familyId", p.id::text as id,
                  ${PERSON_NAME} as name
             from public.family_links link
             join public.profiles p
               on p.account_id = link.child_account_id and p.org_id = link.org_id
              and p.kind = 'child' and p.deleted_at is null
            where link.org_id = ${orgId}::uuid and link.deleted_at is null
            order by 3
            limit ${LIMIT}`,
        this.prisma.$queryRaw<Row[]>`select p.id::text as id, ${PERSON_NAME} as name
             from public.profiles p
            where p.org_id = ${orgId}::uuid and p.kind = 'educator' and p.deleted_at is null
            order by 2
            limit ${LIMIT}`,
        this.prisma.$queryRaw<Row[]>`
          select id::text as id, title as name from public.learning_spaces
           where org_id = ${orgId}::uuid and deleted_at is null
           order by title
           limit ${LIMIT}
        `,
        this.prisma.$queryRaw<EnrollmentRow[]>`
          select e.id::text as id, e.billing_family_id::text as "familyId",
                 concat_ws(' · ', coalesce(space.title, 'No classroom yet'), ${PERSON_NAME},
                   coalesce(subject.subject, 'Subject'),
                   'since ' || to_char(e.created_at, 'YYYY-MM-DD'),
                   case when e.status = 'paused' then 'paused' end) as name
            from public.tutoring_enrollments e
            left join public.learning_spaces space on space.id = e.classroom_id
            left join public.profiles p on p.id = e.learner_profile_id
            left join public.org_subject_catalog subject on subject.id = e.subject_id
           where e.org_id = ${orgId}::uuid and e.status <> 'withdrawn'
           order by 3
           limit ${LIMIT}
        `,
      ]);

    const byFamily = new Map<string, BillingLookupFamily>(
      families.map((family) => [
        family.id,
        { ...family, guardians: [], learners: [], timezone: null },
      ]),
    );
    for (const row of guardians) {
      const family = byFamily.get(row.familyId);
      if (!family) continue;
      family.guardians.push({ id: row.id, name: row.name });
      family.timezone ??= row.timezone;
    }
    for (const row of learners)
      byFamily.get(row.familyId)?.learners.push({ id: row.id, name: row.name });

    return {
      subjects,
      families: [...byFamily.values()],
      tutors,
      classrooms,
      enrollments,
    };
  }
}
