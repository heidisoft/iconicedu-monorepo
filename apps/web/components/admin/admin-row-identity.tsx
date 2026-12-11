/** A participant as the admin lists carry it. */
export type AdminRowParticipant = {
  id: string;
  displayName: string;
  kind?: string | null;
  avatarUrl?: string | null;
  themeKey?: string | null;
};

/**
 * Names for a row's second line: "Maya C", "Maya C & Leo M", or
 * "Maya C, Leo M, Ana P +2" once there are more than `max`.
 */
export function summarizeNames(names: readonly string[], max = 3): string {
  const clean = names.map((name) => name.trim()).filter(Boolean);
  if (clean.length <= 2) return clean.join(' & ');
  if (clean.length <= max) return clean.join(', ');
  return `${clean.slice(0, max).join(', ')} +${clean.length - max}`;
}
