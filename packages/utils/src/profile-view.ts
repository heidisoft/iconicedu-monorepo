import type {
  AccountRow,
  AvatarSource,
  FamilyLinkInviteRow,
  FamilyLinkInviteVM,
  EducatorProfileVM,
  NotificationDefaultsVM,
  NotificationPreferenceRow,
  NotificationPreferenceVM,
  NotificationScopedPreferenceVM,
  PresenceVM,
  ProfileRow,
  RoleKey,
  StaffProfileVM,
  ThemeKey,
  UserAccountVM,
  UserProfileVM,
  UserRoleRow,
  UserRoleVM,
} from '@iconicedu/shared-types';

/**
 * How a person's profile and account rows become the view models the apps
 * show. Shared by the web and apps/api, which builds the signed-in person's
 * view (ADR-038 phase 4b), so the two cannot drift.
 */

export const THEME_KEYS: ThemeKey[] = [
  'slate',
  'gray',
  'zinc',
  'neutral',
  'stone',
  'amber',
  'blue',
  'cyan',
  'emerald',
  'fuchsia',
  'green',
  'indigo',
  'lime',
  'orange',
  'pink',
  'purple',
  'red',
  'rose',
  'sky',
  'teal',
  'violet',
  'yellow',
];
export const THEME_KEY_SET = new Set(THEME_KEYS);

export function resolveAvatarSource(value: string | null): AvatarSource {
  if (value === 'upload' || value === 'external' || value === 'seed') {
    return value;
  }
  return 'seed';
}

export function resolveThemeKey(value: string | null): ThemeKey | null {
  if (value && THEME_KEY_SET.has(value as ThemeKey)) {
    return value as ThemeKey;
  }
  return null;
}

function formatDisplayName(input: {
  firstName?: string | null;
  lastName?: string | null;
  displayName?: string | null;
}): string {
  const display = input.displayName?.trim() ?? '';
  if (display) return display;
  const first = input.firstName?.trim() ?? '';
  const last = input.lastName?.trim() ?? '';
  if (first && last) return `${first} ${last.charAt(0).toUpperCase()}.`;
  return first;
}

export function mapBaseProfile(
  profileRow: ProfileRow,
  input: {
    notificationDefaults: NotificationDefaultsVM | null;
    notificationScopedDefaults: NotificationScopedPreferenceVM[] | null;
    presence: PresenceVM | null;
    avatarUrlOverride?: string | null;
    accountEmail?: string | null;
  },
): Omit<UserProfileVM, 'kind'> {
  return {
    ids: {
      id: profileRow.id,
      orgId: profileRow.org_id,
      accountId: profileRow.account_id,
    },
    profile: {
      displayName: formatDisplayName({
        firstName: profileRow.first_name,
        lastName: profileRow.last_name,
        displayName: profileRow.display_name,
      }),
      email: input.accountEmail ?? null,
      firstName: profileRow.first_name,
      lastName: profileRow.last_name,
      bio: profileRow.bio,
      avatar: {
        source: resolveAvatarSource(profileRow.avatar_source),
        url: input.avatarUrlOverride ?? profileRow.avatar_url,
        seed: profileRow.avatar_seed,
        updatedAt: profileRow.avatar_updated_at,
      },
    },
    prefs: {
      timezone: profileRow.timezone ?? 'UTC',
      locale: profileRow.locale,
      preferredCurrency: profileRow.preferred_currency ?? null,
      languagesSpoken: profileRow.languages_spoken,
      notificationDefaults: input.notificationDefaults,
      notificationScopedDefaults: input.notificationScopedDefaults,
    },
    presence: input.presence,
    status: profileRow.status ?? undefined,
    accountEmail: input.accountEmail ?? null,
    location: {
      countryCode: profileRow.country_code,
      countryName: profileRow.country_name,
      region: profileRow.region,
      // Only on rows read for the person or their guardians.
      city: profileRow.city ?? null,
      postalCode: profileRow.postal_code ?? null,
    },
    meta: {
      createdAt: profileRow.created_at,
      updatedAt: profileRow.updated_at,
    },
    ui: {
      themeKey: resolveThemeKey(profileRow.ui_theme_key ?? null),
    },
  };
}

export function mapUserRoles(rows: UserRoleRow[] | null | undefined): UserRoleVM[] {
  return (
    rows?.map((role) => ({
      ids: { id: role.id, orgId: role.org_id },
      roleKey: role.role_key as RoleKey,
      audit: {
        assignedBy: role.assigned_by ?? null,
        assignedAt: role.assigned_at,
      },
    })) ?? []
  );
}

export function mapAccountRowToVM(
  accountRow: AccountRow | null,
  input: {
    accountId: string;
    orgId: string;
    authEmail?: string | null;
    userRoles: UserRoleVM[];
  },
): UserAccountVM {
  return {
    ids: { id: input.accountId, orgId: input.orgId },
    contacts: {
      email: accountRow?.email ?? input.authEmail ?? null,
      phoneE164: accountRow?.phone_e164 ?? null,
      whatsappE164: accountRow?.whatsapp_e164 ?? null,
      emailVerified:
        accountRow?.email_verified ?? (accountRow?.email_verified_at ? true : undefined),
      emailVerifiedAt: accountRow?.email_verified_at ?? null,
      phoneVerified:
        accountRow?.phone_verified ?? (accountRow?.phone_verified_at ? true : undefined),
      phoneVerifiedAt: accountRow?.phone_verified_at ?? null,
      whatsappVerified:
        accountRow?.whatsapp_verified ??
        (accountRow?.whatsapp_verified_at ? true : undefined),
      whatsappVerifiedAt: accountRow?.whatsapp_verified_at ?? null,
      preferredContactChannels: (accountRow?.preferred_contact_channels as Array<
        'email' | 'sms' | 'whatsapp'
      > | null) ?? ['email'],
    },
    access: input.userRoles.length
      ? { userRoles: input.userRoles, activeContext: null }
      : undefined,
    lifecycle: {
      status: accountRow?.status ?? 'active',
      createdAt: accountRow?.created_at ?? new Date().toISOString(),
      updatedAt: accountRow?.updated_at ?? new Date().toISOString(),
      archivedAt: accountRow?.archived_at ?? null,
    },
  };
}

/** Notification preference rows as the profile's defaults, or null when there are none. */
export function mapNotificationDefaults(
  rows: Array<Pick<NotificationPreferenceRow, 'pref_key' | 'channels' | 'muted'>> | null,
): NotificationDefaultsVM | null {
  if (!rows?.length) return null;
  const defaults: NotificationDefaultsVM = {};
  for (const item of rows) {
    defaults[item.pref_key as keyof NotificationDefaultsVM] = {
      channels: Array.isArray(item.channels)
        ? (item.channels.filter(Boolean) as NotificationPreferenceVM['channels'])
        : [],
      muted: item.muted ?? null,
    };
  }
  return defaults;
}

export type ScopedPreferenceInput = {
  scopeKind: string;
  scopeId: string;
  prefKey: string;
  channels: unknown;
  muted?: boolean | null;
  mode?: string | null;
  mutedUntil?: string | null;
};

/** Per-channel and per-classroom preferences, or null when there are none. */
export function mapNotificationScopedDefaults(
  rows: ScopedPreferenceInput[] | null,
): NotificationScopedPreferenceVM[] | null {
  if (!rows?.length) return null;
  return rows
    .map(
      (item) =>
        ({
          scopeKind: item.scopeKind,
          scopeId: item.scopeId,
          prefKey: item.prefKey,
          channels: Array.isArray(item.channels)
            ? (item.channels.filter(Boolean) as NotificationPreferenceVM['channels'])
            : [],
          muted: item.muted ?? null,
          mode: item.mode ?? 'normal',
          mutedUntil: item.mutedUntil ?? null,
        }) as NotificationScopedPreferenceVM,
    )
    .filter(
      (item) => item.scopeKind === 'channel' || item.scopeKind === 'learning_space',
    );
}

export function normalizeCertifications(
  raw: unknown[] | null | undefined,
): EducatorProfileVM['certifications'] {
  if (!Array.isArray(raw)) return null;
  const items = raw
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const record = item as Record<string, unknown>;
      const name = typeof record.name === 'string' ? record.name.trim() : '';
      if (!name) return null;
      const issuer = typeof record.issuer === 'string' ? record.issuer : undefined;
      const year = typeof record.year === 'number' ? record.year : undefined;
      return { name, issuer, year };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);
  return items.length ? items : null;
}

export function normalizeIdentityVerificationStatus(
  raw: string | null | undefined,
): EducatorProfileVM['identityVerificationStatus'] {
  return raw === 'unverified' || raw === 'pending' || raw === 'verified' ? raw : null;
}

export function normalizePermissionsScope(
  raw: string | null | undefined,
): StaffProfileVM['permissionsScope'] {
  return raw === 'limited' || raw === 'standard' || raw === 'elevated' ? raw : null;
}

export function normalizeSessionNotesVisibility(
  raw: string | null | undefined,
): 'private' | 'shared' | null {
  return raw === 'private' || raw === 'shared' ? raw : null;
}

export type AddablePersonaKind = 'educator' | 'guardian' | 'child' | 'staff';
type PersonaDecisionReason = 'missing-role' | 'already-exists' | 'addable';

export function personaLabel(kind: string): string {
  if (kind === 'educator') return 'Tutor';
  if (kind === 'guardian') return 'Parent';
  if (kind === 'child') return 'Student';
  if (kind === 'staff') return 'Staff';
  return 'Profile';
}

/** The profiles a person can switch between, the active one marked. */
export function buildAvailablePersonas(
  profileRows: Array<Pick<ProfileRow, 'id' | 'kind' | 'display_name'>>,
  activeProfileId: string,
) {
  return Array.from(
    new Map(
      profileRows.map((row) => [
        row.id,
        {
          profileId: row.id,
          kind: row.kind as UserProfileVM['kind'],
          label: personaLabel(row.kind),
          displayName: row.display_name ?? null,
          isActive: row.id === activeProfileId,
        },
      ]),
    ).values(),
  );
}

/** The kinds of profile a person's roles allow and they do not have yet. */
export function evaluateAddablePersonas(input: {
  userRoles: Array<Pick<UserRoleVM, 'roleKey'>>;
  primaryRole: AccountRow['primary_role'] | null;
  profileRows: Array<Pick<ProfileRow, 'kind'>>;
}) {
  const existingKinds = new Set(input.profileRows.map((profile) => profile.kind));
  const roleKeys = new Set<string>(input.userRoles.map((role) => role.roleKey));
  if (input.primaryRole) roleKeys.add(input.primaryRole);
  const staffHasRole =
    roleKeys.has('staff') || roleKeys.has('owner') || roleKeys.has('admin');
  const reason = (hasRole: boolean, kind: AddablePersonaKind): PersonaDecisionReason =>
    !hasRole ? 'missing-role' : existingKinds.has(kind) ? 'already-exists' : 'addable';
  const reasons: Record<AddablePersonaKind, PersonaDecisionReason> = {
    educator: reason(roleKeys.has('educator'), 'educator'),
    guardian: reason(roleKeys.has('guardian'), 'guardian'),
    child: reason(roleKeys.has('child'), 'child'),
    staff: reason(staffHasRole, 'staff'),
  };
  const ordered: AddablePersonaKind[] = ['educator', 'guardian', 'child', 'staff'];
  return {
    addablePersonas: ordered
      .filter((kind) => reasons[kind] === 'addable')
      .map((kind) => ({ kind, label: personaLabel(kind) })),
    reasons,
  };
}

/** A family invite a guardian sent, as the sidebar lists it. */
export function mapFamilyLinkInviteRowToVM(row: FamilyLinkInviteRow): FamilyLinkInviteVM {
  return {
    id: row.id,
    orgId: row.org_id,
    familyId: row.family_id,
    invitedRole: row.invited_role,
    invitedEmail: row.invited_email ?? null,
    invitedPhoneE164: row.invited_phone_e164 ?? null,
    status: row.status,
    expiresAt: row.expires_at ?? null,
    acceptedByAccountId: row.accepted_by_account_id ?? null,
    acceptedAt: row.accepted_at ?? null,
    maxUses: row.max_uses,
    uses: row.uses,
    createdByAccountId: row.created_by_account_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
