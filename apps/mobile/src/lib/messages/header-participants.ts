type HeaderParticipant = {
  id?: string | null;
  name: string;
  kind: string;
};

/** Stable key for a participant avatar in a conversation header. */
export function headerParticipantKey(participant: HeaderParticipant) {
  return `${participant.kind}:${participant.id ?? participant.name}`;
}

/** Headers expand the rightmost avatar in their stack by default. */
export function defaultExpandedParticipant<T>(stacked: T[]): T | null {
  return stacked[stacked.length - 1] ?? null;
}
