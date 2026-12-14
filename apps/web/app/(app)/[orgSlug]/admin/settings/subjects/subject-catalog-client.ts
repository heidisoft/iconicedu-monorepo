import type {
  CreateOrgSubjectCatalogItemInput,
  OrgSubjectCatalogItemVM,
  OrgSubjectCatalogSnapshotVM,
  UpdateOrgSubjectCatalogItemInput,
} from '@iconicedu/shared-types';

const PATH = '/api/admin/settings/subjects';

async function read<T>(response: Response, fallback: string): Promise<T | undefined> {
  const payload = (await response.json().catch(() => ({}))) as {
    success?: boolean;
    message?: string;
    data?: T;
  };
  if (!response.ok || !payload.success) throw new Error(payload.message ?? fallback);
  return payload.data;
}

const send = (method: 'POST' | 'PATCH', body: unknown) =>
  fetch(PATH, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

export async function listSubjects(orgId: string): Promise<OrgSubjectCatalogItemVM[]> {
  const data = await read<OrgSubjectCatalogSnapshotVM>(
    await fetch(`${PATH}?orgId=${encodeURIComponent(orgId)}`),
    'Failed to load subjects.',
  );
  return data?.items ?? [];
}

export async function createSubject(input: CreateOrgSubjectCatalogItemInput) {
  await read(await send('POST', input), 'Failed to add subject.');
}

export async function updateSubject(input: UpdateOrgSubjectCatalogItemInput) {
  await read(await send('PATCH', input), 'Failed to update subject.');
}
