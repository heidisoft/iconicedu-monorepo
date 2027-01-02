import { Logger } from '@nestjs/common';
import { addOnEnabled } from '@iconicedu/api/lib/org/add-ons';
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
    await tellNewLead(supabase, orgId, familyId, data);
  } catch (error) {
    logger.error(
      `Could not finish giving new family ${familyId} its lead`,
      error instanceof Error ? error.stack : undefined,
    );
  }
}

/** Tells a new family's lead, and the parent, about the assignment the database just made. */
async function tellNewLead(
  supabase: SupabaseServiceClient,
  orgId: string,
  familyId: string,
  rows: unknown,
): Promise<void> {
  const [made] = (rows ?? []) as Array<{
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
 * Gives a new family that still has no lead the member of its home team who leads the fewest
 * families (ADR-036 §12), and tells them both, as the lead for new families would.
 *
 * Never throws: a family left without a lead shows under Needs a lead.
 */
export async function assignFamilyLeadFromTeam(
  supabase: SupabaseServiceClient,
  orgId: string,
  familyId: string,
): Promise<void> {
  try {
    const { data, error } = await supabase.rpc('assign_family_lead_from_team', {
      p_org_id: orgId,
      p_family_id: familyId,
    });
    if (error) throw new Error(error.message);
    await tellNewLead(supabase, orgId, familyId, data);
  } catch (error) {
    logger.error(
      `Could not give new family ${familyId} a lead from its team`,
      error instanceof Error ? error.stack : undefined,
    );
  }
}

/**
 * Everything staffing does when a family is made, in order: the lead for new families
 * (ADR-029), the team for new families (ADR-036 §11), then, when the first gave nobody, a lead
 * from that team (§12). Every place that makes a family calls this, so none can miss a step.
 * Only with the Dedicated staff & teams add-on on (ADR-040 §8).
 */
export async function setUpNewFamilyStaff(
  supabase: SupabaseServiceClient,
  orgId: string,
  familyId: string,
): Promise<void> {
  try {
    if (!(await addOnEnabled(orgId, 'dedicated_staff', supabase))) return;
  } catch (error) {
    logger.error(
      `Could not check the add-ons for new family ${familyId}`,
      error instanceof Error ? error.stack : undefined,
    );
    return;
  }
  await assignDefaultFamilyLead(supabase, orgId, familyId);
  await assignDefaultFamilyTeam(supabase, orgId, familyId);
  await assignFamilyLeadFromTeam(supabase, orgId, familyId);
}
