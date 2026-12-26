import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import {
  createFakeSupabase,
  type FakeTables,
} from '@iconicedu/api/modules/org-roles/org-roles.fake-supabase';
import type { SchedulesService } from '@iconicedu/api/modules/schedules/schedules.service';
import { parseLearningSpaceWriteInput } from './learning-space-write.dto';
import { LearningSpaceWriteService } from './learning-space-write.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

const ORG = '11111111-1111-4111-8111-111111111111';
const TUTOR = '22222222-2222-4222-8222-222222222222';
const LEARNER = '33333333-3333-4333-8333-333333333333';
const OUTSIDER = '44444444-4444-4444-8444-444444444444';
const SPACE = '55555555-5555-4555-8555-555555555555';

let tables: FakeTables;
const replace = jest.fn(async () => ({ scheduleIds: ['schedule-1'] }));
const assertCanChange = jest.fn(async () => undefined);
const service = new LearningSpaceWriteService({
  assertSchedulesCanChange: assertCanChange,
  replaceSchedulesForLearningSpaceAs: replace,
} as unknown as SchedulesService);

function staffMember(id: string, permissions?: string[]) {
  tables.accounts!.push({
    id,
    auth_user_id: `auth-${id}`,
    org_id: ORG,
    primary_role: null,
    status: 'active',
  });
  tables.user_roles!.push({
    org_id: ORG,
    account_id: id,
    role_key: 'staff',
    deleted_at: null,
  });
  tables.profiles!.push({
    id: `profile-${id}`,
    org_id: ORG,
    account_id: id,
    kind: 'staff',
    deleted_at: null,
    created_at: '2026-01-01',
  });
  if (permissions) {
    tables.org_custom_roles!.push({
      id: `role-${id}`,
      org_id: ORG,
      name: id,
      permissions,
    });
    tables.org_member_custom_roles!.push({
      org_id: ORG,
      account_id: id,
      custom_role_id: `role-${id}`,
      org_custom_roles: { id: `role-${id}`, name: id, permissions },
    });
  }
}

const request = (overrides: Record<string, unknown> = {}) => ({
  orgId: ORG,
  basics: {
    title: 'Algebra',
    kind: 'one_on_one',
    iconKey: null,
    subject: 'Maths',
    description: null,
  },
  channel: { themeKey: null, uiDefaults: { infoPanel: false }, liveSessionConfig: null },
  participants: [
    { profileId: TUTOR, kind: 'educator', displayName: 'Tia' },
    { profileId: LEARNER, kind: 'child', displayName: 'Leo' },
  ],
  schedules: {
    rows: [
      {
        startAt: '2027-01-04T15:00:00.000Z',
        endAt: '2027-01-04T16:00:00.000Z',
        timezone: 'UTC',
        recurrence: null,
      },
    ],
    removedScheduleIds: [],
  },
  ...overrides,
});

beforeEach(() => {
  replace.mockClear();
  tables = {
    accounts: [],
    user_roles: [],
    orgs: [{ id: ORG, primary_owner_account_id: null }],
    org_member_custom_roles: [],
    org_custom_roles: [],
    org_billing_staff: [],
    profiles: [
      { id: TUTOR, org_id: ORG, deleted_at: null },
      { id: LEARNER, org_id: ORG, deleted_at: null },
      { id: OUTSIDER, org_id: 'other-org', deleted_at: null },
    ],
    learning_spaces: [],
    learning_space_channels: [],
  };
  jest
    .mocked(createSupabaseServiceClient)
    .mockImplementation(() => createFakeSupabase(tables) as never);
});

describe('LearningSpaceWriteService.create', () => {
  it('creates the classroom, its channel and members, then its schedule', async () => {
    staffMember('staff');
    const result = await service.create(
      'auth-staff',
      parseLearningSpaceWriteInput(request(), { requireSchedules: true }),
    );
    expect(result.scheduleIds).toEqual(['schedule-1']);
    expect(tables.learning_spaces).toEqual([
      expect.objectContaining({
        id: result.learningSpaceId,
        org_id: ORG,
        title: 'Algebra',
        created_by: 'profile-staff',
      }),
    ]);
    expect(tables.channel_members).toHaveLength(2);
    expect(tables.channel_capabilities).toHaveLength(3);
    expect(replace).toHaveBeenCalledWith(
      expect.objectContaining({
        learningSpaceId: result.learningSpaceId,
        participants: [
          expect.objectContaining({ profileId: TUTOR, kind: 'educator' }),
          expect.objectContaining({ profileId: LEARNER, kind: 'child' }),
        ],
      }),
      'profile-staff',
    );
  });

  it('refuses a role without create, even one that can view classrooms', async () => {
    staffMember('viewer', ['classrooms.view', 'classrooms.update']);
    await expect(
      service.create(
        'auth-viewer',
        parseLearningSpaceWriteInput(request(), { requireSchedules: true }),
      ),
    ).rejects.toThrow('Create classrooms permission required');
    expect(tables.learning_spaces).toEqual([]);
  });

  it('refuses people from another organization', async () => {
    staffMember('staff');
    await expect(
      service.create(
        'auth-staff',
        parseLearningSpaceWriteInput(
          request({ participants: [{ profileId: OUTSIDER, kind: 'child' }] }),
          { requireSchedules: true },
        ),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tables.learning_spaces).toEqual([]);
  });
});

describe('LearningSpaceWriteService.update', () => {
  beforeEach(() => {
    tables.learning_spaces!.push({
      id: SPACE,
      org_id: ORG,
      title: 'Old',
      deleted_at: null,
    });
    tables.learning_space_channels!.push({
      org_id: ORG,
      learning_space_id: SPACE,
      channel_id: 'channel-1',
      is_primary: true,
      deleted_at: null,
    });
  });

  it('edits details without schedules for a role that cannot change them', async () => {
    staffMember('editor', ['classrooms.update']);
    await service.update(
      'auth-editor',
      SPACE,
      parseLearningSpaceWriteInput(request({ schedules: null }), {
        requireSchedules: false,
      }),
    );
    expect(tables.learning_spaces![0]).toMatchObject({ title: 'Algebra' });
    expect(replace).not.toHaveBeenCalled();
  });

  it('needs change-schedules permission to send schedules', async () => {
    staffMember('editor', ['classrooms.update']);
    await expect(
      service.update(
        'auth-editor',
        SPACE,
        parseLearningSpaceWriteInput(request(), { requireSchedules: false }),
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(tables.learning_spaces![0]).toMatchObject({ title: 'Old' });
  });

  it('replaces the schedules for a role that can change them', async () => {
    staffMember('staff');
    await service.update(
      'auth-staff',
      SPACE,
      parseLearningSpaceWriteInput(request(), { requireSchedules: false }),
    );
    expect(replace).toHaveBeenCalledWith(
      expect.objectContaining({ learningSpaceId: SPACE, channelId: 'channel-1' }),
      'profile-staff',
    );
  });

  it('saves nothing when the schedules can’t change', async () => {
    staffMember('staff');
    assertCanChange.mockRejectedValueOnce(new ConflictException('Booked class'));
    await expect(
      service.update(
        'auth-staff',
        SPACE,
        parseLearningSpaceWriteInput(request(), { requireSchedules: false }),
      ),
    ).rejects.toThrow('Booked class');
    expect(tables.learning_spaces![0]).toMatchObject({ title: 'Old' });
    expect(replace).not.toHaveBeenCalled();
  });

  it('refuses a classroom from another organization', async () => {
    staffMember('staff');
    tables.learning_spaces![0]!.org_id = 'other-org';
    await expect(
      service.update(
        'auth-staff',
        SPACE,
        parseLearningSpaceWriteInput(request(), { requireSchedules: false }),
      ),
    ).rejects.toThrow('Class not found');
  });
});

describe('parseLearningSpaceWriteInput', () => {
  it('requires schedules on create and rejects a participant listed twice', () => {
    expect(() =>
      parseLearningSpaceWriteInput(request({ schedules: null }), {
        requireSchedules: true,
      }),
    ).toThrow('schedules is required');
    expect(() =>
      parseLearningSpaceWriteInput(
        request({
          participants: [
            { profileId: TUTOR, kind: 'educator' },
            { profileId: TUTOR, kind: 'educator' },
          ],
        }),
        { requireSchedules: true },
      ),
    ).toThrow('listed twice');
  });
});
