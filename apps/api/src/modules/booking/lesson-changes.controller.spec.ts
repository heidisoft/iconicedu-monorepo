import { type ArgumentMetadata, ValidationPipe } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import {
  ConfirmFamilyRescheduleDto,
  ConfirmFamilySkipDto,
  FamilyLessonChangesController,
  FamilySkipQuery,
  IntroductoryGuaranteeController,
  StaffSessionsController,
} from './lesson-changes.controller';

const req = { user: { id: 'session-user' } } as AuthenticatedRequest;
const scope = ['org-a', 'family-a', 'enrollment-a'] as const;
const key = '2027-01-10T15:00:00.000Z';

/** Validates a body or query the way the app's global pipe does. */
const validate = (metatype: ArgumentMetadata['metatype'], value: unknown) =>
  new ValidationPipe({ transform: true, whitelist: true }).transform(value, {
    type: 'body',
    metatype,
  });

describe('family lesson routes (#366)', () => {
  const lessons = {
    listFamilyMakeUps: jest.fn(),
    listFamilyUpcomingLessons: jest.fn(),
    listFamilyRescheduleOptions: jest.fn(),
    previewFamilyMove: jest.fn(),
    previewSkip: jest.fn(),
    confirmSkip: jest.fn(),
    confirmFamilyReschedule: jest.fn(),
  };
  const controller = new FamilyLessonChangesController(lessons as never);

  it('needs a signed-in user on every route', () => {
    for (const target of [FamilyLessonChangesController, IntroductoryGuaranteeController])
      expect(Reflect.getMetadata(GUARDS_METADATA, target)).toEqual([AuthGuard]);
  });

  it('acts as the session’s user, whatever the request says', () => {
    const query = { occurrenceKey: key };
    const skip = { ...query, operationKey: 'skip-key-1', expectedBillable: false };
    const move = { ...query, operationKey: 'move-key-1', startAt: key };
    void controller.makeUps(req, ...scope);
    void controller.upcoming(req, ...scope);
    void controller.rescheduleOptions(req, ...scope, query);
    void controller.previewMove(req, ...scope, query);
    void controller.previewSkip(req, ...scope, query);
    void controller.skip(req, ...scope, skip);
    void controller.reschedule(req, ...scope, move);
    for (const method of [lessons.listFamilyMakeUps, lessons.listFamilyUpcomingLessons])
      expect(method).toHaveBeenCalledWith('session-user', ...scope);
    for (const method of [
      lessons.listFamilyRescheduleOptions,
      lessons.previewFamilyMove,
      lessons.previewSkip,
    ])
      expect(method).toHaveBeenCalledWith('session-user', ...scope, key);
    expect(lessons.confirmSkip).toHaveBeenCalledWith('session-user', ...scope, skip);
    expect(lessons.confirmFamilyReschedule).toHaveBeenCalledWith(
      'session-user',
      ...scope,
      move,
    );
  });

  it('keeps what the family was told, and drops anything else in the body', async () => {
    const body = {
      occurrenceKey: key,
      operationKey: 'skip-key-1',
      expectedBillable: false,
      expectedUsesAllowance: true,
      reason: 'Family trip',
    };
    await expect(
      validate(ConfirmFamilySkipDto, { ...body, actorAccountId: 'someone-else' }),
    ).resolves.toEqual(body);
  });

  it.each([
    [ConfirmFamilySkipDto, { occurrenceKey: key, operationKey: 'skip-key-1' }],
    [
      ConfirmFamilySkipDto,
      { occurrenceKey: '2027-01-10', operationKey: 'k', expectedBillable: true },
    ],
    [ConfirmFamilyRescheduleDto, { occurrenceKey: key, operationKey: 'move-key-1' }],
    [
      ConfirmFamilyRescheduleDto,
      { occurrenceKey: key, operationKey: 'move-key-1', startAt: '2027-01-11T15:00' },
    ],
    [FamilySkipQuery, { occurrenceKey: 'tomorrow' }],
  ])('refuses an incomplete request: %p %j', async (metatype, value) => {
    await expect(validate(metatype, value)).rejects.toThrow('Bad Request');
  });

  it('uses the guarantee as the session’s user', () => {
    const changes = {
      previewIntroductoryGuarantee: jest.fn(),
      useIntroductoryGuarantee: jest.fn(),
    };
    const guarantee = new IntroductoryGuaranteeController(changes as never);
    void guarantee.preview(req, ...scope);
    void guarantee.use(req, ...scope, { operationKey: 'not-a-fit-1' });
    expect(changes.previewIntroductoryGuarantee).toHaveBeenCalledWith(
      'session-user',
      ...scope,
    );
    expect(changes.useIntroductoryGuarantee).toHaveBeenCalledWith(
      'session-user',
      ...scope,
      'not-a-fit-1',
    );
  });
});

describe('staff session route', () => {
  it('needs a signed-in user and reads as them', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, StaffSessionsController)).toEqual([
      AuthGuard,
    ]);
    const sessions = { read: jest.fn() };
    void new StaffSessionsController(sessions as never).read(req, 'org-a', 'schedule-a', {
      occurrenceKey: key,
    });
    expect(sessions.read).toHaveBeenCalledWith(
      'session-user',
      'org-a',
      'schedule-a',
      key,
    );
  });
});
