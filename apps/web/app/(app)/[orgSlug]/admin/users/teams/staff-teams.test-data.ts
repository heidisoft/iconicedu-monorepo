import type { StaffCandidateVM, StaffTeamsResponse } from '@iconicedu/shared-types';

/** Test data for the Teams pages' tests. */
export const candidate = (profileId: string, displayName: string): StaffCandidateVM => ({
  accountId: `a-${profileId}`,
  profileId,
  displayName,
  avatarUrl: null,
  permissions: [],
  familiesLed: 0,
  awayUntil: null,
});

/** One team, Maths support (Sam; Algebra), and the options a manager is offered. */
export const teamsData = (): StaffTeamsResponse => ({
  canManage: true,
  canAssign: true,
  grantablePermissions: ['classrooms.view', 'classrooms.schedule', 'users.view'],
  teams: [
    {
      id: 't1',
      name: 'Maths support',
      description: 'Covers maths classes',
      members: [{ profileId: 'sam', displayName: 'Sam', avatarUrl: null, active: true }],
      classrooms: [{ learningSpaceId: 'algebra', title: 'Algebra', subject: 'Math' }],
      families: [],
      tutors: [],
      kind: 'custom',
      permissions: [],
      version: 'v1',
    },
  ],
  classroomOptions: [
    { learningSpaceId: 'algebra', title: 'Algebra', subject: 'Math' },
    { learningSpaceId: 'physics', title: 'Physics', subject: null },
  ],
  familyOptions: [
    { familyId: 'okafor', name: 'Okafor family', classroomIds: ['physics'] },
    { familyId: 'lee', name: 'Lee family', classroomIds: [] },
  ],
  tutorOptions: [
    { profileId: 'tia', displayName: 'Tia', avatarUrl: null, classroomIds: ['algebra'] },
  ],
  routing: [
    { category: 'general', teamId: null, keptToTeam: false },
    { category: 'billing', teamId: null, keptToTeam: false },
    { category: 'tutor_pay', teamId: null, keptToTeam: false },
  ],
  newFamilyTeamId: null,
  newTutorTeamId: null,
});
