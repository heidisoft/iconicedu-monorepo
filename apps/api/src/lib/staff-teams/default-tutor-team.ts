import { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';

const logger = new Logger('DefaultTutorTeam');

/**
 * Puts a tutor who has just signed up on the team their organization chose for new tutors,
 * as their home team (ADR-036 §13): their support questions go to it from the start, and
 * their first booking's classroom joins it. The database ignores a tutor who signed up
 * before the choice or has had a home team, so it is safe to call again. Sends no notice,
 * as with any team change.
 *
 * Never throws: the tutor signs up either way, and staff can add them to a team by hand.
 */
export async function assignDefaultTutorTeam(
  supabase: SupabaseClient,
  orgId: string,
  tutorProfileId: string,
): Promise<void> {
  try {
    const { error } = await supabase.rpc('assign_default_tutor_team', {
      p_org_id: orgId,
      p_tutor_profile_id: tutorProfileId,
    });
    if (error) throw new Error(error.message);
  } catch (error) {
    logger.error(
      `Could not put new tutor ${tutorProfileId} on the team for new tutors`,
      error instanceof Error ? error.stack : undefined,
    );
  }
}
