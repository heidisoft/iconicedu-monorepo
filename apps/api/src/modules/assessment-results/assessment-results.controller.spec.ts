import { ForbiddenException } from '@nestjs/common';
import { AssessmentResultsController } from './assessment-results.controller';
import type { AssessmentResultsService } from './assessment-results.service';
import type { AuthService } from '@iconicedu/api/modules/auth/auth.service';
import {
  requireAssessmentSessionAccess,
  requireAssessmentSessionManager,
} from '@iconicedu/api/modules/assessments/assessment-access';

jest.mock('@iconicedu/api/modules/assessments/assessment-access', () => ({
  requireAssessmentSessionAccess: jest.fn(),
  requireAssessmentSessionManager: jest.fn(),
}));

const service = {
  getResult: jest.fn(async () => ({ id: 'result' })),
  getReport: jest.fn(async () => ({ summary: 'report' })),
  computeResult: jest.fn(async () => ({ id: 'computed' })),
  gradeItem: jest.fn(async () => undefined),
};
const verifyAuthorizationHeader = jest.fn();
const controller = new AssessmentResultsController(
  service as unknown as AssessmentResultsService,
  { verifyAuthorizationHeader } as unknown as AuthService,
);
const req = (authorization?: string) => ({ headers: { authorization } });

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(requireAssessmentSessionAccess).mockResolvedValue({
    sessionId: 's',
    orgId: 'o',
    anonymous: false,
  });
});

describe.each([
  ['getResult', () => controller.getResult(req('Bearer t'), 'sess-1'), 'getResult'],
  [
    'getReport',
    () => controller.getReport(req('Bearer t'), 'sess-1', 'tutor'),
    'getReport',
  ],
  [
    'computeResult',
    () => controller.computeResult(req('Bearer t'), 'sess-1'),
    'computeResult',
  ],
] as const)('%s', (_name, call, method) => {
  it('checks session access with the verified caller before reading', async () => {
    verifyAuthorizationHeader.mockResolvedValue({ id: 'auth-1', role: 'guardian' });
    await call();
    expect(verifyAuthorizationHeader).toHaveBeenCalledWith('Bearer t');
    expect(requireAssessmentSessionAccess).toHaveBeenCalledWith('auth-1', 'sess-1');
    expect(service[method]).toHaveBeenCalled();
  });

  it('passes no identity for unverified tokens and stops when access is denied', async () => {
    verifyAuthorizationHeader.mockResolvedValue(null);
    jest
      .mocked(requireAssessmentSessionAccess)
      .mockRejectedValue(new ForbiddenException());
    await expect(call()).rejects.toBeInstanceOf(ForbiddenException);
    expect(requireAssessmentSessionAccess).toHaveBeenCalledWith(undefined, 'sess-1');
    expect(service[method]).not.toHaveBeenCalled();
  });
});

describe('gradeItem', () => {
  const authed = { user: { id: 'auth-staff' }, headers: {} } as never;

  it('requires an assessment manager of the session org', async () => {
    jest.mocked(requireAssessmentSessionManager).mockResolvedValue({} as never);
    await controller.gradeItem(authed, 'sess-1', 'item-1', { score: 3 });
    expect(requireAssessmentSessionManager).toHaveBeenCalledWith(
      'auth-staff',
      'sess-1',
      'assessments.grade',
    );
    expect(service.gradeItem).toHaveBeenCalledWith('sess-1', 'item-1', 3);
  });

  it('does not grade when the caller is not a manager', async () => {
    jest
      .mocked(requireAssessmentSessionManager)
      .mockRejectedValue(new ForbiddenException());
    await expect(
      controller.gradeItem(authed, 'sess-1', 'item-1', { score: 3 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.gradeItem).not.toHaveBeenCalled();
  });
});
