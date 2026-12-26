import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { STANDARD_SUBJECT_OPTIONS } from '@iconicedu/shared-types';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { SubjectCatalogService } from './subject-catalog.service';
import { createFakeSupabase, type FakeSupabase } from '../../../test/fake-supabase';

jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  requireOrgPermission: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));

/**
 * The org's subject catalog, moved from the web (ADR-038 phase 2). The stored-row
 * cases are the web's characterization tests, held to the same result.
 */
const subject = (overrides: Record<string, unknown>) => ({
  org_id: 'org-1',
  is_active: true,
  deleted_at: null,
  created_at: '2026-03-15T12:00:00.000Z',
  updated_at: '2026-03-15T12:00:00.000Z',
  ...overrides,
});

describe('SubjectCatalogService', () => {
  let db: FakeSupabase;
  const service = new SubjectCatalogService();

  beforeEach(() => {
    jest.clearAllMocks();
    db = createFakeSupabase({
      accounts: [{ id: 'admin-account', active_profile_id: 'admin-1', deleted_at: null }],
      org_subject_catalog: [
        subject({ id: 'math', subject: 'Math', subject_key: 'math', sort_order: 10 }),
        subject({
          id: 'sci',
          subject: 'Science',
          subject_key: 'science',
          sort_order: 40,
        }),
      ],
      learning_spaces: [
        { org_id: 'org-1', subject: 'Math', deleted_at: null },
        { org_id: 'org-1', subject: 'Math', deleted_at: null },
        { org_id: 'org-1', subject: 'Science', deleted_at: null },
      ],
      educator_profile_subjects: [{ org_id: 'org-1', subject: 'Math', deleted_at: null }],
    });
    jest.mocked(createSupabaseServiceClient).mockReturnValue(db as never);
    jest
      .mocked(requireOrgPermission)
      .mockResolvedValue({ accountId: 'admin-account' } as never);
  });

  describe('options', () => {
    it('offers the active, undeleted subjects of the org, read with the caller’s session', async () => {
      const session = createFakeSupabase({
        org_subject_catalog: [
          {
            org_id: 'org-1',
            subject: ' Algebra  I ',
            is_active: true,
            deleted_at: null,
            sort_order: 1,
          },
          { org_id: 'org-1', subject: 'Latin', is_active: false, deleted_at: null },
          {
            org_id: 'org-1',
            subject: 'Greek',
            is_active: true,
            deleted_at: '2026-01-01',
          },
          { org_id: 'org-2', subject: 'Other org', is_active: true, deleted_at: null },
        ],
      });
      jest.mocked(createSupabaseSessionClient).mockReturnValue(session as never);

      await expect(service.options('token', 'org-1')).resolves.toEqual(['Algebra I']);
      expect(createSupabaseSessionClient).toHaveBeenCalledWith('token');
      expect(createSupabaseServiceClient).not.toHaveBeenCalled();
    });

    it('falls back to the standard subjects when the org has none', async () => {
      jest
        .mocked(createSupabaseSessionClient)
        .mockReturnValue(createFakeSupabase() as never);
      await expect(service.options('token', 'org-1')).resolves.toEqual([
        ...STANDARD_SUBJECT_OPTIONS,
      ]);
    });
  });

  it('counts classrooms and tutors per subject key', async () => {
    const { items } = await service.snapshot('auth-admin', 'org-1');
    expect(requireOrgPermission).toHaveBeenCalledWith(
      'auth-admin',
      'org-1',
      'settings.subjects',
    );
    const byKey = Object.fromEntries(items.map((item) => [item.subjectKey, item]));
    expect(byKey.math).toMatchObject({
      learningSpaceCount: 2,
      educatorProfileCount: 1,
      usageCount: 3,
    });
    expect(byKey.science).toMatchObject({ learningSpaceCount: 1, usageCount: 1 });
  });

  it('adds a new subject after the last one, tidying its label', async () => {
    await service.create('auth-admin', {
      orgId: 'org-1',
      subject: '  Computer   Science ',
    });
    expect(db.tables.org_subject_catalog![2]).toMatchObject({
      subject: 'Computer Science',
      subject_key: 'computer-science',
      is_active: true,
      sort_order: 50,
      created_by: 'admin-1',
    });
  });

  it('accepts a machine-name key override', async () => {
    await service.create('auth-admin', {
      orgId: 'org-1',
      subject: 'Robotics',
      subjectKey: 'STEM & Robotics',
    });
    expect(db.tables.org_subject_catalog![2]).toMatchObject({
      subject: 'Robotics',
      subject_key: 'stem-robotics',
    });
  });

  it('reactivates and relabels an existing key instead of adding one', async () => {
    db.tables.org_subject_catalog![0]!.is_active = false;
    await service.create('auth-admin', { orgId: 'org-1', subject: 'MATH' });
    expect(db.tables.org_subject_catalog).toHaveLength(2);
    expect(db.tables.org_subject_catalog![0]).toMatchObject({
      subject: 'MATH',
      is_active: true,
      updated_by: 'admin-1',
    });
  });

  it('carries a rename to classrooms and tutor subjects', async () => {
    await service.update('auth-admin', {
      orgId: 'org-1',
      subjectId: 'math',
      subject: 'Mathematics',
    });
    expect(db.tables.org_subject_catalog![0]).toMatchObject({
      subject: 'Mathematics',
      subject_key: 'mathematics',
    });
    expect(db.tables.learning_spaces!.map((row) => row.subject)).toEqual([
      'Mathematics',
      'Mathematics',
      'Science',
    ]);
    expect(db.tables.educator_profile_subjects![0]?.subject).toBe('Mathematics');
  });

  it('refuses a key another subject has, and a subject that is not there', async () => {
    await expect(
      service.update('auth-admin', {
        orgId: 'org-1',
        subjectId: 'math',
        subjectKey: 'Science',
      }),
    ).rejects.toThrow(ConflictException);
    expect(db.tables.org_subject_catalog![0]?.subject_key).toBe('math');

    await expect(
      service.update('auth-admin', {
        orgId: 'org-1',
        subjectId: 'gone',
        isActive: false,
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('changes only isActive when that is all it is given', async () => {
    await service.update('auth-admin', {
      orgId: 'org-1',
      subjectId: 'sci',
      isActive: false,
    });
    expect(db.tables.org_subject_catalog![1]).toMatchObject({
      subject: 'Science',
      is_active: false,
    });
    expect(db.tables.learning_spaces![2]?.subject).toBe('Science');
  });

  it('refuses incomplete input and callers without settings.subjects', async () => {
    await expect(
      service.create('auth-admin', { orgId: 'org-1', subject: '  ' }),
    ).rejects.toThrow('Missing required fields.');
    await expect(
      service.update('auth-admin', { orgId: 'org-1', subjectId: 'math' }),
    ).rejects.toThrow('Missing required fields.');

    jest.mocked(requireOrgPermission).mockRejectedValue(new ForbiddenException());
    await expect(
      service.create('auth-admin', { orgId: 'org-1', subject: 'Art' }),
    ).rejects.toThrow(ForbiddenException);
    expect(db.tables.org_subject_catalog).toHaveLength(2);
  });
});
