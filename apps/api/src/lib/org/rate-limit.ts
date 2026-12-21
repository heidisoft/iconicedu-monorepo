import { HttpException, HttpStatus, InternalServerErrorException } from '@nestjs/common';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

/**
 * Limits far above what a person does by hand (ADR-028, TASK-039). Counted by the
 * database's `take_rate_limit`, so they hold however many API instances are running.
 */
export const RATE_LIMITS = {
  'message.send': {
    limit: 30,
    windowSeconds: 60,
    message: 'You’re sending messages very quickly. Wait a minute, then try again.',
  },
  'conversation.start': {
    limit: 20,
    windowSeconds: 24 * 60 * 60,
    message: 'You’ve started a lot of conversations today. Try again tomorrow.',
  },
  /** Staff write to whole classes of families one by one. */
  'conversation.start.staff': {
    limit: 200,
    windowSeconds: 24 * 60 * 60,
    message: 'You’ve started a lot of conversations today. Try again tomorrow.',
  },
  'message.report': {
    limit: 20,
    windowSeconds: 24 * 60 * 60,
    message:
      'You’ve reported a lot of messages today. Contact support if something is still wrong.',
  },
} as const;

export type RateLimitedAction = keyof typeof RATE_LIMITS;

/** Counts one use, and refuses with 429 when the limit is passed. */
export async function enforceRateLimit(
  supabase: Pick<SupabaseServiceClient, 'rpc'>,
  accountId: string,
  action: RateLimitedAction,
): Promise<void> {
  const { limit, windowSeconds, message } = RATE_LIMITS[action];
  const { data, error } = await supabase.rpc('take_rate_limit', {
    p_subject_id: accountId,
    p_action: action,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) throw new InternalServerErrorException(error.message);
  if (data === false) throw new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);
}
