import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { STAFF_TEAM_ACTIVE_PERMISSION_KEYS } from '@iconicedu/shared-types';

/**
 * ADR-037 (Risks): a permission a team can give counts only where the check names a record
 * (`requireOrgPermissionOn`, `holdsPermissionOn`, `permissionScope`, `requireBillingStaff`
 * with a target). A check without one (`requireOrgPermission`, `requireBillingStaff`
 * without a target, `access.permissions.includes`) reads the role alone, so a team member
 * is refused there even on the families, tutors and classrooms their team looks after.
 *
 * That is right for academy-wide things, and wrong anywhere a record is in hand. Every
 * such check of a team permission is listed below with why it is role-only. A new one fails
 * this test: check it against the record instead, or add it here with its reason.
 */

type TeamKey = (typeof STAFF_TEAM_ACTIVE_PERMISSION_KEYS)[number];
type Entry = { reason: string; checks: Partial<Record<TeamKey, number>> };

const ACADEMY_MONEY =
  'Academy-wide money: teams get only the targeted Families and Refunds checks (ADR-037 §6, step 3).';
const BOOKING_MONEY =
  'Booking and lesson changes that charge or credit a family stay with the people the academy trusts with payments (ADR-037 §6).';
const ROLE_FAST_PATH =
  'The role answers at once; the team path (holdsPermissionOn or a scope) is checked right after.';
const ACADEMY_SETTING = 'An academy-wide setting or list, which belongs to no team.';

const ROLE_ONLY: Record<string, Entry> = {
  'modules/admin-users/admin-users.service.ts': {
    reason: `${ROLE_FAST_PATH} Changing a role or approval stays with the role (§3).`,
    checks: { 'users.update': 3 },
  },
  'modules/billing/billing-adjustments.service.ts': {
    reason: ACADEMY_MONEY,
    checks: { 'billing.view': 1 },
  },
  'modules/billing/billing-audit.controller.ts': {
    reason: ACADEMY_MONEY,
    checks: { 'billing.view': 1 },
  },
  'modules/billing/billing-documents.service.ts': {
    reason: ACADEMY_MONEY,
    checks: { 'billing.view': 3 },
  },
  'modules/billing/billing-lookups.service.ts': {
    reason: ACADEMY_MONEY,
    checks: { 'billing.view': 1 },
  },
  'modules/billing/billing-pricing.service.ts': {
    reason: ACADEMY_MONEY,
    checks: { 'billing.view': 4 },
  },
  'modules/billing/billing-staff-area.service.ts': {
    reason: `${ACADEMY_MONEY} Its family pages check with { familyId }.`,
    checks: { 'billing.view': 5 },
  },
  'modules/billing/family-billing.service.ts': {
    reason: `${ACADEMY_MONEY} One family's reads and changes check with { familyId }.`,
    checks: { 'billing.view': 1 },
  },
  'modules/billing/family-currencies.service.ts': {
    reason: `${ACADEMY_MONEY} One family's currency checks with { familyId }.`,
    checks: { 'billing.view': 1 },
  },
  'modules/billing/join-coverage.service.ts': {
    reason: ACADEMY_MONEY,
    checks: { 'billing.view': 1, 'billing.operate': 2 },
  },
  'modules/billing/legacy-payments.service.ts': {
    reason: ACADEMY_MONEY,
    checks: { 'billing.view': 3, 'billing.operate': 2 },
  },
  'modules/billing/lesson-billing-outcome.controller.ts': {
    reason: ACADEMY_MONEY,
    checks: { 'billing.view': 1 },
  },
  'modules/billing/lesson-charges.service.ts': {
    reason: ACADEMY_MONEY,
    checks: { 'billing.view': 2, 'billing.operate': 1 },
  },
  'modules/billing/past-due.service.ts': {
    reason: ACADEMY_MONEY,
    checks: { 'billing.view': 1, 'billing.operate': 1 },
  },
  'modules/billing/payment-option-switch.service.ts': {
    reason: ACADEMY_MONEY,
    checks: { 'billing.view': 1, 'billing.operate': 1 },
  },
  'modules/billing/price-table.service.ts': {
    reason: `${ACADEMY_SETTING} A subject's defaults; one tutor's table checks with { tutorProfileId }.`,
    checks: { 'billing.view': 1 },
  },
  'modules/billing/provider-reconciliation.service.ts': {
    reason: ACADEMY_MONEY,
    checks: { 'billing.view': 1, 'billing.operate': 1 },
  },
  'modules/billing/tutor-cancellation-terms.service.ts': {
    reason: ACADEMY_MONEY,
    checks: { 'billing.view': 1 },
  },
  'modules/billing/tutor-earnings.service.ts': {
    reason: `${ACADEMY_MONEY} One tutor's earnings check with { tutorProfileId }; the family price shown there is role-only, as it reveals the margin.`,
    checks: { 'billing.view': 7 },
  },
  'modules/billing/tutor-pay-requests.service.ts': {
    reason: ACADEMY_MONEY,
    checks: { 'billing.view': 1 },
  },
  'modules/booking/booking-checkout.service.ts': {
    reason: BOOKING_MONEY,
    checks: { 'billing.view': 1 },
  },
  'modules/booking/booking-holds.service.ts': {
    reason: BOOKING_MONEY,
    checks: { 'billing.operate': 7 },
  },
  'modules/booking/booking-slots.service.ts': {
    reason: BOOKING_MONEY,
    checks: { 'billing.view': 2 },
  },
  'modules/booking/class-offers.service.ts': {
    reason: BOOKING_MONEY,
    checks: { 'billing.view': 1, 'billing.operate': 3 },
  },
  'modules/booking/classroom-activation.service.ts': {
    reason: BOOKING_MONEY,
    checks: { 'billing.view': 2, 'billing.operate': 1 },
  },
  'modules/booking/enrollment-changes.service.ts': {
    reason: BOOKING_MONEY,
    checks: { 'billing.view': 1, 'billing.operate': 1 },
  },
  'modules/booking/extra-lessons.service.ts': {
    reason: BOOKING_MONEY,
    checks: { 'billing.operate': 2 },
  },
  'modules/booking/grade-changes.service.ts': {
    reason: BOOKING_MONEY,
    checks: { 'billing.operate': 1 },
  },
  'modules/booking/lesson-changes.service.ts': {
    reason: BOOKING_MONEY,
    checks: { 'billing.operate': 3 },
  },
  'modules/booking/lesson-proposals.service.ts': {
    reason: BOOKING_MONEY,
    checks: { 'billing.view': 1, 'billing.operate': 3 },
  },
  'modules/booking/session-attendance.service.ts': {
    reason: `${BOOKING_MONEY} The session itself checks classrooms.attendance on its classroom.`,
    checks: { 'billing.operate': 2 },
  },
  'modules/booking/staff-sessions.service.ts': {
    reason: `${BOOKING_MONEY} "Can cancel" matches the role-only cancel in lesson-changes.`,
    checks: { 'billing.operate': 1 },
  },
  'modules/booking/tutor-invites.service.ts': {
    reason: ROLE_FAST_PATH,
    checks: { 'users.view': 1 },
  },
  'modules/fx/fx.controller.ts': {
    reason: ACADEMY_MONEY,
    checks: { 'billing.view': 1 },
  },
  'modules/gifts/gifts.service.ts': {
    reason: ACADEMY_MONEY,
    checks: { 'billing.view': 2 },
  },
  'modules/messages/messages.service.ts': {
    reason:
      'A support message outside any request has no record to check; one in a request uses mayAnswerSupportRequest.',
    checks: { 'support.answer': 1 },
  },
  'modules/staff-assignments/default-family-lead.service.ts': {
    reason: ACADEMY_SETTING,
    checks: { 'users.view': 2 },
  },
  'modules/staff-assignments/staff-work.service.ts': {
    reason: `Another staff member's page: staff are in no team's scope. ${ROLE_FAST_PATH}`,
    checks: { 'users.view': 1, 'support.answer': 1 },
  },
  'modules/staff-teams/staff-teams.service.ts': {
    reason: `${ACADEMY_SETTING} Making and staffing teams is academy-wide (§5).`,
    checks: { 'classrooms.view': 5 },
  },
  'modules/support/support.service.ts': {
    reason: ROLE_FAST_PATH,
    checks: { 'users.view': 1, 'support.answer': 1 },
  },
  'modules/tutor-options/tutor-options.service.ts': {
    reason: `${ROLE_FAST_PATH} The academy's defaults stay with the role.`,
    checks: { 'users.view': 1 },
  },
};

const SRC = join(__dirname, '../..');
const TEAM_KEYS = new Set<string>(STAFF_TEAM_ACTIVE_PERMISSION_KEYS);
// Where the checks themselves are defined.
const SKIPPED = new Set(['modules/billing/require-billing-staff.ts']);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') ? [path] : [];
  });
}

/** The text between a call's parentheses, from just after the opening one. */
function callArguments(source: string, from: number): string {
  let depth = 1;
  let index = from;
  while (depth && index < source.length) {
    const char = source[index];
    if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    index += 1;
  }
  return source.slice(from, index - 1);
}

function topLevelArguments(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if ('([{'.includes(char)) depth += 1;
    else if (')]}'.includes(char)) depth -= 1;
    else if (char === ',' && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** The role-only checks of team permissions in one file: key → how many. */
function roleOnlyTeamChecks(source: string): Map<TeamKey, number> {
  const found = new Map<TeamKey, number>();
  const call =
    /\b(requireOrgPermission|requireBillingStaff)\s*\(|\.permissions\.includes\s*\(/g;
  for (const match of source.matchAll(call)) {
    const args = topLevelArguments(callArguments(source, match.index! + match[0].length));
    // With a fourth argument, requireBillingStaff checks against that family or tutor.
    if (match[1] === 'requireBillingStaff' && args.length !== 3) continue;
    for (const arg of args) {
      const key = /^'([a-z.]+)'$/.exec(arg)?.[1];
      if (key && TEAM_KEYS.has(key)) {
        found.set(key as TeamKey, (found.get(key as TeamKey) ?? 0) + 1);
      }
    }
  }
  return found;
}

function inventory(): Record<string, Partial<Record<TeamKey, number>>> {
  const result: Record<string, Partial<Record<TeamKey, number>>> = {};
  for (const path of sourceFiles(SRC)) {
    const file = relative(SRC, path).split('\\').join('/');
    if (file.startsWith('lib/auth/') || SKIPPED.has(file)) continue;
    const checks = roleOnlyTeamChecks(readFileSync(path, 'utf8'));
    if (checks.size) result[file] = Object.fromEntries(checks);
  }
  return result;
}

describe('team permissions are checked against a record (ADR-037)', () => {
  it('finds role-only checks in the shapes the API writes them', () => {
    const found = roleOnlyTeamChecks(`
      await requireOrgPermission(authUserId, orgId, 'users.view');
      await requireBillingStaff(authUserId, orgId, 'billing.view');
      await requireBillingStaff(authUserId, orgId, 'billing.view', { familyId });
      if (access.permissions.includes('classrooms.view')) {}
      if (access.permissions.includes('staff.assign')) {}
      await requireOrgPermissionOn(authUserId, orgId, 'users.view', { accountId });`);
    expect(Object.fromEntries(found)).toEqual({
      'users.view': 1,
      'billing.view': 1,
      'classrooms.view': 1,
    });
  });

  it('lists every role-only check of a team permission, with its reason', () => {
    const expected = Object.fromEntries(
      Object.entries(ROLE_ONLY).map(([file, entry]) => [file, entry.checks]),
    );
    // A difference means a check was added (check it against the record, or list it here
    // with why it is role-only) or removed (lower or drop its entry).
    expect(inventory()).toEqual(expected);
  });

  it('gives each listed file a reason', () => {
    for (const entry of Object.values(ROLE_ONLY)) {
      expect(entry.reason.length).toBeGreaterThan(20);
    }
  });
});
