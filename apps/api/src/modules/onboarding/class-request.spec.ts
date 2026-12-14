import { OnboardingService } from './onboarding.service';

const orgId = 'test-organization';

function setup() {
  const inserts: Record<string, unknown[]> = {};
  const serviceSupabase = {
    from: jest.fn((table: string) => ({
      insert: jest.fn((row: unknown) => {
        (inserts[table] ??= []).push(row);
        return Object.assign(Promise.resolve({ error: null }), {
          select: () => ({
            single: () => Promise.resolve({ data: { id: 'message-1' }, error: null }),
          }),
        });
      }),
    })),
  };
  const service = new OnboardingService(
    {} as ConstructorParameters<typeof OnboardingService>[0],
    {} as ConstructorParameters<typeof OnboardingService>[1],
    {} as ConstructorParameters<typeof OnboardingService>[2],
  );
  Object.assign(service, {
    requireUser: jest.fn().mockResolvedValue({
      user: { id: 'auth-user', email: 'parent@example.invalid' },
      serviceSupabase,
    }),
    getAccountByAuthUserId: jest.fn().mockResolvedValue({
      id: 'parent-account',
      org_id: orgId,
      primary_role: 'guardian',
    }),
    getProfileByAccountId: jest.fn().mockResolvedValue({
      id: 'parent-profile',
      kind: 'guardian',
      display_name: 'Test Parent',
    }),
    resolveClassRequestStudents: jest
      .fn()
      .mockResolvedValue([{ id: 'child-1', display_name: 'Test Child' }]),
    listClassRequestStaffProfiles: jest.fn().mockResolvedValue([{ id: 'staff-1' }]),
  });
  const messageText = () =>
    (inserts.message_text?.[0] as { payload: { text: string } }).payload.text;
  return { service, inserts, messageText };
}

const baseBody = {
  requestIntent: 'ongoing-tutoring',
  studentProfileIds: ['child-1'],
  subjects: ['Math'],
  learningGoals: '',
};

it('asks staff to suggest a tutor when the family did not name one', async () => {
  const { service, messageText } = setup();

  await expect(service.submitClassRequest('token', baseBody)).resolves.toMatchObject({
    success: true,
  });

  expect(messageText()).toContain(
    'Requested tutor: None - please suggest a suitable tutor',
  );
  expect(messageText()).not.toContain('Tutor referred by');
});

it('includes the requested tutor and who referred them in the request message', async () => {
  const { service, messageText } = setup();

  await service.submitClassRequest('token', {
    ...baseBody,
    preferredTutorName: '  Ms Example  ',
    tutorReferredBy: ' Another parent ',
  });

  expect(messageText()).toContain('Requested tutor: Ms Example');
  expect(messageText()).toContain('Tutor referred by: Another parent');
});

it('ignores a referrer when no tutor was named', async () => {
  const { service, messageText } = setup();

  await service.submitClassRequest('token', {
    ...baseBody,
    preferredTutorName: '   ',
    tutorReferredBy: 'Another parent',
  });

  expect(messageText()).not.toContain('Tutor referred by');
});

it('rejects an overly long tutor name before creating anything', async () => {
  const { service, inserts } = setup();

  await expect(
    service.submitClassRequest('token', {
      ...baseBody,
      preferredTutorName: 'x'.repeat(121),
    }),
  ).rejects.toMatchObject({ status: 400 });
  expect(inserts).toEqual({});
});
