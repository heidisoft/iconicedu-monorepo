import { ForbiddenException } from '@nestjs/common';
import { readBookingLearnerContext } from './booking-learner-context';

const scope = { orgId: 'org-a', authUserId: 'guardian-a', learnerProfileId: 'child-a' };

describe('readBookingLearnerContext', () => {
  it('uses the stored grade and returns only billing-eligible family choices', async () => {
    const $queryRaw = jest.fn().mockResolvedValue([
      { guardianAccountId: 'account-a', familyId: 'family-a', gradeId: 'grade-6' },
      { guardianAccountId: 'account-a', familyId: 'family-b', gradeId: 'grade-6' },
    ]);
    await expect(readBookingLearnerContext({ $queryRaw }, scope)).resolves.toEqual({
      status: 'ready',
      gradeId: 'grade-6',
      billingFamilyIds: ['family-a', 'family-b'],
      guardianAccountId: 'account-a',
    });
    const [query, ...params] = $queryRaw.mock.calls[0];
    expect(params).toEqual(['org-a', 'guardian-a', 'child-a']);
    expect(query.join('')).toContain("'billing' = any(link.permissions_scope)");
    expect(query.join('')).toContain('learner.id = link.child_account_id');
  });

  it('only lets an account with a guardian profile book, never the learner itself', async () => {
    const $queryRaw = jest.fn().mockResolvedValue([]);
    await expect(readBookingLearnerContext({ $queryRaw }, scope)).rejects.toThrow(
      ForbiddenException,
    );
    const sql = $queryRaw.mock.calls[0][0].join('');
    expect(sql).toContain("guardian_profile.kind = 'guardian'");
    expect(sql).toContain('learner.id <> guardian.id');
  });

  it('prompts for a missing grade after authorizing the learner', async () => {
    const $queryRaw = jest
      .fn()
      .mockResolvedValue([
        { guardianAccountId: 'account-a', familyId: 'family-a', gradeId: null },
      ]);
    await expect(readBookingLearnerContext({ $queryRaw }, scope)).resolves.toEqual({
      status: 'grade_required',
      billingFamilyIds: ['family-a'],
      guardianAccountId: 'account-a',
    });
  });

  it('does not disclose grade or family membership when no eligible link exists', async () => {
    const $queryRaw = jest.fn().mockResolvedValue([]);
    await expect(readBookingLearnerContext({ $queryRaw }, scope)).rejects.toThrow(
      ForbiddenException,
    );
  });
});
