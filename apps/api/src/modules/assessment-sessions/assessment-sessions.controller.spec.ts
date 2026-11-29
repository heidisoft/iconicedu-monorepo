import { ForbiddenException } from '@nestjs/common';
import { AssessmentSessionsController } from './assessment-sessions.controller';
import type { AssessmentSessionsService } from './assessment-sessions.service';
import type { AuthService } from '@iconicedu/api/modules/auth/auth.service';
import { requireAssessmentSessionAccess } from '@iconicedu/api/modules/assessments/assessment-access';

jest.mock('@iconicedu/api/modules/assessments/assessment-access', () => ({
  requireAssessmentSessionAccess: jest.fn(),
}));

const service = {
  startSession: jest.fn(async (input: unknown) => input),
  getSession: jest.fn(async () => ({ id: 'sess-1' })),
  saveResponse: jest.fn(async () => ({ next: null })),
  submitSession: jest.fn(async () => ({ sessionId: 'sess-1' })),
  getMySessions: jest.fn(async () => []),
};
const verifyAuthorizationHeader = jest.fn();
const controller = new AssessmentSessionsController(
  service as unknown as AssessmentSessionsService,
  { verifyAuthorizationHeader } as unknown as AuthService,
);

type StartRequest = Parameters<AssessmentSessionsController['startSession']>[0];
const request = (authorization?: string) =>
  ({ headers: { authorization } }) as unknown as StartRequest;
const body = { deliveryId: 'delivery-1', anonName: 'Guest' };

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(requireAssessmentSessionAccess).mockResolvedValue({
    sessionId: 'sess-1',
    orgId: 'org-1',
    anonymous: false,
  });
});

describe('startSession', () => {
  it('links the session to a verified signed-in user', async () => {
    verifyAuthorizationHeader.mockResolvedValue({ id: 'auth-user-1', role: 'guardian' });
    await controller.startSession(request('Bearer good'), body);
    expect(verifyAuthorizationHeader).toHaveBeenCalledWith('Bearer good');
    expect(service.startSession).toHaveBeenCalledWith({
      ...body,
      actorAuthUserId: 'auth-user-1',
    });
  });

  it('starts an anonymous session for a missing or unverified token', async () => {
    verifyAuthorizationHeader.mockResolvedValue(null);
    await controller.startSession(request('Bearer forged'), body);
    await controller.startSession(request(), body);
    expect(service.startSession).toHaveBeenNthCalledWith(1, {
      ...body,
      actorAuthUserId: undefined,
    });
    expect(service.startSession).toHaveBeenNthCalledWith(2, {
      ...body,
      actorAuthUserId: undefined,
    });
  });

  it('ignores an actorAuthUserId supplied in the request body', async () => {
    verifyAuthorizationHeader.mockResolvedValue(null);
    await controller.startSession(request('Bearer forged'), {
      ...body,
      actorAuthUserId: 'victim',
    } as typeof body);
    expect(service.startSession).toHaveBeenCalledWith(
      expect.objectContaining({ actorAuthUserId: undefined }),
    );
  });
});

describe.each([
  ['getSession', (r: StartRequest) => controller.getSession(r, 'sess-1'), 'getSession'],
  [
    'saveResponse',
    (r: StartRequest) =>
      controller.saveResponse(r, 'sess-1', { itemId: 'i', responseData: 'a' }),
    'saveResponse',
  ],
  [
    'submitSession',
    (r: StartRequest) => controller.submitSession(r, 'sess-1'),
    'submitSession',
  ],
] as const)('%s', (_name, call, method) => {
  it('checks session access with the verified caller', async () => {
    verifyAuthorizationHeader.mockResolvedValue({ id: 'auth-user-1', role: 'guardian' });
    await call(request('Bearer good'));
    expect(requireAssessmentSessionAccess).toHaveBeenCalledWith('auth-user-1', 'sess-1');
    expect(service[method]).toHaveBeenCalled();
  });

  it('does nothing when access is denied', async () => {
    verifyAuthorizationHeader.mockResolvedValue(null);
    jest
      .mocked(requireAssessmentSessionAccess)
      .mockRejectedValue(new ForbiddenException());
    await expect(call(request())).rejects.toBeInstanceOf(ForbiddenException);
    expect(requireAssessmentSessionAccess).toHaveBeenCalledWith(undefined, 'sess-1');
    expect(service[method]).not.toHaveBeenCalled();
  });
});

it('lists the verified caller’s own sessions', async () => {
  await controller.getMySessions({ user: { id: 'auth-user-1' }, headers: {} } as never);
  expect(service.getMySessions).toHaveBeenCalledWith('auth-user-1');
});
