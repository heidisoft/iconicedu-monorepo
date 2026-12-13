import type { Prisma } from '@prisma/client';
import {
  resolveOrgPermissions,
  type BuiltinRoleOverrides,
  type RoleKey,
} from '@iconicedu/shared-types';
import { enqueueProfileBillingNotice } from './billing-notice-event';
import type { BillingPermission } from './require-billing-staff';

type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;

/**
 * One profile for each active staff member who holds a billing permission,
 * resolved by the same rules as `requireBillingStaff`.
 */
export async function readBillingStaffProfileIds(
  db: Db,
  orgId: string,
  permission: BillingPermission,
  exceptAccountId?: string,
): Promise<string[]> {
  const staff = await db.$queryRaw<
    Array<{
      accountId: string;
      profileId: string;
      roles: RoleKey[];
      customPermissions: string[] | null;
      billingGranted: boolean;
    }>
  >`
    select account.id as "accountId", profile.id as "profileId", member.roles,
           (select role.permissions
              from public.org_member_custom_roles assigned
              join public.org_custom_roles role
                on role.org_id = assigned.org_id and role.id = assigned.custom_role_id
             where assigned.org_id = account.org_id and assigned.account_id = account.id
             limit 1) as "customPermissions",
           exists (select 1 from public.org_billing_staff billing
                    where billing.org_id = account.org_id
                      and billing.account_id = account.id) as "billingGranted"
      from public.accounts account
      join lateral (
        select array_agg(distinct role.role_key::text) as roles
          from public.user_roles role
         where role.org_id = account.org_id and role.account_id = account.id
           and role.deleted_at is null and role.role_key::text in ('owner', 'admin', 'staff')
      ) member on member.roles is not null
      join lateral (
        select id from public.profiles
         where org_id = account.org_id and account_id = account.id and deleted_at is null
         order by kind::text = 'staff' desc, created_at, id
         limit 1
      ) profile on true
     where account.org_id = ${orgId}::uuid and account.status = 'active'
       and account.deleted_at is null
  `;
  if (!staff.length) return [];
  const overrides = await db.$queryRaw<Array<{ roleKey: string; permissions: string[] }>>`
    select role_key as "roleKey", permissions from public.org_builtin_role_permissions
     where org_id = ${orgId}::uuid
  `;
  const builtinOverrides = Object.fromEntries(
    overrides.map((row) => [row.roleKey, row.permissions]),
  ) as BuiltinRoleOverrides;
  return staff
    .filter(
      (member) =>
        member.accountId !== exceptAccountId &&
        resolveOrgPermissions({
          roles: member.roles,
          customRolePermissions: member.customPermissions,
          builtinOverrides,
          billingGranted: member.billingGranted,
        }).includes(permission),
    )
    .map((member) => member.profileId)
    .sort();
}

async function readTutorRate(db: Db, orgId: string, settingId: string) {
  const [rate] = await db.$queryRaw<
    Array<{
      tutorProfileId: string;
      tutorName: string | null;
      rateFor: string | null;
      amountMinor: number;
      currency: string;
      effectiveFrom: string;
      declineReason: string | null;
    }>
  >`
    select rate.tutor_profile_id as "tutorProfileId", tutor.display_name as "tutorName",
           coalesce(space.title, subject.subject) as "rateFor",
           rate.amount as "amountMinor", rate.currency,
           to_char(rate.effective_from, 'YYYY-MM-DD') as "effectiveFrom",
           rate.decline_reason as "declineReason"
      from public.tutoring_pricing_settings rate
      join public.profiles tutor
        on tutor.org_id = rate.org_id and tutor.id = rate.tutor_profile_id
      left join public.learning_spaces space
        on space.org_id = rate.org_id and space.id = rate.classroom_id
      left join public.org_subject_catalog subject
        on subject.org_id = rate.org_id and subject.id = rate.subject_id
     where rate.org_id = ${orgId}::uuid and rate.id = ${settingId}::uuid
  `;
  return rate ?? null;
}

/** Tells the staff who can approve it that a tutor's rate is waiting. */
export async function notifyTutorRateSubmitted(
  db: Db,
  orgId: string,
  settingId: string,
  submittedByAccountId: string,
) {
  const recipientProfileIds = await readBillingStaffProfileIds(
    db,
    orgId,
    'billing.close',
    submittedByAccountId,
  );
  const rate = await readTutorRate(db, orgId, settingId);
  if (!rate) return;
  const { tutorProfileId: _tutor, declineReason: _reason, ...details } = rate;
  await enqueueProfileBillingNotice(db, {
    orgId,
    dedupeKey: `tutor_rate:${settingId}:submitted`,
    source: { table: 'tutoring_pricing_settings', id: settingId },
    notice: { verb: 'billing.tutor_rate.submitted', recipientProfileIds, ...details },
  });
}

/** Tells the tutor what staff decided. Call it after the decision is written. */
export async function notifyTutorRateDecided(
  db: Db,
  orgId: string,
  settingId: string,
  decision: 'approved' | 'declined',
) {
  const rate = await readTutorRate(db, orgId, settingId);
  if (!rate) return;
  const { tutorProfileId, ...details } = rate;
  await enqueueProfileBillingNotice(db, {
    orgId,
    dedupeKey: `tutor_rate:${settingId}:${decision}`,
    source: { table: 'tutoring_pricing_settings', id: settingId },
    notice: {
      verb: `billing.tutor_rate.${decision}`,
      recipientProfileIds: [tutorProfileId],
      ...details,
    },
  });
}
