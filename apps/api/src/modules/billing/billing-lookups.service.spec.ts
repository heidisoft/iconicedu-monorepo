import { ForbiddenException } from '@nestjs/common';
import { requireBillingStaff } from './require-billing-staff';
import { BillingLookupsService } from './billing-lookups.service';

jest.mock('./require-billing-staff', () => ({ requireBillingStaff: jest.fn() }));

function fakePrisma(results: unknown[][]) {
  const queue = [...results];
  return { $queryRaw: jest.fn(async () => queue.shift() ?? []) };
}

beforeEach(() => jest.resetAllMocks());

it('groups guardians and learners under their family', async () => {
  jest.mocked(requireBillingStaff).mockResolvedValue('staff-account');
  const prisma = fakePrisma([
    [{ id: 'subject-1', name: 'Maths' }],
    [
      { id: 'family-1', name: 'Rivera' },
      { id: 'family-2', name: 'Chen' },
    ],
    [
      { familyId: 'family-1', id: 'guardian-1', name: 'Ana Rivera', timezone: null },
      {
        familyId: 'family-1',
        id: 'guardian-2',
        name: 'Ben Rivera',
        timezone: 'Australia/Sydney',
      },
      { familyId: 'missing', id: 'guardian-x', name: 'Elsewhere' },
    ],
    [{ familyId: 'family-1', id: 'learner-1', name: 'Leo Rivera' }],
    [{ id: 'tutor-1', name: 'Priya' }],
    [{ id: 'space-1', name: 'Leo · Maths' }],
    [
      {
        id: 'enrollment-1',
        familyId: 'family-1',
        name: 'Leo · Maths · Leo Rivera · Maths',
      },
    ],
  ]);
  const service = new BillingLookupsService(prisma as never);

  await expect(service.lookups('auth-user', 'org-1')).resolves.toEqual({
    subjects: [{ id: 'subject-1', name: 'Maths' }],
    families: [
      {
        id: 'family-1',
        name: 'Rivera',
        guardians: [
          { id: 'guardian-1', name: 'Ana Rivera' },
          { id: 'guardian-2', name: 'Ben Rivera' },
        ],
        timezone: 'Australia/Sydney',
        learners: [{ id: 'learner-1', name: 'Leo Rivera' }],
      },
      { id: 'family-2', name: 'Chen', guardians: [], learners: [], timezone: null },
    ],
    tutors: [{ id: 'tutor-1', name: 'Priya' }],
    classrooms: [{ id: 'space-1', name: 'Leo · Maths' }],
    enrollments: [
      {
        id: 'enrollment-1',
        familyId: 'family-1',
        name: 'Leo · Maths · Leo Rivera · Maths',
      },
    ],
  });
  expect(requireBillingStaff).toHaveBeenCalledWith('auth-user', 'org-1', 'billing.view');
});

it('needs billing permission', async () => {
  jest.mocked(requireBillingStaff).mockRejectedValue(new ForbiddenException());
  const prisma = fakePrisma([]);
  const service = new BillingLookupsService(prisma as never);

  await expect(service.lookups('auth-user', 'org-1')).rejects.toBeInstanceOf(
    ForbiddenException,
  );
  expect(prisma.$queryRaw).not.toHaveBeenCalled();
});
