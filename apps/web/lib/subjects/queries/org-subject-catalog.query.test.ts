import { describe, expect, it } from 'vitest';
import { STANDARD_SUBJECT_OPTIONS } from '@iconicedu/shared-types';

import {
  listActiveOrgSubjectCatalog,
  mapOrgSubjectRowsToOptions,
} from '@iconicedu/web/lib/subjects/queries/org-subject-catalog.query';
import { createFakeSupabase } from '@iconicedu/web/lib/testing/fake-supabase';

/** Characterization (ADR-038 phase 2): the subject options the app offers. */
describe('active subject options', () => {
  it('offers the active, undeleted subjects of the org, with tidied labels', async () => {
    const db = createFakeSupabase({
      org_subject_catalog: [
        { org_id: 'org-1', subject: ' Algebra  I ', is_active: true, deleted_at: null },
        { org_id: 'org-1', subject: 'Latin', is_active: false, deleted_at: null },
        { org_id: 'org-1', subject: 'Greek', is_active: true, deleted_at: '2026-01-01' },
        { org_id: 'org-2', subject: 'Other org', is_active: true, deleted_at: null },
      ],
    });
    const { data } = await listActiveOrgSubjectCatalog(db as never, 'org-1');
    expect(mapOrgSubjectRowsToOptions(data)).toEqual(['Algebra I']);
  });

  it('falls back to the standard subjects when the org has none', () => {
    expect(mapOrgSubjectRowsToOptions([])).toEqual([...STANDARD_SUBJECT_OPTIONS]);
    expect(mapOrgSubjectRowsToOptions(null)).toEqual([...STANDARD_SUBJECT_OPTIONS]);
  });
});
