import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { AuthGuard } from './auth.guard';
import type { AuthService } from './auth.service';

jest.mock('@iconicedu/api/observability/request-context', () => ({
  updateRequestContext: jest.fn(),
}));

function context(authorization?: string) {
  const req: { headers: Record<string, string | undefined>; user?: unknown } = {
    headers: { authorization },
  };
  const ctx = {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
  return { ctx, req };
}

const verifyToken = jest.fn();
const guard = new AuthGuard({ verifyToken } as unknown as AuthService);

beforeEach(() => jest.clearAllMocks());

it('rejects requests without a bearer token', async () => {
  await expect(guard.canActivate(context().ctx)).rejects.toBeInstanceOf(
    UnauthorizedException,
  );
  await expect(guard.canActivate(context('Basic abc').ctx)).rejects.toBeInstanceOf(
    UnauthorizedException,
  );
  expect(verifyToken).not.toHaveBeenCalled();
});

it('rejects tokens that fail verification', async () => {
  verifyToken.mockResolvedValue(null);
  const { ctx, req } = context('Bearer forged');
  await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
  expect(verifyToken).toHaveBeenCalledWith('forged');
  expect(req.user).toBeUndefined();
});

it('exposes only the verified user', async () => {
  verifyToken.mockResolvedValue({ id: 'user-1', role: 'staff' });
  const { ctx, req } = context('Bearer good');
  await expect(guard.canActivate(ctx)).resolves.toBe(true);
  expect(req.user).toEqual({ id: 'user-1', role: 'staff' });
});

it('accepts a case-insensitive bearer scheme', async () => {
  verifyToken.mockResolvedValue({ id: 'user-1', role: 'guardian' });
  const { ctx, req } = context('bearer good');
  await expect(guard.canActivate(ctx)).resolves.toBe(true);
  expect(verifyToken).toHaveBeenCalledWith('good');
  expect(req.user).toEqual({ id: 'user-1', role: 'guardian' });
});

it('records the verified identity on the request context', async () => {
  const { updateRequestContext } = jest.requireMock(
    '@iconicedu/api/observability/request-context',
  ) as { updateRequestContext: jest.Mock };
  verifyToken.mockResolvedValue({ id: 'user-1', role: 'staff' });
  await guard.canActivate(context('Bearer good').ctx);
  expect(updateRequestContext).toHaveBeenCalledWith({
    authUserId: 'user-1',
    userRole: 'staff',
  });
});
