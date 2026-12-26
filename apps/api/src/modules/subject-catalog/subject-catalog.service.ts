import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  STANDARD_SUBJECT_OPTIONS,
  type CreateOrgSubjectCatalogItemInput,
  type OrgSubjectCatalogItemVM,
  type OrgSubjectCatalogRow,
  type OrgSubjectCatalogSnapshotVM,
  type UpdateOrgSubjectCatalogItemInput,
} from '@iconicedu/shared-types';
import { normalizeSubjectKey, normalizeSubjectLabel } from '@iconicedu/utils';
import { resolveAccountProfileId } from '@iconicedu/api/lib/auth/account-profile';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';

const CATALOG = 'org_subject_catalog';

function check<T extends { error: { message: string } | null }>(response: T): T {
  if (response.error) throw new InternalServerErrorException(response.error.message);
  return response;
}

function countByKey(rows: Array<{ subject: string | null }>) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!row.subject) continue;
    const key = normalizeSubjectKey(row.subject);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function toVM(
  row: OrgSubjectCatalogRow,
  classrooms: Map<string, number>,
  tutors: Map<string, number>,
): OrgSubjectCatalogItemVM {
  const learningSpaceCount = classrooms.get(row.subject_key) ?? 0;
  const educatorProfileCount = tutors.get(row.subject_key) ?? 0;
  return {
    id: row.id,
    orgId: row.org_id,
    subject: row.subject,
    subjectKey: row.subject_key,
    isActive: row.is_active,
    sortOrder: row.sort_order,
    learningSpaceCount,
    educatorProfileCount,
    usageCount: learningSpaceCount + educatorProfileCount,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * The org's subject catalog (ADR-038 phase 2, moved from the web). Members read
 * the active options with their own session; changing the catalog needs
 * `settings.subjects`, after which the service role writes it and carries a
 * rename to classrooms and tutor subjects.
 */
@Injectable()
export class SubjectCatalogService {
  /** The subjects a member can pick, or the standard list when the org has none. */
  async options(accessToken: string, orgId: string): Promise<string[]> {
    if (!orgId) throw new BadRequestException('orgId is required');
    const { data } = check(
      await createSupabaseSessionClient(accessToken)
        .from(CATALOG)
        .select('subject, sort_order')
        .eq('org_id', orgId)
        .eq('is_active', true)
        .is('deleted_at', null)
        .order('sort_order', { ascending: true })
        .order('subject', { ascending: true })
        .returns<Array<{ subject: string }>>(),
    );
    const labels = (data ?? [])
      .map((row) => normalizeSubjectLabel(row.subject))
      .filter(Boolean);
    return labels.length ? labels : [...STANDARD_SUBJECT_OPTIONS];
  }

  private async admin(authUserId: string, orgId: string) {
    const access = await requireOrgPermission(authUserId, orgId, 'settings.subjects');
    const supabase = createSupabaseServiceClient();
    return {
      supabase,
      profileId: await resolveAccountProfileId(supabase, access.accountId),
    };
  }

  async snapshot(
    authUserId: string,
    orgId: string,
  ): Promise<OrgSubjectCatalogSnapshotVM> {
    if (!orgId) throw new BadRequestException('orgId is required');
    const { supabase } = await this.admin(authUserId, orgId);
    const used = (table: 'learning_spaces' | 'educator_profile_subjects') =>
      supabase
        .from(table)
        .select('subject')
        .eq('org_id', orgId)
        .is('deleted_at', null)
        .returns<Array<{ subject: string | null }>>();
    const [catalog, classrooms, tutors] = await Promise.all([
      supabase
        .from(CATALOG)
        .select('*')
        .eq('org_id', orgId)
        .is('deleted_at', null)
        .order('sort_order', { ascending: true })
        .order('subject', { ascending: true })
        .returns<OrgSubjectCatalogRow[]>(),
      used('learning_spaces'),
      used('educator_profile_subjects'),
    ]);
    const classroomCounts = countByKey(check(classrooms).data ?? []);
    const tutorCounts = countByKey(check(tutors).data ?? []);
    return {
      items: (check(catalog).data ?? []).map((row) =>
        toVM(row, classroomCounts, tutorCounts),
      ),
    };
  }

  async create(authUserId: string, input: CreateOrgSubjectCatalogItemInput) {
    const subject =
      typeof input?.subject === 'string' ? normalizeSubjectLabel(input.subject) : '';
    const subjectKey =
      typeof input?.subjectKey === 'string'
        ? normalizeSubjectKey(input.subjectKey)
        : normalizeSubjectKey(subject);
    if (!input?.orgId || !subject || !subjectKey) {
      throw new BadRequestException('Missing required fields.');
    }
    const { supabase, profileId } = await this.admin(authUserId, input.orgId);

    const existing = check(
      await supabase
        .from(CATALOG)
        .select('id')
        .eq('org_id', input.orgId)
        .eq('subject_key', subjectKey)
        .is('deleted_at', null)
        .maybeSingle<{ id: string }>(),
    ).data;
    if (existing) {
      check(
        await supabase
          .from(CATALOG)
          .update({
            subject,
            is_active: true,
            updated_by: profileId,
            deleted_at: null,
            deleted_by: null,
          })
          .eq('id', existing.id),
      );
      return { success: true };
    }

    const last = check(
      await supabase
        .from(CATALOG)
        .select('sort_order')
        .eq('org_id', input.orgId)
        .is('deleted_at', null)
        .order('sort_order', { ascending: false })
        .limit(1)
        .returns<Array<{ sort_order: number }>>(),
    ).data;
    check(
      await supabase.from(CATALOG).insert({
        org_id: input.orgId,
        subject,
        subject_key: subjectKey,
        is_active: true,
        sort_order: (last?.[0]?.sort_order ?? 0) + 10,
        created_by: profileId,
        updated_by: profileId,
      }),
    );
    return { success: true };
  }

  async update(authUserId: string, input: UpdateOrgSubjectCatalogItemInput) {
    const nextSubject =
      typeof input?.subject === 'string' ? normalizeSubjectLabel(input.subject) : null;
    const nextKey =
      typeof input?.subjectKey === 'string'
        ? normalizeSubjectKey(input.subjectKey)
        : nextSubject
          ? normalizeSubjectKey(nextSubject)
          : null;
    if (
      !input?.orgId ||
      !input.subjectId ||
      (typeof input.isActive !== 'boolean' && !nextSubject && !nextKey)
    ) {
      throw new BadRequestException('Missing required fields.');
    }
    const { orgId, subjectId } = input;
    const { supabase, profileId } = await this.admin(authUserId, orgId);

    const current = check(
      await supabase
        .from(CATALOG)
        .select('id, subject')
        .eq('org_id', orgId)
        .eq('id', subjectId)
        .is('deleted_at', null)
        .maybeSingle<{ id: string; subject: string }>(),
    ).data;
    if (!current) throw new NotFoundException('Subject not found.');

    const changes: Record<string, unknown> = { updated_by: profileId };
    if (typeof input.isActive === 'boolean') changes.is_active = input.isActive;
    if (nextSubject) changes.subject = nextSubject;
    if (nextKey) {
      const clash = check(
        await supabase
          .from(CATALOG)
          .select('id')
          .eq('org_id', orgId)
          .eq('subject_key', nextKey)
          .is('deleted_at', null)
          .neq('id', subjectId)
          .maybeSingle<{ id: string }>(),
      ).data;
      if (clash) throw new ConflictException('A subject with that key already exists.');
      changes.subject_key = nextKey;
    }

    check(
      await supabase
        .from(CATALOG)
        .update(changes)
        .eq('org_id', orgId)
        .eq('id', subjectId)
        .is('deleted_at', null),
    );

    // Classrooms and tutors store the subject's name, so a rename follows it there.
    if (nextSubject && nextSubject !== current.subject) {
      for (const table of ['learning_spaces', 'educator_profile_subjects'] as const) {
        check(
          await supabase
            .from(table)
            .update({ subject: nextSubject, updated_by: profileId })
            .eq('org_id', orgId)
            .eq('subject', current.subject)
            .is('deleted_at', null),
        );
      }
    }
    return { success: true };
  }
}
