import { Logger } from '@nestjs/common';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import {
  publishContactChangedNotices,
  publishStaffAssignmentNotices,
} from './staff-assignment-notices';

const logger = new Logger('DefaultFamilyLead');

/**
 * Gives a new family the lead its organization chose for new families, and tells them both
 * (ADR-029). The database ignores a family that isn't new, so it is safe to call again.
 *
 * Never throws: a parent's child is added either way, and a family left without a lead
 * shows under Needs a lead.
 */
export async function assignDefaultFamilyLead(
  supabase: SupabaseServiceClient,
  orgId: string,
  familyId: string,
): Promise<void> {
  try {
    const { data, error } = await supabase.rpc('assign_default_family_lead', {
      p_org_id: orgId,
      p_family_id: familyId,
    });
    if (error) throw new Error(error.message);
    const [made] = (data ?? []) as Array<{
      assignment_id: string;
      staff_profile_id: string;
      target_name: string;
    }>;
    if (!made) return;
    await publishStaffAssignmentNotices(supabase, {
      orgId,
      target: { familyId },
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
      orgId,
      staffProfileId: made.staff_profile_id,
      familyIds: [familyId],
      learningSpaceIds: [],
    });
  } catch (error) {
    logger.error(
      `Could not finish giving new family ${familyId} its lead`,
      error instanceof Error ? error.stack : undefined,
    );
  }
}
