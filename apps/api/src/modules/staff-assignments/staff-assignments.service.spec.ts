import { BadRequestException } from '@nestjs/common';
import {
  staffAssignmentCopy,
  staffAssignmentPath,
} from '@iconicedu/api/lib/staff-assignments/staff-assignment-notices';
import {
  parseStaffSave,
  parseStaffTarget,
  staffTargetViewPermission,
} from './staff-assignments.service';

import { parseHandover } from './staff-cover.service';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const save = (changes: Record<string, unknown> = {}) =>
  parseStaffSave({
    orgId: id(1),
    familyId: id(2),
    leadProfileId: id(3),
    teamProfileIds: [id(4)],
    version: '',
    ...changes,
  });

describe('staff assignments', () => {
  it('needs exactly one family or classroom', () => {
    expect(parseStaffTarget({ familyId: id(2) })).toEqual({ familyId: id(2) });
    expect(parseStaffTarget({ learningSpaceId: id(2) })).toEqual({
      learningSpaceId: id(2),
    });
    for (const input of [
      {},
      { familyId: id(2), learningSpaceId: id(2) },
      { familyId: 'x' },
    ]) {
      expect(() => parseStaffTarget(input)).toThrow(BadRequestException);
    }
  });

  it('reads who should look after it', () => {
    expect(save({ teamProfileIds: [id(4), id(5), id(4)] })).toEqual({
      orgId: id(1),
      familyId: id(2),
      leadProfileId: id(3),
      teamProfileIds: [id(4), id(5)],
      version: '',
    });
    expect(save({ leadProfileId: null, teamProfileIds: [] }).leadProfileId).toBeNull();
  });

  it.each([
    ['no lead given, which is not the same as none', { leadProfileId: undefined }],
    ['the lead on the team too', { teamProfileIds: [id(3)] }],
    ['no team', { teamProfileIds: undefined }],
    ['a team of too many', { teamProfileIds: Array(21).fill(id(4)) }],
    ['no version', { version: undefined }],
    ['a version that is not ids', { version: 'latest' }],
    ['no organization', { orgId: undefined }],
  ])('refuses %s', (_, changes) => {
    expect(() => save(changes)).toThrow(BadRequestException);
  });

  it('shows who is assigned to people who can open the family or classroom', () => {
    expect(staffTargetViewPermission({ familyId: id(2) })).toBe('users.view');
    expect(staffTargetViewPermission({ learningSpaceId: id(2) })).toBe('classrooms.view');
  });

  it('tells someone what they were given, and leads them to it', () => {
    const lead = { role: 'lead', targetName: 'Rivera family', familyId: id(2) };
    expect(staffAssignmentCopy(lead).title).toBe(
      'You are now the lead for Rivera family',
    );
    expect(staffAssignmentPath(lead)).toBe('/admin/users/families');
    const team = { role: 'team', learningSpaceId: id(3) };
    expect(staffAssignmentCopy(team).title).toBe(
      'You are now on the team for a classroom',
    );
    expect(staffAssignmentPath(team)).toBe(`/admin/classrooms/${id(3)}`);
  });

  it('says in one notice what a handover brought', () => {
    const notice = (moved: Record<string, number>) => {
      const payload = {
        handover: { families: 0, classrooms: 0, requests: 0, ...moved },
      };
      return [staffAssignmentCopy(payload).summary, staffAssignmentPath(payload)];
    };
    expect(notice({ families: 12, classrooms: 1, requests: 4 })).toEqual([
      'Now yours: 12 families, 1 classroom and 4 open support requests.',
      '/admin/users/families/mine',
    ]);
    expect(notice({ classrooms: 2 })).toEqual([
      'Now yours: 2 classrooms.',
      '/admin/classrooms/mine',
    ]);
    expect(notice({ requests: 1 })).toEqual([
      'Now yours: 1 open support request.',
      '/admin/support?view=mine',
    ]);
  });

  it('refuses a handover of nothing, or of things that are not ids', () => {
    const body = { orgId: id(1), accountId: id(2), toProfileId: id(3) };
    const good = { ...body, assignmentIds: [id(4), id(4)], requestIds: [] };
    expect(parseHandover(good)).toEqual({ ...good, assignmentIds: [id(4)] });
    for (const changes of [
      { assignmentIds: [] },
      { assignmentIds: ['x'] },
      { requestIds: undefined },
      { toProfileId: undefined },
    ]) {
      expect(() => parseHandover({ ...good, ...changes })).toThrow(BadRequestException);
    }
  });
});
