import type { MyCommunityResponse } from '@iconicedu/shared-types';
import { apiGet, apiPost } from '@/lib/api/http-client';

type Me = { orgId: string; profileId: string };

export function fetchMyCommunity(me: Me): Promise<MyCommunityResponse> {
  return apiGet('/community/me', me);
}

export function withdrawHeldPost(me: Me, postId: string): Promise<void> {
  return apiPost(`/community/held-posts/${encodeURIComponent(postId)}/withdraw`, me);
}

export function answerPublication(
  me: Me,
  publicationId: string,
  agree: boolean,
): Promise<MyCommunityResponse> {
  return apiPost(`/community/publications/${encodeURIComponent(publicationId)}/answer`, {
    ...me,
    agree,
  });
}

export function blockMember(me: Me, blockedProfileId: string): Promise<void> {
  return apiPost('/community/blocks', { ...me, blockedProfileId });
}

export function unblockMember(me: Me, blockedProfileId: string): Promise<void> {
  return apiPost('/community/blocks/remove', { ...me, blockedProfileId });
}
