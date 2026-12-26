import {
  ORG_PERMISSION_DETAILS,
  openingPermissions,
  type OrgAccessVM,
  type OrgPermissionKey,
} from '@iconicedu/shared-types';

import {
  ADMIN_PATH_PERMISSIONS,
  adminPermissionCheck,
  firstAdminHref,
} from '@iconicedu/web/lib/admin/admin-permissions';

/**
 * The admin gate the middleware applies before an admin page renders. Layouts check
 * again, but they run after the response has started streaming, so a refusal there
 * can only redirect a page already sent with 200. Checking first means people without
 * access get a 403 and none of the page.
 */

/** Roles that may open the admin area at all (the admin layout's own rule). */
const ADMIN_AREA_ROLES = new Set(['owner', 'admin', 'staff']);

const ADMIN_PATH = /^\/([a-z0-9][a-z0-9-]{0,62})\/admin(?:\/(.*))?$/i;

export type AdminRouteRequirement = {
  orgSlug: string;
  /** The permission the page needs, or null for the admin landing page. */
  permission: OrgPermissionKey | null;
  /** Only the role's permission opens it, not a team's (ADR-037). */
  roleOnly?: boolean;
};

/** What an admin URL requires, or null when the URL is not an admin page. */
export function adminRouteRequirement(pathname: string): AdminRouteRequirement | null {
  const match = ADMIN_PATH.exec(pathname.replace(/\/+$/, ''));
  // `/api/admin/…` are route handlers, which check access themselves.
  if (!match || match[1]!.toLowerCase() === 'api') return null;
  const rest = match[2] ?? '';
  // The most specific entry wins: `settings/roles` over a shorter prefix.
  const entry = [...ADMIN_PATH_PERMISSIONS]
    .sort((a, b) => b.path.length - a.path.length)
    .find(({ path }) => rest === path || rest.startsWith(`${path}/`));
  return {
    orgSlug: match[1]!,
    permission: entry?.permission ?? null,
    ...(entry?.roleOnly ? { roleOnly: true } : {}),
  };
}

/** Whether someone with `access` may open a page with `requirement`. */
export function mayOpenAdminRoute(
  access: Pick<OrgAccessVM, 'roles' | 'permissions' | 'teamPermissions'>,
  requirement: AdminRouteRequirement,
): boolean {
  if (!access.roles.some((role) => ADMIN_AREA_ROLES.has(role))) return false;
  // A team's classroom permissions open the area; its pages show only the team's (ADR-037).
  if (!requirement.permission) return true;
  return requirement.roleOnly
    ? access.permissions.includes(requirement.permission)
    : openingPermissions(access).includes(requirement.permission);
}

export type AdminGateResult =
  /** Open the page. */
  | { kind: 'allow' }
  /** Not this gate's call (signed out, unknown workspace): the page decides. */
  | { kind: 'pass' }
  /** Signed in, but not allowed: answer 403. */
  | { kind: 'deny'; requirement: AdminRouteRequirement; access: OrgAccessVM | null }
  /** Access could not be checked: answer 503 rather than let anyone in. */
  | { kind: 'unavailable' };

/** Asks `apps/api` for the caller's access in the URL's workspace and decides. */
export async function checkAdminRoute(
  requirement: AdminRouteRequirement,
  accessToken: string,
  apiUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AdminGateResult> {
  let response: Response;
  try {
    response = await fetchImpl(
      `${apiUrl}/org-access/slug/${encodeURIComponent(requirement.orgSlug)}/me`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      },
    );
  } catch {
    return { kind: 'unavailable' };
  }
  // An expired token or an unknown workspace: the page sends them to sign in, or 404s.
  if (response.status === 401 || response.status === 404) return { kind: 'pass' };
  // Not a member of this workspace.
  if (response.status === 403) return { kind: 'deny', requirement, access: null };
  if (!response.ok) return { kind: 'unavailable' };

  let access: OrgAccessVM;
  try {
    access = (await response.json()) as OrgAccessVM;
  } catch {
    return { kind: 'unavailable' };
  }
  if (!Array.isArray(access?.roles) || !Array.isArray(access?.permissions)) {
    return { kind: 'unavailable' };
  }
  return mayOpenAdminRoute(access, requirement)
    ? { kind: 'allow' }
    : { kind: 'deny', requirement, access };
}

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  );
}

function page(title: string, message: string, link: { href: string; label: string }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)} · IconicEdu</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,-apple-system,sans-serif;background:Canvas;color:CanvasText}main{max-width:28rem;padding:2rem;text-align:center}h1{font-size:1.25rem;margin:0 0 .5rem}p{margin:0 0 1.5rem;opacity:.75;line-height:1.5}a{color:inherit;font-weight:600}</style>
</head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p><a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a></main></body></html>`;
}

/** The 403 page: what is missing, and the nearest page they can open. */
export function adminForbiddenPage(
  requirement: AdminRouteRequirement,
  access: OrgAccessVM | null,
): string {
  const base = `/${requirement.orgSlug}`;
  const needed = requirement.permission
    ? `the “${ORG_PERMISSION_DETAILS[requirement.permission].label}” permission`
    : 'an owner, admin or staff role';
  const fallback =
    access && access.roles.some((role) => ADMIN_AREA_ROLES.has(role))
      ? firstAdminHref(base, adminPermissionCheck(openingPermissions(access)))
      : null;
  return page(
    'You don’t have access to this page',
    `This page needs ${needed} in this workspace. Ask an owner or admin if you need it.`,
    fallback
      ? { href: fallback, label: 'Go to a page you can open' }
      : { href: base, label: 'Go to your home page' },
  );
}

export function adminUnavailablePage(orgSlug: string): string {
  return page(
    'We couldn’t check your access',
    'Admin pages are unavailable for a moment. Please try again shortly.',
    { href: `/${orgSlug}`, label: 'Go to your home page' },
  );
}
