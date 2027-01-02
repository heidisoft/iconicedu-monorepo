import { GROUP_MESSAGE_MAX_PEOPLE } from '@iconicedu/shared-types';

export type GroupPerson = {
  profileId: string;
  accountId: string | null;
  kind: string;
  name: string;
};

/** What the rules are decided from, loaded once for everyone involved. */
export type GroupFacts = {
  /** Staff may bring families together and skip the class check. */
  startedByStaff: boolean;
  /** The organization's rule for students, off when they can't use direct messages. */
  studentsMayMessage: boolean;
  /** Guardian and child accounts, for everyone involved and the children's guardians. */
  familyLinks: Array<{ guardianAccountId: string; childAccountId: string }>;
  /** Guardians who can take part, by account. */
  guardians: Map<string, GroupPerson>;
  /** Who each tutor teaches, by the tutor's profile. */
  taughtBy: Map<string, Set<string>>;
};

export type GroupPlan =
  | { problem: string }
  | { problem: null; people: GroupPerson[]; addedGuardians: GroupPerson[] };

const isFamily = (person: GroupPerson) =>
  person.kind === 'guardian' || person.kind === 'child';

/** How many separate families these people belong to. Separated parents share a child. */
function countFamilies(people: GroupPerson[], links: GroupFacts['familyLinks']): number {
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    const up = parent.get(id);
    return up === undefined || up === id ? id : find(up);
  };
  for (const { guardianAccountId, childAccountId } of links) {
    parent.set(find(guardianAccountId), find(childAccountId));
  }
  return new Set(
    people.filter(isFamily).map((person) => find(person.accountId ?? person.profileId)),
  ).size;
}

/**
 * Who a group would hold, or why it can't be started (ADR-028 §6). Whether each new
 * person may be messaged by whoever adds them is checked separately.
 */
export function planGroup(chosen: GroupPerson[], facts: GroupFacts): GroupPlan {
  const people = new Map(chosen.map((person) => [person.profileId, person]));
  const addedGuardians: GroupPerson[] = [];

  for (const student of chosen.filter((person) => person.kind === 'child')) {
    if (!facts.startedByStaff && !facts.studentsMayMessage) {
      return { problem: 'Students can’t be in messages at this academy.' };
    }
    const guardianAccounts = facts.familyLinks
      .filter((link) => link.childAccountId === student.accountId)
      .map((link) => link.guardianAccountId);
    const accompanied = [...people.values()].some(
      (person) =>
        person.kind === 'guardian' &&
        person.accountId !== null &&
        guardianAccounts.includes(person.accountId),
    );
    if (accompanied) continue;
    const guardian = guardianAccounts
      .map((accountId) => facts.guardians.get(accountId))
      .find((person) => person !== undefined);
    if (!guardian) {
      return {
        problem: `${student.name} can only join with a parent, and no parent has an active account.`,
      };
    }
    people.set(guardian.profileId, guardian);
    addedGuardians.push(guardian);
  }

  const all = [...people.values()];
  if (!facts.startedByStaff) {
    if (countFamilies(all, facts.familyLinks) > 1) {
      return {
        problem:
          'A group can hold one family. Ask the academy to bring families together.',
      };
    }
    const family = all.filter(isFamily);
    const stranger = all.find(
      (person) =>
        person.kind === 'educator' &&
        family.length > 0 &&
        !family.some((member) =>
          facts.taughtBy.get(person.profileId)?.has(member.profileId),
        ),
    );
    if (stranger) {
      return { problem: `${stranger.name} doesn’t teach a class with this family.` };
    }
  }
  if (all.length > GROUP_MESSAGE_MAX_PEOPLE) {
    return {
      problem: `A group can hold ${GROUP_MESSAGE_MAX_PEOPLE} people. Ask the academy for a private channel.`,
    };
  }
  return { problem: null, people: all, addedGuardians };
}
