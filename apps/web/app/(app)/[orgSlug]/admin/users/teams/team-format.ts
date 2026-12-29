import type { StaffTeamVM } from '@iconicedu/shared-types';

// Not a 'use client' file: server components call these too.

/** The Teams list. */
export const teamsHref = (orgSlug: string) => `/${orgSlug}/admin/users/teams`;
/** A team's own page, where it is edited. */
export const teamHref = (orgSlug: string, teamId: string) =>
  `${teamsHref(orgSlug)}/${encodeURIComponent(teamId)}`;
/** The page that creates a team. */
export const newTeamHref = (orgSlug: string) => `${teamsHref(orgSlug)}/new`;

export const errorText = (error: unknown) =>
  error instanceof Error && error.message
    ? error.message
    : 'Something went wrong. Try again.';

export const people = (count: number) => `${count} ${count === 1 ? 'person' : 'people'}`;
export const classes = (count: number) =>
  `${count} ${count === 1 ? 'classroom' : 'classrooms'}`;
const familiesOf = (count: number) => `${count} ${count === 1 ? 'family' : 'families'}`;
const tutorsOf = (count: number) => `${count} ${count === 1 ? 'tutor' : 'tutors'}`;

/** What a team looks after, leaving out families and tutors when it has none. */
export const lookAfterSummary = (team: StaffTeamVM) =>
  [
    classes(team.classrooms.length),
    team.families.length ? familiesOf(team.families.length) : null,
    team.tutors.length ? tutorsOf(team.tutors.length) : null,
  ]
    .filter(Boolean)
    .join(' · ');
