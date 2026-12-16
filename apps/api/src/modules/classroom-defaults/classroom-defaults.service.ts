import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import {
  ORG_PERMISSION_DETAILS,
  classroomDefaultsProblem,
  normalizeClassroomDefaults,
  type ClassroomDefaults,
  type ClassroomDefaultsVM,
  type OrgAccessVM,
} from '@iconicedu/shared-types';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { recordOrgAuditEvent } from '@iconicedu/api/lib/org/audit-log';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

type ClassroomDefaultsRow = {
  live_sessions_enabled: boolean;
  live_session_providers: string[];
  meeting_provider: string | null;
  meeting_mode: string;
  theme_key: string;
  icon_key: string;
  updated_at: string;
};

const COLUMNS =
  'live_sessions_enabled, live_session_providers, meeting_provider, meeting_mode, theme_key, icon_key, updated_at';

/** Reading: anyone who manages classrooms or the organization's settings. */
const READ_PERMISSIONS = ['settings.general', 'classrooms.view'] as const;
/** Changing them is an organization setting. */
const EDIT_PERMISSION = 'settings.general' as const;

function fromRow(row: ClassroomDefaultsRow | null): ClassroomDefaults {
  return normalizeClassroomDefaults(
    row && {
      liveSessionsEnabled: row.live_sessions_enabled,
      liveSessionProviders: row.live_session_providers,
      meetingProvider: row.meeting_provider,
      meetingMode: row.meeting_mode,
      themeKey: row.theme_key,
      iconKey: row.icon_key,
    },
  );
}

/** An organization's classroom defaults, or the platform defaults before any are saved. */
export async function loadClassroomDefaults(
  supabase: ServiceClient,
  orgId: string,
): Promise<{ defaults: ClassroomDefaults; updatedAt: string | null }> {
  const { data, error } = await supabase
    .from('org_classroom_defaults')
    .select(COLUMNS)
    .eq('org_id', orgId)
    .maybeSingle<ClassroomDefaultsRow>();
  if (error) throw new InternalServerErrorException('Could not load classroom defaults');
  return { defaults: fromRow(data), updatedAt: data?.updated_at ?? null };
}

@Injectable()
export class ClassroomDefaultsService {
  async get(authUserId: string, orgId: string): Promise<ClassroomDefaultsVM> {
    const access = await loadOrgAccess(authUserId, orgId);
    if (!READ_PERMISSIONS.some((key) => access.permissions.includes(key))) {
      throw new ForbiddenException(
        `${ORG_PERMISSION_DETAILS['settings.general'].label} or ${ORG_PERMISSION_DETAILS['classrooms.view'].label} permission required`,
      );
    }
    const { defaults, updatedAt } = await loadClassroomDefaults(
      createSupabaseServiceClient(),
      orgId,
    );
    return this.view(orgId, defaults, updatedAt, access);
  }

  /** Replaces the defaults, and records the change in the organization audit log. */
  async update(
    authUserId: string,
    orgId: string,
    input: unknown,
  ): Promise<ClassroomDefaultsVM> {
    const access = await loadOrgAccess(authUserId, orgId);
    if (!access.permissions.includes(EDIT_PERMISSION)) {
      throw new ForbiddenException(
        `${ORG_PERMISSION_DETAILS[EDIT_PERMISSION].label} permission required`,
      );
    }
    const next = normalizeClassroomDefaults(input);
    const problem = classroomDefaultsProblem(next);
    if (problem) throw new BadRequestException(problem);

    const supabase = createSupabaseServiceClient();
    const { defaults: before } = await loadClassroomDefaults(supabase, orgId);
    const now = new Date().toISOString();
    const { error } = await supabase.from('org_classroom_defaults').upsert(
      {
        org_id: orgId,
        live_sessions_enabled: next.liveSessionsEnabled,
        live_session_providers: next.liveSessionProviders,
        meeting_provider: next.meetingProvider,
        meeting_mode: next.meetingMode,
        theme_key: next.themeKey,
        icon_key: next.iconKey,
        updated_by: access.accountId,
        updated_at: now,
      },
      { onConflict: 'org_id' },
    );
    if (error)
      throw new InternalServerErrorException('Could not save classroom defaults');
    await recordOrgAuditEvent(supabase, {
      orgId,
      actorAccountId: access.accountId,
      action: 'classroom_defaults.updated',
      targetType: 'classroom_defaults',
      targetId: orgId,
      details: { before, after: next },
    });
    return this.view(orgId, next, now, access);
  }

  private view(
    orgId: string,
    defaults: ClassroomDefaults,
    updatedAt: string | null,
    access: OrgAccessVM,
  ): ClassroomDefaultsVM {
    return {
      ...defaults,
      orgId,
      updatedAt,
      canEdit: access.permissions.includes(EDIT_PERMISSION),
    };
  }
}
