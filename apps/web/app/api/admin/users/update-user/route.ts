import { NextResponse } from 'next/server';
import type { AccountRoleStatus, RoleKey } from '@iconicedu/shared-types';
import { isEmailShape } from '@iconicedu/utils';
import { PROFILE_THEME_OPTIONS } from '@iconicedu/ui-web/components/sidebar/user-settings/constants';

import { getFamilyInviteAdminClient } from '@iconicedu/web/lib/family/queries/invite.query';
import {
  listUserRolesByAccountId,
  upsertUserRole,
} from '@iconicedu/web/lib/profile/queries/roles.query';
import { getOrgAccess } from '@iconicedu/web/lib/admin/org-access.server';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';

type UpdateUserRequestBody = {
  accountId?: string;
  email?: string;
  displayName?: string;
  firstName?: string;
  lastName?: string;
  bio?: string;
  timezone?: string;
  countryName?: string;
  countryCode?: string;
  primaryRole?: string;
  roleStatus?: string;
  // contact (accounts)
  phoneE164?: string | null;
  whatsappE164?: string | null;
  // preferences and address (profiles), matching the user's own settings tabs
  locale?: string | null;
  languagesSpoken?: string[];
  themeKey?: string | null;
  city?: string | null;
  region?: string | null;
  postalCode?: string | null;
};

const E164 = /^\+[1-9]\d{6,14}$/;
const THEME_KEYS = new Set(PROFILE_THEME_OPTIONS.map(({ value }) => value));

/** Optional nullable text: undefined = leave as is, '' or null = clear. */
const optionalText = (value: unknown, max = 120): string | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > max) throw new Error('invalid');
  return value.trim() || null;
};

/** Validates the contact, preference and address fields; returns column updates. */
function parseExtendedFields(body: UpdateUserRequestBody) {
  const phone = optionalText(body.phoneE164, 20);
  const whatsapp = optionalText(body.whatsappE164, 20);
  if ((phone && !E164.test(phone)) || (whatsapp && !E164.test(whatsapp)))
    throw new Error('Phone numbers must be in international format, e.g. +14155550123');
  const themeKey = optionalText(body.themeKey, 20);
  if (themeKey && !THEME_KEYS.has(themeKey)) throw new Error('Unknown accent color');
  const languages = body.languagesSpoken;
  if (
    languages !== undefined &&
    (!Array.isArray(languages) ||
      languages.length > 20 ||
      languages.some(
        (item) => typeof item !== 'string' || !item.trim() || item.length > 40,
      ))
  )
    throw new Error('Invalid languages');
  const drop = <T extends Record<string, unknown>>(row: T) =>
    Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined));
  return {
    account: drop({ phone_e164: phone, whatsapp_e164: whatsapp }),
    profile: drop({
      locale: optionalText(body.locale, 35),
      languages_spoken: languages
        ? [...new Set(languages.map((l) => l.trim()))]
        : undefined,
      ui_theme_key: themeKey,
      city: optionalText(body.city),
      region: optionalText(body.region),
      postal_code: optionalText(body.postalCode, 20),
    }),
  };
}

const normalizeNullableField = (value?: string) => {
  const trimmed = value?.trim() ?? '';
  return trimmed ? trimmed : null;
};

const isValidEmail = isEmailShape;

const ALLOWED_PRIMARY_ROLES: RoleKey[] = [
  'owner',
  'admin',
  'educator',
  'guardian',
  'child',
  'staff',
];
const ALLOWED_ROLE_STATUSES: AccountRoleStatus[] = [
  'unassigned',
  'active',
  'pending',
  'blocked',
];

const normalizePrimaryRole = (value?: string): RoleKey | null => {
  const normalized = value?.trim().toLowerCase();
  if (!normalized || normalized === 'unassigned') {
    return null;
  }
  return ALLOWED_PRIMARY_ROLES.includes(normalized as RoleKey)
    ? (normalized as RoleKey)
    : null;
};

const normalizeRoleStatus = (value?: string): AccountRoleStatus => {
  const normalized = value?.trim().toLowerCase();
  return ALLOWED_ROLE_STATUSES.includes(normalized as AccountRoleStatus)
    ? (normalized as AccountRoleStatus)
    : 'unassigned';
};

export async function POST(request: Request) {
  const body = (await request.json()) as UpdateUserRequestBody;
  const accountId = body.accountId?.trim();
  const normalizedEmail = body.email?.trim().toLowerCase() ?? '';
  const normalizedDisplayName = normalizeNullableField(body.displayName);
  const normalizedFirstName = normalizeNullableField(body.firstName);
  const normalizedLastName = normalizeNullableField(body.lastName);
  const normalizedBio = normalizeNullableField(body.bio);
  const normalizedTimezone = normalizeNullableField(body.timezone);
  const normalizedCountryName = normalizeNullableField(body.countryName);
  const normalizedPrimaryRole = normalizePrimaryRole(body.primaryRole);
  const normalizedRoleStatus = normalizeRoleStatus(body.roleStatus);

  if (!accountId) {
    return NextResponse.json(
      { success: false, message: 'accountId is required' },
      { status: 400 },
    );
  }

  let extended: ReturnType<typeof parseExtendedFields>;
  try {
    extended = parseExtendedFields(body);
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        message:
          error instanceof Error && error.message !== 'invalid'
            ? error.message
            : 'Invalid profile details',
      },
      { status: 400 },
    );
  }

  if (!normalizedEmail || !isValidEmail(normalizedEmail)) {
    return NextResponse.json(
      { success: false, message: 'Valid email is required' },
      { status: 400 },
    );
  }

  const adminClient = getFamilyInviteAdminClient();
  const { data: account, error: accountError } = await adminClient
    .from('accounts')
    .select('id, org_id, auth_user_id, email, phone_e164, whatsapp_e164')
    .eq('id', accountId)
    .is('deleted_at', null)
    .limit(1)
    .maybeSingle<{
      id: string;
      org_id: string;
      auth_user_id?: string | null;
      email?: string | null;
      phone_e164?: string | null;
      whatsapp_e164?: string | null;
    }>();

  if (accountError) {
    return NextResponse.json(
      { success: false, message: accountError.message },
      { status: 500 },
    );
  }

  if (!account) {
    return NextResponse.json(
      { success: false, message: 'Account not found' },
      { status: 404 },
    );
  }

  const authContext = await requireAdminOrgContext(account.org_id, {
    allowStaff: true,
    permission: 'users.update',
  });
  if (!authContext.ok) {
    return NextResponse.json(
      { success: false, message: authContext.message },
      { status: authContext.status },
    );
  }

  // Slack-style tiers: owners and admins are made in Settings → Roles & permissions,
  // and only someone of their tier may edit them (their email signs them in).
  const targetRolesResponse = await listUserRolesByAccountId(adminClient, {
    orgId: account.org_id,
    accountId: account.id,
  });
  if (targetRolesResponse.error) {
    return NextResponse.json(
      { success: false, message: targetRolesResponse.error.message },
      { status: 500 },
    );
  }
  const targetRoles = new Set(
    (targetRolesResponse.data ?? []).map((row) => row.role_key),
  );
  if (
    (normalizedPrimaryRole === 'owner' || normalizedPrimaryRole === 'admin') &&
    !targetRoles.has(normalizedPrimaryRole)
  ) {
    return NextResponse.json(
      {
        success: false,
        message: 'Make someone an owner or admin in Settings → Roles & permissions.',
      },
      { status: 403 },
    );
  }
  if (targetRoles.has('owner') || targetRoles.has('admin')) {
    const actor = await getOrgAccess(account.org_id);
    const actorRoles = actor?.roles ?? [];
    const allowed =
      actor?.accountId === account.id ||
      actorRoles.includes('owner') ||
      (!targetRoles.has('owner') && actorRoles.includes('admin'));
    if (!allowed) {
      return NextResponse.json(
        {
          success: false,
          message: targetRoles.has('owner')
            ? "Only owners can edit an owner's details."
            : "Only owners and admins can edit an admin's details.",
        },
        { status: 403 },
      );
    }
  }

  const { data: conflictingAccount, error: conflictError } = await adminClient
    .from('accounts')
    .select('id')
    .eq('org_id', account.org_id)
    .ilike('email', normalizedEmail)
    .neq('id', account.id)
    .is('deleted_at', null)
    .limit(1)
    .maybeSingle<{ id: string }>();

  if (conflictError) {
    return NextResponse.json(
      { success: false, message: conflictError.message },
      { status: 500 },
    );
  }

  if (conflictingAccount) {
    return NextResponse.json(
      { success: false, message: 'Email is already used by another account' },
      { status: 409 },
    );
  }

  const { error: accountUpdateError } = await adminClient
    .from('accounts')
    .update({
      email: normalizedEmail,
      primary_role: normalizedPrimaryRole,
      role_status: normalizedRoleStatus,
      ...extended.account,
      // A changed number has not been verified by the user.
      ...('phone_e164' in extended.account &&
      extended.account.phone_e164 !== (account.phone_e164 ?? null)
        ? { phone_verified: false, phone_verified_at: null }
        : {}),
      ...('whatsapp_e164' in extended.account &&
      extended.account.whatsapp_e164 !== (account.whatsapp_e164 ?? null)
        ? { whatsapp_verified: false, whatsapp_verified_at: null }
        : {}),
    })
    .eq('id', account.id)
    .eq('org_id', account.org_id);

  if (accountUpdateError) {
    return NextResponse.json(
      { success: false, message: accountUpdateError.message },
      { status: 500 },
    );
  }

  if (account.auth_user_id && account.email?.toLowerCase() !== normalizedEmail) {
    const { error: authUpdateError } = await adminClient.auth.admin.updateUserById(
      account.auth_user_id,
      { email: normalizedEmail },
    );
    if (authUpdateError) {
      return NextResponse.json(
        { success: false, message: authUpdateError.message },
        { status: 500 },
      );
    }
  }

  const { error: profileUpdateError } = await adminClient
    .from('profiles')
    .update({
      display_name: normalizedDisplayName,
      first_name: normalizedFirstName,
      last_name: normalizedLastName,
      ...(body.bio !== undefined ? { bio: normalizedBio } : {}),
      ...(body.timezone !== undefined ? { timezone: normalizedTimezone } : {}),
      ...(body.countryName !== undefined ? { country_name: normalizedCountryName } : {}),
      ...(typeof body.countryCode === 'string'
        ? {
            country_code: normalizeNullableField(body.countryCode)?.toUpperCase() ?? null,
          }
        : {}),
      ...extended.profile,
    })
    .eq('account_id', account.id)
    .eq('org_id', account.org_id)
    .is('deleted_at', null);

  if (profileUpdateError) {
    return NextResponse.json(
      { success: false, message: profileUpdateError.message },
      { status: 500 },
    );
  }

  if (normalizedPrimaryRole && normalizedRoleStatus === 'active') {
    const roleResponse = await upsertUserRole(adminClient, {
      orgId: account.org_id,
      accountId: account.id,
      roleKey: normalizedPrimaryRole,
      assignedBy: account.auth_user_id ?? null,
    });
    if (roleResponse.error) {
      return NextResponse.json(
        { success: false, message: roleResponse.error.message },
        { status: 500 },
      );
    }
  }

  return NextResponse.json({ success: true });
}
