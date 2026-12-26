import { Logger } from '@nestjs/common';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import {
  publishContactChangedNotices,
  publishStaffAssignmentNotices,
} from './staff-assignment-notices';

const logger = new Logger('HomeTeams');

/**
 * Adds a booked classroom to the home teams of its family and its tutor, and gives it the
 * family's lead when it has none, telling the lead (ADR-036 §8). Safe to call again.
 *
 * Never throws: the classroom is made either way, and its staff can be set by hand.
 */
export async function addClassroomToHomeTeams(
  supabase: SupabaseServiceClient,
  input: {
    orgId: string;
    learningSpaceId: string;
    familyId: string;
    tutorProfileId: string;
  },
): Promise<void> {
  try {
    const { data, error } = await supabase.rpc('add_classroom_to_home_teams', {
      p_org_id: input.orgId,
      p_learning_space_id: input.learningSpaceId,
      p_family_id: input.familyId,
      p_tutor_profile_id: input.tutorProfileId,
    });
    if (error) throw new Error(error.message);
    const [made] = (data ?? []) as Array<{
      assignment_id: string;
      staff_profile_id: string;
      target_name: string;
    }>;
    if (!made) return;
    await publishStaffAssignmentNotices(supabase, {
      orgId: input.orgId,
      target: { learningSpaceId: input.learningSpaceId },
      targetName: made.target_name,
      added: [
        {
          assignmentId: made.assignment_id,
          profileId: made.staff_profile_id,
          role: 'lead',
        },
      ],
    });
    await publishContactChangedNotices(supabase, {
      orgId: input.orgId,
      staffProfileId: made.staff_profile_id,
      familyIds: [],
      learningSpaceIds: [input.learningSpaceId],
    });
  } catch (error) {
    logger.error(
      `Could not give booked classroom ${input.learningSpaceId} its home teams`,
      error instanceof Error ? error.stack : undefined,
    );
  }
}
