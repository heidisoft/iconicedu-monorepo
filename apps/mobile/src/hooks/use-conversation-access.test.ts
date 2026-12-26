import { renderHook, act } from '@testing-library/react-native';
import { NO_CONVERSATION_ACCESS } from '@iconicedu/shared-types';
import { useConversationAccess } from './use-conversation-access';

const mockUseQuery = jest.fn();
const mockInvalidate = jest.fn(async () => {});
const mockJoin = jest.fn(async () => {});

jest.mock('@tanstack/react-query', () => ({
  useQuery: (options: unknown) => mockUseQuery(options),
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));
jest.mock('@/lib/api/queries', () => ({
  fetchConversationAccess: jest.fn(),
  joinConversation: (...args: unknown[]) => mockJoin(...(args as [])),
}));

const target = { orgId: 'org-1', channelId: 'chan-1', profileId: 'prof-1' };

describe('useConversationAccess', () => {
  it('leaves ordinary controls on until the API answers, but not moderation', () => {
    mockUseQuery.mockReturnValue({ data: undefined });
    const { result } = renderHook(() => useConversationAccess(target));
    expect(result.current).toMatchObject({
      isReadOnly: false,
      canPost: true,
      canPin: false,
      canModerate: false,
    });
  });

  it('keeps a member who cannot post taking part, and an observer read only', () => {
    const quiet = { ...NO_CONVERSATION_ACCESS, mode: 'member', isMember: true };
    mockUseQuery.mockReturnValue({ data: { ...quiet, reason: 'staff_only' } });
    const { result, rerender } = renderHook(() => useConversationAccess(target));
    expect(result.current).toMatchObject({ isReadOnly: false, canPost: false });

    mockUseQuery.mockReturnValue({
      data: { ...NO_CONVERSATION_ACCESS, mode: 'observer', reason: 'observer' },
    });
    rerender({});
    expect(result.current.isReadOnly).toBe(true);
  });

  it('joins, then reloads what joining opens', async () => {
    mockUseQuery.mockReturnValue({ data: undefined });
    const { result } = renderHook(() => useConversationAccess(target));
    await act(() => result.current.join());
    expect(mockJoin).toHaveBeenCalledWith('org-1', 'chan-1', 'prof-1', false);
    expect(mockInvalidate).toHaveBeenCalled();
  });
});
