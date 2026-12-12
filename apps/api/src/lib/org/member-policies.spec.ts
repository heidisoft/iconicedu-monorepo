import { DEFAULT_ORG_MEMBER_POLICIES } from '@iconicedu/shared-types';
import { decideSelfSignup } from './member-policies';

const rules = (overrides: Partial<typeof DEFAULT_ORG_MEMBER_POLICIES.signup>) => ({
  ...DEFAULT_ORG_MEMBER_POLICIES.signup,
  ...overrides,
});
const none = { hasParentInvitation: false, staffAccessGranted: false };

describe('decideSelfSignup', () => {
  it('keeps the old behaviour by default', () => {
    const signup = DEFAULT_ORG_MEMBER_POLICIES.signup;
    expect(decideSelfSignup(signup, 'parent', none)).toEqual({
      allowed: true,
      roleStatus: 'active',
    });
    expect(decideSelfSignup(signup, 'educator', none)).toEqual({
      allowed: true,
      roleStatus: 'pending',
    });
    expect(decideSelfSignup(signup, 'staff', none)).toMatchObject({ allowed: false });
    expect(
      decideSelfSignup(signup, 'staff', { ...none, staffAccessGranted: true }),
    ).toEqual({ allowed: true, roleStatus: 'active' });
  });

  it('holds parents for approval unless another family invited them', () => {
    const signup = rules({ parents: 'approval' });
    expect(decideSelfSignup(signup, 'parent', none)).toEqual({
      allowed: true,
      roleStatus: 'pending',
    });
    expect(
      decideSelfSignup(signup, 'parent', { ...none, hasParentInvitation: true }),
    ).toEqual({ allowed: true, roleStatus: 'active' });
  });

  it('refuses closed and invite-only roles', () => {
    expect(decideSelfSignup(rules({ parents: 'invite_only' }), 'parent', none)).toEqual({
      allowed: false,
      message: expect.stringContaining('only adds parents by invitation'),
    });
    expect(
      decideSelfSignup(rules({ parents: 'closed' }), 'parent', {
        ...none,
        hasParentInvitation: true,
      }),
    ).toMatchObject({ allowed: false });
    expect(decideSelfSignup(rules({ tutors: 'closed' }), 'educator', none)).toMatchObject(
      {
        allowed: false,
      },
    );
    // An access code no longer opens staff sign-up once it is invite-only.
    expect(
      decideSelfSignup(rules({ staff: 'invite_only' }), 'staff', {
        ...none,
        staffAccessGranted: true,
      }),
    ).toMatchObject({ allowed: false });
  });
});
