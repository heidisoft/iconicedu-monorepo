import { AssessmentSessionsController } from './assessment-sessions.controller';
import type { AssessmentSessionsService } from './assessment-sessions.service';
import type { AuthService } from '@iconicedu/api/modules/auth/auth.service';

const startSession = jest.fn(async (input: unknown) => input);
const verifyToken = jest.fn();
const controller = new AssessmentSessionsController(
  { startSession } as unknown as AssessmentSessionsService,
  { verifyToken } as unknown as AuthService,
);

type StartRequest = Parameters<AssessmentSessionsController['startSession']>[0];
const request = (authorization?: string) =>
  ({ headers: { authorization } }) as unknown as StartRequest;
const body = { deliveryId: 'delivery-1', anonName: 'Guest' };

beforeEach(() => jest.clearAllMocks());

it('links the session to a verified signed-in user', async () => {
  verifyToken.mockResolvedValue({ id: 'auth-user-1', role: 'guardian' });
  await controller.startSession(request('Bearer good'), body);
  expect(verifyToken).toHaveBeenCalledWith('good');
  expect(startSession).toHaveBeenCalledWith({ ...body, actorAccountId: 'auth-user-1' });
});

it('starts an anonymous session for an unverified (forged or expired) token', async () => {
  verifyToken.mockResolvedValue(null);
  await controller.startSession(request('Bearer forged'), body);
  expect(startSession).toHaveBeenCalledWith({ ...body, actorAccountId: undefined });
});

it('starts an anonymous session without calling the verifier when signed out', async () => {
  await controller.startSession(request(), body);
  await controller.startSession(request('Basic abc'), body);
  expect(verifyToken).not.toHaveBeenCalled();
  expect(startSession).toHaveBeenCalledWith({ ...body, actorAccountId: undefined });
});

it('ignores an actorAccountId supplied in the request body', async () => {
  verifyToken.mockResolvedValue(null);
  await controller.startSession(request('Bearer forged'), {
    ...body,
    actorAccountId: 'victim',
  } as typeof body);
  expect(startSession).toHaveBeenCalledWith(
    expect.objectContaining({ actorAccountId: undefined }),
  );
});
