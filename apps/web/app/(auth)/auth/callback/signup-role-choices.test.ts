import { describe, expect, it } from 'vitest';
import { signupRoleChoices, type SignupOptions } from './signup-role-choices';

const options = (overrides: Partial<SignupOptions>): SignupOptions => ({
  roles: ['parent', 'educator', 'staff'],
  parentsNeedApproval: false,
  parentsByInvitation: true,
  ...overrides,
});

describe('signupRoleChoices', () => {
  it('offers every role until the rules load', () => {
    expect(signupRoleChoices(null, { hasParentInvitation: false })).toEqual({});
  });

  it('follows the rules, always keeping students', () => {
    expect(
      signupRoleChoices(options({ roles: ['staff'], parentsByInvitation: false }), {
        hasParentInvitation: false,
      }),
    ).toEqual({ availableRoles: ['student'], parentsNeedApproval: false });
  });

  it('keeps parents for an invited family when parent sign-up is invite-only', () => {
    const inviteOnly = options({ roles: ['educator'] });
    expect(
      signupRoleChoices(inviteOnly, { hasParentInvitation: false }).availableRoles,
    ).toEqual(['student', 'educator']);
    expect(
      signupRoleChoices(inviteOnly, { hasParentInvitation: true }).availableRoles,
    ).toEqual(['parent', 'student', 'educator']);
    expect(
      signupRoleChoices(options({ roles: [], parentsByInvitation: false }), {
        hasParentInvitation: true,
      }).availableRoles,
    ).toEqual(['student']);
  });

  it('says parents wait for approval unless they were invited', () => {
    const approval = options({ parentsNeedApproval: true });
    expect(
      signupRoleChoices(approval, { hasParentInvitation: false }).parentsNeedApproval,
    ).toBe(true);
    expect(
      signupRoleChoices(approval, { hasParentInvitation: true }).parentsNeedApproval,
    ).toBe(false);
  });
});
