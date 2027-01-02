import type { SupabaseClient } from '@supabase/supabase-js';
import {
  inStaffListView,
  isStaffListView,
  type StaffAssignmentSummaryVM,
  type StaffAssignmentTargetKind,
} from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { staffAssignmentsApi } from '@iconicedu/web/lib/api/staff-assignments';

/**
 * Adds who leads each family or classroom to an admin list, and keeps only the rows of a
 * staff view. `staff` is the list's `?staff=`: `all`, a view, or null while dedicated staff
 * is off, when nothing is asked for.
 */
export async function withStaffSummaries<
  Row extends { staff?: StaffAssignmentSummaryVM | null },
>(
  supabase: SupabaseClient,
  orgId: string,
  kind: StaffAssignmentTargetKind,
  staff: string | null,
  rows: Row[],
  idOf: (row: Row) => string,
): Promise<Row[]> {
  if (!staff) return rows;
  let summaries: Map<string, StaffAssignmentSummaryVM>;
  try {
    const { targets } = await staffAssignmentsApi.summary(
      createApiClient(supabase),
      orgId,
      kind,
    );
    summaries = new Map(targets.map((target) => [target.targetId, target]));
  } catch (error) {
    // The full list is still useful without its leads; a staff view would be wrong.
    if (isStaffListView(staff)) throw error;
    return rows;
  }
  return rows
    .map((row) => ({ ...row, staff: summaries.get(idOf(row)) ?? null }))
    .filter((row) => !isStaffListView(staff) || inStaffListView(row.staff, staff));
}
