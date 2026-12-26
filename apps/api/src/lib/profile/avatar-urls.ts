import type { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

const AVATAR_BUCKET = 'public-avatars';
const AVATAR_SIGNED_URL_TTL = 60 * 60;

export type AvatarSourceRow = {
  id: string;
  avatar_source: string | null;
  avatar_url: string | null;
};

/**
 * The storage path to sign for an uploaded avatar, or the URL to use as is.
 * Older mobile builds saved the private bucket's `/object/public/` URL.
 */
export function avatarTarget(
  profile: Pick<AvatarSourceRow, 'avatar_source' | 'avatar_url'>,
): { kind: 'url'; url: string | null } | { kind: 'sign'; path: string } {
  const url = profile.avatar_url;
  if (!url) return { kind: 'url', url: null };
  const marker = `/storage/v1/object/public/${AVATAR_BUCKET}/`;
  const index = url.indexOf(marker);
  const path =
    index !== -1 && /^https?:\/\//i.test(url)
      ? decodeURIComponent(url.slice(index + marker.length).split('?')[0]!)
      : url;
  if (/^https?:\/\//i.test(path)) return { kind: 'url', url: path };
  if (profile.avatar_source !== 'upload') return { kind: 'url', url: path };
  return { kind: 'sign', path };
}

/** Display URLs for each profile's avatar, signing every upload in one request. */
export async function resolveAvatarUrls(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  profiles: readonly AvatarSourceRow[],
): Promise<Map<string, string | null>> {
  const urls = new Map<string, string | null>();
  const toSign: { id: string; path: string }[] = [];
  for (const profile of profiles) {
    const target = avatarTarget(profile);
    if (target.kind === 'url') urls.set(profile.id, target.url);
    else toSign.push({ id: profile.id, path: target.path });
  }
  if (!toSign.length) return urls;

  const { data } = await supabase.storage.from(AVATAR_BUCKET).createSignedUrls(
    toSign.map((item) => item.path),
    AVATAR_SIGNED_URL_TTL,
  );
  const signedByPath = new Map(
    (data ?? [])
      .filter((item) => item.signedUrl && item.path)
      .map((item) => [item.path as string, item.signedUrl]),
  );
  for (const { id, path } of toSign) urls.set(id, signedByPath.get(path) ?? null);
  return urls;
}
