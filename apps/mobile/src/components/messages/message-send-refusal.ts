import { ApiError } from '@/lib/api/http-client';

/**
 * The reason the API refused a send that cannot succeed on retry (for example
 * a private audience the safeguarding rules do not allow), or null for
 * ordinary failures that should stay retryable.
 */
export function getMessageSendRefusal(error: unknown): string | null {
  return error instanceof ApiError && error.status === 403 ? error.message : null;
}

/**
 * The post is with a moderator, who shows it to everyone once approved (ADR-028 §10).
 * Nothing failed, so the text is cleared like a sent message.
 */
export function isHeldPost(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 403 &&
    (error.body as { reason?: unknown } | undefined)?.reason === 'held'
  );
}

export const HELD_POST_TITLE = 'Waiting for a moderator';
