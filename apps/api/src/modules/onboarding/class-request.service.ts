import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import {
  CLASS_REQUEST_INTENT_LABELS,
  CLASS_REQUEST_TUTOR_FIELD_MAX_LENGTH,
  OTHER_SUBJECT_OPTION,
  STANDARD_SUBJECT_OPTIONS,
  isClassRequestIntent,
  type ClassRequestIntent,
} from '@iconicedu/shared-types';
import { withInfoPanelDisabled } from '@iconicedu/utils';
import {
  resolveActingProfile,
  type ActingProfile,
} from '@iconicedu/api/lib/actor/resolve-acting-profile';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';
import { MessagesService } from '@iconicedu/api/modules/messages/messages.service';
import { SubjectCatalogService } from '@iconicedu/api/modules/subject-catalog/subject-catalog.service';

const CLASS_REQUEST_CHANNEL_PURPOSE = 'chass-requests';
const STAFF_ROLES = ['owner', 'admin', 'staff'];

export type ClassRequestBody = {
  /** Web: the workspace. Mobile leaves it out and the caller's account decides. */
  orgId?: unknown;
  /** Web: the profile the person is acting as (a parent may view as a child). */
  requesterProfileId?: unknown;
  requestIntent?: unknown;
  studentProfileIds?: unknown;
  subjects?: unknown;
  otherSubject?: unknown;
  learningGoals?: unknown;
  specialRequirements?: unknown;
  preferredTutorName?: unknown;
  tutorReferredBy?: unknown;
};

type ClassRequestInput = {
  orgId: string | null;
  requesterProfileId: string | null;
  requestIntent: ClassRequestIntent;
  studentProfileIds: string[];
  subjects: string[];
  otherSubject: string | null;
  learningGoals: string;
  specialRequirements: string | null;
  preferredTutorName: string | null;
  tutorReferredBy: string | null;
};

type ProfileRow = ActingProfile & { status?: string | null };

const optionalId = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

function parseOptionalTutorField(value: unknown, label: string): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > CLASS_REQUEST_TUTOR_FIELD_MAX_LENGTH) {
    throw new BadRequestException(
      `${label} must be ${CLASS_REQUEST_TUTOR_FIELD_MAX_LENGTH} characters or fewer.`,
    );
  }
  return trimmed;
}

const strings = (value: unknown) =>
  Array.isArray(value)
    ? Array.from(
        new Set(
          value
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.trim())
            .filter(Boolean),
        ),
      )
    : [];

function parseClassRequest(body: ClassRequestBody): ClassRequestInput {
  if (!isClassRequestIntent(body.requestIntent)) {
    throw new BadRequestException('Select a valid class request type.');
  }
  const subjects = strings(body.subjects);
  if (!subjects.length) throw new BadRequestException('Select at least one subject.');
  const otherSubject =
    typeof body.otherSubject === 'string' && body.otherSubject.trim()
      ? body.otherSubject.trim()
      : null;
  if (subjects.includes(OTHER_SUBJECT_OPTION) && !otherSubject) {
    throw new BadRequestException('Enter the custom subject when "Other" is selected.');
  }
  const studentProfileIds = strings(body.studentProfileIds);
  if (!studentProfileIds.length) {
    throw new BadRequestException('Select at least one student.');
  }
  const preferredTutorName = parseOptionalTutorField(
    body.preferredTutorName,
    "The tutor's name",
  );
  // Who referred the tutor only means something when a tutor was named.
  const tutorReferredBy = preferredTutorName
    ? parseOptionalTutorField(body.tutorReferredBy, 'Who referred the tutor')
    : null;
  return {
    orgId: optionalId(body.orgId),
    requesterProfileId: optionalId(body.requesterProfileId),
    requestIntent: body.requestIntent,
    studentProfileIds,
    subjects,
    otherSubject,
    learningGoals:
      typeof body.learningGoals === 'string' ? body.learningGoals.trim() : '',
    specialRequirements:
      typeof body.specialRequirements === 'string' && body.specialRequirements.trim()
        ? body.specialRequirements.trim()
        : null,
    preferredTutorName,
    tutorReferredBy,
  };
}

export function buildClassRequestMessage(input: {
  requesterName: string;
  requestIntent: ClassRequestIntent;
  studentNames: string[];
  subjects: string[];
  otherSubject: string | null;
  learningGoals: string;
  specialRequirements: string | null;
  preferredTutorName: string | null;
  tutorReferredBy: string | null;
}) {
  const subjects = input.subjects.map((subject) =>
    subject === OTHER_SUBJECT_OPTION ? (input.otherSubject ?? subject) : subject,
  );
  return [
    'Class Request',
    '',
    `Requested by: ${input.requesterName}`,
    `Request type: ${CLASS_REQUEST_INTENT_LABELS[input.requestIntent]}`,
    `Student(s): ${input.studentNames.join(', ')}`,
    `Subject(s): ${Array.from(new Set(subjects)).join(', ')}`,
    '',
    input.preferredTutorName
      ? `Requested tutor: ${input.preferredTutorName}`
      : 'Requested tutor: None - please suggest a suitable tutor',
    ...(input.tutorReferredBy ? [`Tutor referred by: ${input.tutorReferredBy}`] : []),
    ...(input.learningGoals ? ['', 'Learning goals:', input.learningGoals] : []),
    '',
    'Special requirements:',
    input.specialRequirements || 'None provided',
  ].join('\n');
}

function check<T>(response: { data: T; error: { message: string } | null }): T {
  if (response.error) throw new InternalServerErrorException(response.error.message);
  return response.data;
}

/**
 * A parent's or student's request for classes, from web or mobile (ADR-038
 * phase 3d). Staff, owners and admins share a private channel with the family,
 * one per requester, and the request is posted through the messages service
 * so it notifies like any other message.
 */
@Injectable()
export class ClassRequestService {
  constructor(
    private readonly messages: MessagesService,
    private readonly subjectCatalog: SubjectCatalogService,
  ) {}

  async submit(authUserId: string, accessToken: string, body: ClassRequestBody) {
    const input = parseClassRequest(body);
    const supabase = createSupabaseServiceClient();
    const account = await this.findAccount(supabase, authUserId, input.orgId);
    const orgId = account.org_id;

    const allowedSubjects = new Set<string>([
      ...STANDARD_SUBJECT_OPTIONS,
      ...(await this.subjectCatalog.options(accessToken, orgId)),
      OTHER_SUBJECT_OPTION,
    ]);
    if (input.subjects.some((subject) => !allowedSubjects.has(subject))) {
      throw new BadRequestException('Invalid subject selection.');
    }

    const { profile: requester } = await resolveActingProfile({
      supabase,
      authUserId,
      orgId,
      profileId: input.requesterProfileId ?? (await this.ownProfileId(supabase, account)),
    });
    if (requester.kind !== 'guardian' && requester.kind !== 'child') {
      throw new ForbiddenException('Only parents and students can request classes.');
    }

    const students = await this.resolveStudents(supabase, {
      orgId,
      accountId: account.id,
      requester,
      studentProfileIds: input.studentProfileIds,
    });
    const staff = await this.listStaffProfileIds(supabase, orgId);

    const requesterName =
      requester.display_name?.trim() ||
      [requester.first_name, requester.last_name].filter(Boolean).join(' ') ||
      'Requester';
    const channelId = await this.ensureChannel(supabase, {
      orgId,
      requesterProfileId: requester.id,
      memberProfileIds: [requester.id, ...staff],
      topic: `Class Requests · ${requesterName}`,
    });

    await this.messages.sendTextMessage(authUserId, accessToken, {
      orgId,
      channelId,
      senderProfileId: requester.id,
      content: buildClassRequestMessage({
        ...input,
        requesterName,
        studentNames: students.map(
          (student) => student.display_name?.trim() || 'Student',
        ),
      }),
    });

    return { success: true, channelId };
  }

  private async findAccount(
    supabase: SupabaseServiceClient,
    authUserId: string,
    orgId: string | null,
  ) {
    let query = supabase
      .from('accounts')
      .select('id, org_id, active_profile_id')
      .eq('auth_user_id', authUserId)
      .is('deleted_at', null);
    if (orgId) query = query.eq('org_id', orgId);
    const rows = check(
      await query
        .order('created_at', { ascending: true })
        .limit(1)
        .returns<
          Array<{ id: string; org_id: string; active_profile_id: string | null }>
        >(),
    );
    const account = rows?.[0];
    if (!account?.org_id) throw new BadRequestException('No account found.');
    return account;
  }

  private async ownProfileId(
    supabase: SupabaseServiceClient,
    account: { id: string; org_id: string; active_profile_id: string | null },
  ) {
    if (account.active_profile_id) return account.active_profile_id;
    const rows = check(
      await supabase
        .from('profiles')
        .select('id')
        .eq('org_id', account.org_id)
        .eq('account_id', account.id)
        .is('deleted_at', null)
        .limit(1)
        .returns<Array<{ id: string }>>(),
    );
    if (!rows?.[0]) throw new BadRequestException('Requester profile not found.');
    return rows[0].id;
  }

  private async resolveStudents(
    supabase: SupabaseServiceClient,
    input: {
      orgId: string;
      accountId: string;
      requester: ProfileRow;
      studentProfileIds: string[];
    },
  ) {
    let allowed: Set<string>;
    if (input.requester.kind === 'child') {
      allowed = new Set([input.requester.id]);
    } else {
      const links = check(
        await supabase
          .from('family_links')
          .select('child_account_id')
          .eq('org_id', input.orgId)
          .eq('guardian_account_id', input.accountId)
          .is('deleted_at', null)
          .returns<Array<{ child_account_id: string }>>(),
      );
      const childAccountIds = (links ?? []).map((link) => link.child_account_id);
      const children = childAccountIds.length
        ? check(
            await supabase
              .from('profiles')
              .select('id')
              .eq('org_id', input.orgId)
              .eq('kind', 'child')
              .in('account_id', childAccountIds)
              .is('deleted_at', null)
              .returns<Array<{ id: string }>>(),
          )
        : [];
      allowed = new Set((children ?? []).map((child) => child.id));
    }
    const selected = input.studentProfileIds.filter((id) => allowed.has(id));
    if (!selected.length) {
      throw new BadRequestException('Select at least one valid student.');
    }
    const students = check(
      await supabase
        .from('profiles')
        .select('id, display_name')
        .eq('org_id', input.orgId)
        .eq('kind', 'child')
        .in('id', selected)
        .is('deleted_at', null)
        .returns<Array<{ id: string; display_name: string | null }>>(),
    );
    if (!students?.length) {
      throw new BadRequestException('Unable to resolve selected students.');
    }
    return students;
  }

  /** Staff profiles, and the profiles of owners, admins and staff by role. */
  private async listStaffProfileIds(supabase: SupabaseServiceClient, orgId: string) {
    const [staffProfiles, roleRows, primaryRows] = await Promise.all([
      supabase
        .from('profiles')
        .select('id')
        .eq('org_id', orgId)
        .eq('kind', 'staff')
        .is('deleted_at', null)
        .returns<Array<{ id: string }>>(),
      supabase
        .from('user_roles')
        .select('account_id')
        .eq('org_id', orgId)
        .in('role_key', STAFF_ROLES)
        .is('deleted_at', null)
        .returns<Array<{ account_id: string }>>(),
      supabase
        .from('accounts')
        .select('id')
        .eq('org_id', orgId)
        .in('primary_role', STAFF_ROLES)
        .is('deleted_at', null)
        .returns<Array<{ id: string }>>(),
    ]);
    const accountIds = Array.from(
      new Set([
        ...(check(roleRows) ?? []).map((row) => row.account_id),
        ...(check(primaryRows) ?? []).map((row) => row.id),
      ]),
    );
    const roleProfiles = accountIds.length
      ? check(
          await supabase
            .from('profiles')
            .select('id')
            .eq('org_id', orgId)
            .in('account_id', accountIds)
            .is('deleted_at', null)
            .returns<Array<{ id: string }>>(),
        )
      : [];
    return Array.from(
      new Set(
        [...(check(staffProfiles) ?? []), ...(roleProfiles ?? [])].map((p) => p.id),
      ),
    );
  }

  /** The requester's open request channel, or a new one; missing members are added. */
  private async ensureChannel(
    supabase: SupabaseServiceClient,
    input: {
      orgId: string;
      requesterProfileId: string;
      memberProfileIds: string[];
      topic: string;
    },
  ) {
    const now = new Date().toISOString();
    const audit = {
      created_at: now,
      created_by: input.requesterProfileId,
      updated_at: now,
      updated_by: input.requesterProfileId,
    };
    const existing = check(
      await supabase
        .from('channels')
        .select('id')
        .eq('org_id', input.orgId)
        .eq('kind', 'channel')
        .eq('purpose', CLASS_REQUEST_CHANNEL_PURPOSE)
        .eq('created_by_profile_id', input.requesterProfileId)
        .eq('status', 'active')
        .is('deleted_at', null)
        .order('updated_at', { ascending: false })
        .limit(1)
        .returns<Array<{ id: string }>>(),
    );
    let channelId = existing?.[0]?.id ?? null;
    if (!channelId) {
      channelId = randomUUID();
      check(
        await supabase.from('channels').insert({
          id: channelId,
          org_id: input.orgId,
          kind: 'channel',
          topic: input.topic,
          description: 'Class request',
          icon_key: null,
          visibility: 'private',
          purpose: CLASS_REQUEST_CHANNEL_PURPOSE,
          status: 'active',
          posting_policy_kind: 'members-only',
          allow_threads: true,
          allow_reactions: true,
          ui_defaults: withInfoPanelDisabled({ disabledTabs: ['members'] }),
          created_by_profile_id: input.requesterProfileId,
          ...audit,
        }),
      );
    }

    const members = check(
      await supabase
        .from('channel_members')
        .select('profile_id')
        .eq('org_id', input.orgId)
        .eq('channel_id', channelId)
        .is('deleted_at', null)
        .returns<Array<{ profile_id: string }>>(),
    );
    const present = new Set((members ?? []).map((row) => row.profile_id));
    const rows = Array.from(new Set(input.memberProfileIds))
      .filter((profileId) => !present.has(profileId))
      .map((profileId) => ({
        id: randomUUID(),
        org_id: input.orgId,
        channel_id: channelId,
        profile_id: profileId,
        joined_at: now,
        role_in_channel: null,
        ...audit,
      }));
    if (rows.length) check(await supabase.from('channel_members').insert(rows));
    return channelId;
  }
}
