/**
 * Staff teams (ADR-036): named groups of staff that look after classrooms. A
 * team's members count as each of its classrooms' team; the classroom keeps its
 * own lead (ADR-029). Being on a team gives no access.
 */

export const STAFF_TEAM_NAME_MAX = 80;
export const STAFF_TEAM_DESCRIPTION_MAX = 500;
export const STAFF_TEAM_MEMBERS_MAX = 50;
export const STAFF_TEAM_CLASSROOMS_MAX = 200;

export type StaffTeamMemberVM = {
  profileId: string;
  displayName: string;
  avatarUrl: string | null;
  /** Still an owner, admin or staff member who can be assigned work. */
  active: boolean;
};

export type StaffTeamClassroomVM = {
  learningSpaceId: string;
  title: string;
  subject: string | null;
};

export type StaffTeamVM = {
  id: string;
  name: string;
  description: string | null;
  members: StaffTeamMemberVM[];
  classrooms: StaffTeamClassroomVM[];
  /** Sent back when saving, so a save made from an old view is refused. */
  version: string;
};

/** `GET /staff-teams?orgId=` */
export type StaffTeamsResponse = {
  /** Active teams, by name. */
  teams: StaffTeamVM[];
  /** Holds `staff.assign`: may create, change and archive teams. */
  canManage: boolean;
  /** Classrooms a team can be given; null unless the reader can manage teams. */
  classroomOptions: StaffTeamClassroomVM[] | null;
};

/**
 * `POST /staff-teams` (no `version`) and `PUT /staff-teams/:teamId`. Members
 * and classrooms are the whole new lists.
 */
export type StaffTeamSavePayload = {
  orgId: string;
  name: string;
  description: string | null;
  memberProfileIds: string[];
  learningSpaceIds: string[];
  version?: string;
};

/** A team on a classroom's Dedicated staff tab. */
export type ClassroomStaffTeamVM = {
  id: string;
  name: string;
  memberCount: number;
};
