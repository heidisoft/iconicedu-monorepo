import type { RawMessageRow } from '@iconicedu/shared-types';

/**
 * Enforce profile-targeted message visibility before rows leave the API boundary.
 *
 * `includeRestricted` is set only for staff reviewers: they may read restricted
 * messages they are not part of (read-only; writes stay audience-only).
 *
 * `trustedChannelIds` are channels whose rows row-level security has already decided:
 * support, where the request says who reads a message, not the list saved on it.
 */
export function filterVisibleMessageRows<T extends RawMessageRow>(
  rows: T[],
  currentProfileId = '',
  options: { includeRestricted?: boolean; trustedChannelIds?: ReadonlySet<string> } = {},
): T[] {
  return rows.filter((row) => {
    if (row.visibility_type !== 'specific-users') return true;
    if (!currentProfileId) return false;
    if (options.includeRestricted) return true;
    if (options.trustedChannelIds?.has(row.channel_id)) return true;
    return (row.visibility_user_ids ?? []).includes(currentProfileId);
  });
}

/** The rows the audience filter would drop, by channel: the only ones worth a lookup. */
export function channelsOfHiddenRows(
  rows: RawMessageRow[],
  currentProfileId: string,
  options: { includeRestricted?: boolean } = {},
): string[] {
  if (!currentProfileId || options.includeRestricted) return [];
  const ids = rows
    .filter(
      (row) =>
        row.visibility_type === 'specific-users' &&
        !(row.visibility_user_ids ?? []).includes(currentProfileId),
    )
    .map((row) => row.channel_id);
  return [...new Set(ids)];
}
