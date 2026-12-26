import { renderHook } from '@testing-library/react-native';
import { useOrgPermissions } from './use-org-permissions';

const mockUseQuery = jest.fn();
const mockGetMyOrgAccess = jest.fn();
let mockAccount: { org_id?: string } | null = { org_id: 'org-1' };

jest.mock('@tanstack/react-query', () => ({
  useQuery: (options: unknown) => mockUseQuery(options),
}));
jest.mock('@/hooks/use-account', () => ({
  useAccount: () => ({ data: mockAccount }),
}));
jest.mock('@/lib/api/org-access', () => ({
  getMyOrgAccess: (orgId: string) => mockGetMyOrgAccess(orgId),
}));

describe('useOrgPermissions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAccount = { org_id: 'org-1' };
  });

  it('asks the API for the current org’s permissions and answers from them', () => {
    mockUseQuery.mockReturnValue({
      data: { permissions: ['channels.archive'] },
      isPending: false,
    });
    const { result } = renderHook(() => useOrgPermissions());
    const options = mockUseQuery.mock.calls[0][0] as {
      queryKey: unknown;
      queryFn: () => unknown;
      enabled: boolean;
    };
    expect(options.queryKey).toEqual(['orgAccess', 'org-1']);
    expect(options.enabled).toBe(true);
    options.queryFn();
    expect(mockGetMyOrgAccess).toHaveBeenCalledWith('org-1');
    expect(result.current.isReady).toBe(true);
    expect(result.current.can('channels.archive')).toBe(true);
    expect(result.current.can('messages.moderate')).toBe(false);
  });

  it('counts the team permissions in use only where asked, somewhere', () => {
    mockUseQuery.mockReturnValue({
      data: {
        permissions: ['users.view'],
        teamPermissions: ['classrooms.attendance', 'messages.view'],
      },
      isPending: false,
    });
    const { result } = renderHook(() => useOrgPermissions());
    expect(result.current.can('classrooms.attendance')).toBe(false);
    expect(result.current.canSomewhere('classrooms.attendance')).toBe(true);
    expect(result.current.canSomewhere('users.view')).toBe(true);
    // Holds only inside a classroom's channel, so it opens no area (ADR-037).
    expect(result.current.canSomewhere('messages.view')).toBe(false);
  });

  it('allows nothing and is not ready while permissions load', () => {
    mockUseQuery.mockReturnValue({ data: undefined, isPending: true });
    const { result } = renderHook(() => useOrgPermissions());
    expect(result.current.isReady).toBe(false);
    expect(result.current.can('channels.archive')).toBe(false);
  });

  it('allows nothing if loading failed, so the member view is shown', () => {
    mockUseQuery.mockReturnValue({ data: undefined, isPending: false, isError: true });
    const { result } = renderHook(() => useOrgPermissions());
    expect(result.current.isReady).toBe(true);
    expect(result.current.can('classrooms.attendance')).toBe(false);
  });

  it('does not query without an org', () => {
    mockAccount = null;
    mockUseQuery.mockReturnValue({ data: undefined, isPending: true });
    const { result } = renderHook(() => useOrgPermissions());
    expect((mockUseQuery.mock.calls[0][0] as { enabled: boolean }).enabled).toBe(false);
    expect(result.current.isReady).toBe(false);
  });
});
