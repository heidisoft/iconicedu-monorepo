import { UnauthorizedException } from '@nestjs/common';
import { PresenceController } from './presence.controller';
import type { PresenceService } from './presence.service';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';

const update = jest.fn(async () => ({ success: true }));
const list = jest.fn(async () => []);
const controller = new PresenceController({ update, list } as unknown as PresenceService);
const request = (authorization?: string) =>
  ({ user: { id: 'auth-user-1' }, headers: { authorization } }) as AuthenticatedRequest;

beforeEach(() => jest.clearAllMocks());

it('passes the bearer token (not a body-supplied identity) to the service', async () => {
  const body = { orgId: 'org-1', profileId: 'profile-1', status: 'online' };
  await controller.update(request('Bearer token-1'), body);
  expect(update).toHaveBeenCalledWith('token-1', body);
});

it('rejects a request without a bearer token', () => {
  expect(() =>
    controller.update(request(), { orgId: 'org-1', profileId: 'p', status: 'online' }),
  ).toThrow(UnauthorizedException);
  expect(update).not.toHaveBeenCalled();
});

it('still lists presence with the caller token and parsed profile ids', async () => {
  await controller.list(request('Bearer token-1'), 'org-1', ' p1, ,p2 ');
  expect(list).toHaveBeenCalledWith('token-1', {
    orgId: 'org-1',
    profileIds: ['p1', 'p2'],
  });
});
