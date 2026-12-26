import type {
  CreateOrgSubjectCatalogItemInput,
  OrgSubjectCatalogItemVM,
  OrgSubjectCatalogSnapshotVM,
  UpdateOrgSubjectCatalogItemInput,
} from '@iconicedu/shared-types';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

const PATH = '/admin/settings/subjects';

const api = () => createApiClient(createSupabaseBrowserClient());

export async function listSubjects(orgId: string): Promise<OrgSubjectCatalogItemVM[]> {
  const snapshot = await api().get<OrgSubjectCatalogSnapshotVM>(PATH, { orgId });
  return snapshot?.items ?? [];
}

export async function createSubject(input: CreateOrgSubjectCatalogItemInput) {
  await api().post(PATH, input);
}

export async function updateSubject(input: UpdateOrgSubjectCatalogItemInput) {
  await api().patch(PATH, input);
}
