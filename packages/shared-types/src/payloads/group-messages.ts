/** Group messages (ADR-028 §6): a few people around one family, started from a chat. */

/** Beyond this, staff make a private channel instead. */
export const GROUP_MESSAGE_MAX_PEOPLE = 9;

export type GroupMessagePersonVM = {
  profileId: string;
  name: string;
  kind: 'guardian' | 'educator' | 'child' | 'staff';
};

/** Someone who could be added, and why not when they can't. */
export type GroupMessageCandidateVM = GroupMessagePersonVM & {
  /** Said beside their name; null when they can be added. */
  problem: string | null;
  /** Parents who join with a student, because a student is never in a group alone. */
  alsoAdds: string[];
};

export type GroupMessageOptionsVM = {
  /** People already in the conversation, the viewer included. */
  members: GroupMessagePersonVM[];
  candidates: GroupMessageCandidateVM[];
};

export type GroupMessageResultVM = {
  channelId: string;
  /** False when these people already had a group, which is opened instead. */
  created: boolean;
  /** Parents added because a student is in the group. */
  addedGuardians: string[];
};

export type GroupMessageOriginVM = {
  /**
   * The other people in the conversation this group was started from. Null for anyone
   * who wasn't in it.
   */
  startedFrom: string[] | null;
};
