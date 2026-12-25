import type { SupportRequestCategory } from './support-requests';

/**
 * Staff teams (ADR-036): named groups of staff that look after classrooms,
 * families and tutors. A team's members count as each of its classrooms' and
 * families' team; the classroom and family keep their own lead (ADR-029). A
 * support category can be sent to a team (§9). Being on a team gives no access.
 */

export const STAFF_TEAM_NAME_MAX = 80;
export const STAFF_TEAM_DESCRIPTION_MAX = 500;
export const STAFF_TEAM_MEMBERS_MAX = 50;
export const STAFF_TEAM_CLASSROOMS_MAX = 200;
export const STAFF_TEAM_FAMILIES_MAX = 500;
export const STAFF_TEAM_TUTORS_MAX = 200;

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

/** A family the team looks after, as its home team (§7). */
export type StaffTeamFamilyVM = {
  familyId: string;
  name: string;
};

/**
 * A family a team can be given, with the classrooms it is in now, so adding it can bring
 * them too (§8).
 */
export type StaffTeamFamilyOptionVM = StaffTeamFamilyVM & { classroomIds: string[] };

/** A tutor the team looks after, as their home team (§7). Never a member. */
export type StaffTeamTutorVM = {
  profileId: string;
  displayName: string;
  avatarUrl: string | null;
};

export type StaffTeamVM = {
  id: string;
  name: string;
  description: string | null;
  members: StaffTeamMemberVM[];
  classrooms: StaffTeamClassroomVM[];
  families: StaffTeamFamilyVM[];
  tutors: StaffTeamTutorVM[];
  /** Sent back when saving, so a save made from an old view is refused. */
  version: string;
};

/** A tutor a team can be given, with the classrooms they teach now (§8). */
export type StaffTeamTutorOptionVM = StaffTeamTutorVM & { classroomIds: string[] };

/** `GET /staff-teams?orgId=` */
export type StaffTeamsResponse = {
  /** Active teams, by name. */
  teams: StaffTeamVM[];
  /** Holds `staff.assign`: may create, change and archive teams. */
  canManage: boolean;
  /** Classrooms a team can be given; null unless the reader can manage teams. */
  classroomOptions: StaffTeamClassroomVM[] | null;
  /** Families and tutors a team can look after; null unless the reader can manage teams. */
  familyOptions: StaffTeamFamilyOptionVM[] | null;
  tutorOptions: StaffTeamTutorOptionVM[] | null;
  /** The team each support category goes to (§9), for every routable category. */
  routing: SupportCategoryRouteVM[];
  /** The team every new family joins as its home team (§11); null when none was chosen. */
  newFamilyTeamId: string | null;
  /** The team every new tutor joins as their home team (§13); null when none was chosen. */
  newTutorTeamId: string | null;
};

/** `GET /staff-teams/tutors/:profileId`: a tutor's home teams (§13). */
export type TutorTeamsResponse = {
  teams: ClassroomStaffTeamVM[];
  /** Every active team, for choosing; null unless the reader holds `staff.assign`. */
  teamOptions: ClassroomStaffTeamVM[] | null;
  canAssign: boolean;
};

/** Every category but Confidential can be sent to a team (§9). */
export type SupportRoutableCategory = Exclude<SupportRequestCategory, 'confidential'>;

export type SupportCategoryRouteVM = {
  category: SupportRoutableCategory;
  /** Null: the family's own staff, as without routing. */
  teamId: string | null;
};

/** `PUT /staff-teams/routing`: the whole new list; a category left out goes nowhere. */
export type SupportRoutingSavePayload = {
  orgId: string;
  routes: SupportCategoryRouteVM[];
};

/**
 * `PUT /staff-teams/new-families` and `PUT /staff-teams/new-tutors`: the team new families
 * (§11) or new tutors (§13) join, or null for none.
 */
export type NewFamilyTeamSavePayload = {
  orgId: string;
  teamId: string | null;
};

/**
 * `POST /staff-teams` (no `version`) and `PUT /staff-teams/:teamId`. Members,
 * classrooms, families and tutors are the whole new lists.
 */
export type StaffTeamSavePayload = {
  orgId: string;
  name: string;
  description: string | null;
  memberProfileIds: string[];
  learningSpaceIds: string[];
  familyIds: string[];
  tutorProfileIds: string[];
  version?: string;
};

/**
 * `PUT /staff-teams/classrooms/:learningSpaceId`, `/families/:familyId` and
 * `/tutors/:profileId`: the whole new list of teams that look after one classroom, family or
 * tutor. `expectedTeamIds` is the list it was changed from, so a save made from an old view
 * is refused.
 */
export type ClassroomTeamsSavePayload = {
  orgId: string;
  teamIds: string[];
  expectedTeamIds: string[];
  /**
   * For a family or tutor: also give the added teams the classrooms they are in now
   * (ADR-036 §13). Needs `classrooms.view`; ignored for a classroom.
   */
  withClassrooms?: boolean;
};

/** A team on a classroom's Dedicated staff tab. */
export type ClassroomStaffTeamVM = {
  id: string;
  name: string;
  memberCount: number;
};
