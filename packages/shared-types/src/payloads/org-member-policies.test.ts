import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ORG_MEMBER_POLICIES,
  normalizeOrgMemberPolicies,
  selfSignupRoles,
} from './org-member-policies';

describe('normalizeOrgMemberPolicies', () => {
  it('fills anything missing with the defaults', () => {
    expect(normalizeOrgMemberPolicies(null)).toEqual(DEFAULT_ORG_MEMBER_POLICIES);
    expect(DEFAULT_ORG_MEMBER_POLICIES.signup).toEqual({
      parents: 'open',
      tutors: 'approval',
      staff: 'access_code',
    });
    expect(DEFAULT_ORG_MEMBER_POLICIES.messaging.studentDirectMessages).toBe(
      'tutors_and_family',
    );
  });

  it('keeps known values and drops unknown ones', () => {
    expect(
      normalizeOrgMemberPolicies({
        signup: { parents: 'closed', tutors: 'open', staff: 'invite_only' },
        messaging: {
          studentDirectMessages: 'none',
          studentAttachments: 'no',
          deletedMessageRetentionDays: 90,
          familyContact: 'direct',
        },
      }),
    ).toEqual({
      // Tutors can never sign up without approval or an invitation.
      signup: { parents: 'closed', tutors: 'approval', staff: 'invite_only' },
      messaging: {
        tutorDirectMessages: true,
        studentDirectMessages: 'none',
        studentAttachments: true,
        deletedMessageRetentionDays: 90,
        familyContact: 'direct',
      },
    });
    expect(
      normalizeOrgMemberPolicies({ messaging: { familyContact: 'open' } }).messaging
        .familyContact,
    ).toBe('support');
    expect(
      normalizeOrgMemberPolicies({ messaging: { familyContact: 'hidden' } }).messaging
        .familyContact,
    ).toBe('hidden');
    // Keeping messages for ever, or for no time at all, isn't on offer.
    for (const days of [0, 9999, '30'])
      expect(
        normalizeOrgMemberPolicies({ messaging: { deletedMessageRetentionDays: days } })
          .messaging.deletedMessageRetentionDays,
      ).toBe(30);
  });
});

describe('selfSignupRoles', () => {
  it('offers only the roles people may still sign up as themselves', () => {
    expect(selfSignupRoles(DEFAULT_ORG_MEMBER_POLICIES.signup)).toEqual([
      'parent',
      'educator',
      'staff',
    ]);
    expect(
      selfSignupRoles({ parents: 'invite_only', tutors: 'closed', staff: 'invite_only' }),
    ).toEqual([]);
  });
});
