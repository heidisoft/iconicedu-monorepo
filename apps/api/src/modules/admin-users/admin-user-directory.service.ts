import { Injectable, InternalServerErrorException } from '@nestjs/common';
import type {
  AdminUserDirectoryQuery,
  AdminUserDirectoryResponse,
  AdminUserRowVM,
} from '@iconicedu/shared-types';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import {
  accountScope,
  assertMayHoldSomewhere,
} from '@iconicedu/api/lib/auth/team-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

const PAGE = 500;
// Keeps each `in` filter well inside a URL.
const CHUNK = 200;

type Page<T> = { data: T[] | null; error: { message: string } | null };

type AccountData = {
  id: string;
  org_id: string;
  email: string | null;
  phone_e164: string | null;
  status: string | null;
  created_at: string;
  updated_at: string;
  primary_role: string | null;
  role_status: string | null;
};
type NameData = {
  id: string;
  account_id: string | null;
  kind: string | null;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
};
type SummaryData = NameData & {
  avatar_url: string | null;
  avatar_source: string | null;
  ui_theme_key: string | null;
  country_name: string | null;
  timezone: string | null;
};

function chunks<T>(values: T[]): T[][] {
  const out: T[][] = [];
  for (let at = 0; at < values.length; at += CHUNK)
    out.push(values.slice(at, at + CHUNK));
  return out;
}

/** Every row, a page at a time, so nothing is cut off at the Data API's row limit. */
async function allRows<T>(read: (from: number, to: number) => PromiseLike<Page<T>>) {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await read(from, from + PAGE - 1);
    if (error) throw new InternalServerErrorException('Failed to load the users');
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

const statusOf = (status: string | null) => {
  const value = status?.toLowerCase() ?? '';
  return value === 'deleted' ? 'archived' : value === 'invited' ? 'invited' : 'active';
};

const fullName = (row: NameData | undefined) => {
  if (!row) return null;
  const full = [row.first_name?.trim() ?? '', row.last_name?.trim() ?? '']
    .filter(Boolean)
    .join(' ');
  return row.display_name?.trim() || full || null;
};

/**
 * The admin Users directory (ADR-037 step 3). Read here, not by the web app, so each
 * person sees the people their role or their teams let them see.
 */
@Injectable()
export class AdminUserDirectoryService {
  async list(
    authUserId: string,
    orgId: string,
    query: AdminUserDirectoryQuery,
  ): Promise<AdminUserDirectoryResponse> {
    const access = await loadOrgAccess(authUserId, orgId);
    assertMayHoldSomewhere(access, 'users.view');
    const scope = await accountScope(authUserId, access, 'users.view');
    const empty = { rows: [], total: 0, pageCount: 1 };
    if (!scope.all && !scope.ids.length) return empty;
    const supabase = createSupabaseServiceClient();
    const inScope = scope.all ? null : new Set(scope.ids);

    const ACCOUNT_COLUMNS =
      'id, org_id, email, phone_e164, status, created_at, updated_at, primary_role, role_status';
    const accounts = (
      scope.all
        ? await allRows<AccountData>((from, to) =>
            supabase
              .from('accounts')
              .select(ACCOUNT_COLUMNS)
              .eq('org_id', orgId)
              .is('deleted_at', null)
              .order('id')
              .range(from, to),
          )
        : (
            await Promise.all(
              chunks(scope.ids).map((ids) =>
                allRows<AccountData>((from, to) =>
                  supabase
                    .from('accounts')
                    .select(ACCOUNT_COLUMNS)
                    .eq('org_id', orgId)
                    .in('id', ids)
                    .is('deleted_at', null)
                    .order('id')
                    .range(from, to),
                ),
              ),
            )
          ).flat()
    ).filter((account) => !inScope || inScope.has(account.id));
    if (!accounts.length) return empty;

    const links = (
      await allRows<{ guardian_account_id: string; child_account_id: string }>(
        (from, to) =>
          supabase
            .from('family_links')
            .select('guardian_account_id, child_account_id')
            .eq('org_id', orgId)
            .is('deleted_at', null)
            .order('id')
            .range(from, to),
      )
    ).filter(
      (link) =>
        !inScope ||
        (inScope.has(link.guardian_account_id) && inScope.has(link.child_account_id)),
    );
    const childrenOf = new Map<string, Set<string>>();
    const guardiansOf = new Map<string, Set<string>>();
    links.forEach((link) => {
      const children = childrenOf.get(link.guardian_account_id) ?? new Set<string>();
      children.add(link.child_account_id);
      childrenOf.set(link.guardian_account_id, children);
      const guardians = guardiansOf.get(link.child_account_id) ?? new Set<string>();
      guardians.add(link.guardian_account_id);
      guardiansOf.set(link.child_account_id, guardians);
    });

    const accountIds = accounts.map((account) => account.id);
    const names = (
      await Promise.all(
        chunks(accountIds).map((ids) =>
          allRows<NameData>((from, to) =>
            supabase
              .from('profiles')
              .select('id, account_id, kind, display_name, first_name, last_name')
              .eq('org_id', orgId)
              .in('account_id', ids)
              .is('deleted_at', null)
              .order('id')
              .range(from, to),
          ),
        ),
      )
    ).flat();
    const nameOf = new Map<string, NameData>();
    names.forEach((row) => {
      if (row.account_id && !nameOf.has(row.account_id)) nameOf.set(row.account_id, row);
    });

    const {
      page,
      pageSize,
      search = '',
      status = 'all',
      role = 'all',
      sortBy = 'recently_active',
    } = query;
    const needle = search.trim().toLowerCase();
    const filtered = accounts.filter((account) => {
      if (status !== 'all' && statusOf(account.status) !== status) return false;
      const kind = nameOf.get(account.id)?.kind?.toLowerCase() ?? '';
      if (role !== 'all' && kind !== role.toLowerCase()) return false;
      if (!needle) return true;
      const name = (
        fullName(nameOf.get(account.id)) ??
        account.email ??
        'Unnamed'
      ).toLowerCase();
      return (
        name.includes(needle) ||
        (account.email?.toLowerCase().includes(needle) ?? false) ||
        (account.phone_e164?.toLowerCase().includes(needle) ?? false) ||
        kind.includes(needle)
      );
    });

    const lastSeen = new Map<string, string | null>();
    const loadPresence = async (profileIds: string[]) => {
      const rows = (
        await Promise.all(
          chunks(profileIds).map((ids) =>
            allRows<{ profile_id: string; last_seen_at: string | null }>((from, to) =>
              supabase
                .from('profile_presence')
                .select('profile_id, last_seen_at')
                .eq('org_id', orgId)
                .in('profile_id', ids)
                .is('deleted_at', null)
                .order('profile_id')
                .range(from, to),
            ),
          ),
        )
      ).flat();
      rows.forEach((row) => lastSeen.set(row.profile_id, row.last_seen_at ?? null));
    };
    const profileIdOf = (accountId: string) => nameOf.get(accountId)?.id ?? null;

    if (sortBy === 'created') {
      filtered.sort((a, b) => b.created_at.localeCompare(a.created_at));
    } else {
      // Most recently seen first, so presence is needed before the page is cut.
      await loadPresence(filtered.flatMap((account) => profileIdOf(account.id) ?? []));
      const seen = (accountId: string) => {
        const profileId = profileIdOf(accountId);
        return profileId ? (lastSeen.get(profileId) ?? null) : null;
      };
      filtered.sort((a, b) => {
        const la = seen(a.id);
        const lb = seen(b.id);
        if (la && lb) return lb.localeCompare(la);
        if (la) return -1;
        if (lb) return 1;
        return b.updated_at.localeCompare(a.updated_at);
      });
    }

    const total = filtered.length;
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(Math.max(1, page), pageCount);
    const shown = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
    if (!shown.length) return { rows: [], total, pageCount };

    const shownIds = shown.map((account) => account.id);
    const [summaries] = await Promise.all([
      allRows<SummaryData>((from, to) =>
        supabase
          .from('profiles')
          .select(
            'id, account_id, kind, display_name, first_name, last_name, avatar_url, avatar_source, ui_theme_key, country_name, timezone',
          )
          .eq('org_id', orgId)
          .in('account_id', shownIds)
          .is('deleted_at', null)
          .order('id')
          .range(from, to),
      ),
      sortBy === 'created'
        ? loadPresence(shownIds.flatMap((id) => profileIdOf(id) ?? []))
        : null,
    ]);
    const summaryOf = new Map<string, SummaryData>();
    summaries.forEach((row) => {
      if (
        row.account_id &&
        (row.id === profileIdOf(row.account_id) || !summaryOf.has(row.account_id))
      )
        summaryOf.set(row.account_id, row);
    });

    const rows: AdminUserRowVM[] = shown.map((account) => {
      const profile = summaryOf.get(account.id) ?? null;
      const guardianIds = [...(guardiansOf.get(account.id) ?? [])];
      const display = profile?.display_name?.trim() ?? '';
      const first = profile?.first_name?.trim() ?? '';
      const last = profile?.last_name?.trim() ?? '';
      const profileName =
        display ||
        (first && last ? `${first} ${last.charAt(0).toUpperCase()}.` : first || null);
      return {
        id: account.id,
        orgId: account.org_id,
        email: account.email,
        phone: account.phone_e164 ?? null,
        status: statusOf(account.status),
        createdAt: account.created_at,
        updatedAt: account.updated_at,
        lastSeenAt: profile?.id ? (lastSeen.get(profile.id) ?? null) : null,
        profileId: profile?.id ?? null,
        displayName: profileName ?? account.email,
        firstName: profile?.first_name ?? null,
        lastName: profile?.last_name ?? null,
        profileKind: profile?.kind ?? null,
        avatarUrl: profile?.avatar_url ?? null,
        avatarSource: profile?.avatar_source ?? null,
        themeKey: profile?.ui_theme_key ?? null,
        countryName: profile?.country_name ?? null,
        timezone: profile?.timezone ?? null,
        primaryRole: account.primary_role ?? null,
        roleStatus: account.role_status ?? null,
        linkedChildAccountIds: [...(childrenOf.get(account.id) ?? [])],
        linkedGuardianAccountIds: guardianIds,
        linkedGuardianNames: guardianIds
          .map((id) => fullName(nameOf.get(id)))
          .filter((name): name is string => Boolean(name)),
      };
    });
    return { rows, total, pageCount };
  }
}
