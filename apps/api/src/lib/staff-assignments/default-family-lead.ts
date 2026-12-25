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

/**
 * Puts a new family on the team its organization chose for new families, as its home team
 * (ADR-036 §11), so its first booking's classroom joins the team too. The database ignores a
 * family that isn't new or has had a home team, so it is safe to call again. Being added
 * sends no notice, as with any team change.
 *
 * Never throws: the family is made either way, and staff can add it to a team by hand.
 */
export async function assignDefaultFamilyTeam(
  supabase: SupabaseServiceClient,
  orgId: string,
  familyId: string,
): Promise<void> {
  try {
    const { error } = await supabase.rpc('assign_default_family_team', {
      p_org_id: orgId,
      p_family_id: familyId,
    });
    if (error) throw new Error(error.message);
  } catch (error) {
    logger.error(
      `Could not put new family ${familyId} on the team for new families`,
      error instanceof Error ? error.stack : undefined,
    );
  }
}

/**
 * Everything staffing does when a family is made: its lead (ADR-029) and its home team
 * (ADR-036 §11). Every place that makes a family calls this, so none can miss a step.
 */
export async function setUpNewFamilyStaff(
  supabase: SupabaseServiceClient,
  orgId: string,
  familyId: string,
): Promise<void> {
  await assignDefaultFamilyLead(supabase, orgId, familyId);
  await assignDefaultFamilyTeam(supabase, orgId, familyId);
}
