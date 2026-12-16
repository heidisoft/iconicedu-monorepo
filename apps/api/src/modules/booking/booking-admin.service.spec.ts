import { Prisma } from '@prisma/client';
import { requireAdminAccount } from '@iconicedu/api/lib/auth/require-admin-account';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { BookingAdminService } from './booking-admin.service';

jest.mock('@iconicedu/api/lib/auth/require-admin-account', () => ({
  requireAdminAccount: jest.fn(),
}));
const requireAdmin = jest.mocked(requireAdminAccount);

const prisma = {
  $queryRaw: jest.fn(),
  orgClosure: { create: jest.fn(), updateMany: jest.fn() },
  tutorBookingCode: { create: jest.fn(), updateMany: jest.fn() },
};
const service = new BookingAdminService(prisma as unknown as PrismaService);
const duplicate = () =>
  new Prisma.PrismaClientKnownRequestError('duplicate', {
    code: 'P2002',
    clientVersion: 'test',
  });

beforeEach(() => {
  jest.resetAllMocks();
  requireAdmin.mockResolvedValue({ accountId: 'staff-1' } as never);
  prisma.$queryRaw.mockResolvedValue([{ id: 'tutor-1' }]);
});

it.each([
  [
    'classrooms.schedule',
    () =>
      service.createClosure('user', 'org', {
        startsAt: '2037-12-24T00:00:00Z',
        endsAt: '2037-12-26T00:00:00Z',
        reason: 'x',
      }),
  ],
  ['classrooms.schedule', () => service.cancelClosure('user', 'org', 'closure')],
  ['classrooms.create', () => service.issueTutorCode('user', 'org', 'tutor-1')],
  ['classrooms.create', () => service.revokeTutorCode('user', 'org', 'code')],
])('needs %s and touches nothing without it', async (permission, act) => {
  requireAdmin.mockRejectedValue(new Error('forbidden'));
  await expect(act()).rejects.toThrow('forbidden');
  expect(requireAdmin).toHaveBeenCalledWith('user', 'org', permission);
  for (const write of [
    prisma.$queryRaw,
    prisma.orgClosure.create,
    prisma.orgClosure.updateMany,
    prisma.tutorBookingCode.create,
    prisma.tutorBookingCode.updateMany,
  ])
    expect(write).not.toHaveBeenCalled();
});

describe('closures', () => {
  it('records who closed the organization, with a trimmed reason', async () => {
    await service.createClosure('user', 'org', {
      startsAt: '2037-12-24T00:00:00Z',
      endsAt: '2037-12-26T00:00:00Z',
      reason: '  Holidays ',
    });
    expect(prisma.orgClosure.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          orgId: 'org',
          startsAt: new Date('2037-12-24T00:00:00Z'),
          endsAt: new Date('2037-12-26T00:00:00Z'),
          reason: 'Holidays',
          createdByAccountId: 'staff-1',
        },
      }),
    );
  });

  it.each([
    ['ends when it starts', '2037-12-24T00:00:00Z', '2037-12-24T00:00:00Z'],
    ['ends before it starts', '2037-12-24T00:00:00Z', '2037-12-23T00:00:00Z'],
    ['has an unreadable start', 'soon', '2037-12-24T00:00:00Z'],
    ['has an unreadable end', '2037-12-24T00:00:00Z', 'later'],
  ])('refuses one that %s', async (_case, startsAt, endsAt) => {
    await expect(
      service.createClosure('user', 'org', { startsAt, endsAt, reason: 'x' }),
    ).rejects.toThrow('A closure needs a start before its end');
    expect(prisma.orgClosure.create).not.toHaveBeenCalled();
  });

  it('cancels once, only within the organization', async () => {
    prisma.orgClosure.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    await expect(service.cancelClosure('user', 'org', 'closure')).resolves.toEqual({
      status: 'cancelled',
    });
    await expect(service.cancelClosure('user', 'org', 'closure')).resolves.toEqual({
      status: 'unchanged',
    });
    expect(prisma.orgClosure.updateMany).toHaveBeenCalledWith({
      where: { orgId: 'org', id: 'closure', cancelledAt: null },
      data: { cancelledAt: expect.any(Date) },
    });
  });
});

describe('tutor codes', () => {
  it('refuses someone who is not a tutor of the organization', async () => {
    prisma.$queryRaw.mockResolvedValue([]);
    await expect(service.issueTutorCode('user', 'org', 'other')).rejects.toThrow(
      'Tutor not found',
    );
    expect(prisma.tutorBookingCode.create).not.toHaveBeenCalled();
  });

  it('tries again when a code is already taken', async () => {
    prisma.tutorBookingCode.create
      .mockRejectedValueOnce(duplicate())
      .mockResolvedValueOnce({ id: 'code-1' });
    await expect(service.issueTutorCode('user', 'org', 'tutor-1')).resolves.toEqual({
      id: 'code-1',
    });
    expect(prisma.tutorBookingCode.create).toHaveBeenCalledTimes(2);
  });

  it('gives up after five taken codes', async () => {
    prisma.tutorBookingCode.create.mockRejectedValue(duplicate());
    await expect(service.issueTutorCode('user', 'org', 'tutor-1')).rejects.toThrow(
      'Could not issue a unique tutor code',
    );
    expect(prisma.tutorBookingCode.create).toHaveBeenCalledTimes(5);
  });

  it('does not retry any other failure', async () => {
    prisma.tutorBookingCode.create.mockRejectedValue(new Error('offline'));
    await expect(service.issueTutorCode('user', 'org', 'tutor-1')).rejects.toThrow(
      'offline',
    );
    expect(prisma.tutorBookingCode.create).toHaveBeenCalledTimes(1);
  });

  it('revokes once, only within the organization', async () => {
    prisma.tutorBookingCode.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    await expect(service.revokeTutorCode('user', 'org', 'code')).resolves.toEqual({
      status: 'revoked',
    });
    await expect(service.revokeTutorCode('user', 'org', 'code')).resolves.toEqual({
      status: 'unchanged',
    });
    expect(prisma.tutorBookingCode.updateMany).toHaveBeenCalledWith({
      where: { orgId: 'org', id: 'code', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });
});
