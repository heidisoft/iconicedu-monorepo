import { act, renderHook } from '@testing-library/react-native';
import { useInstantSend } from './use-instant-send';

const mockFlags: Record<string, boolean> = {};
jest.mock('@/hooks/use-mobile-feature-flag', () => ({
  useMobileFeatureFlag: (key: string) => mockFlags[key] ?? false,
}));

function setup(overrides: Partial<Parameters<typeof useInstantSend>[0]> = {}) {
  const addOptimisticMessage = jest.fn();
  const dropOptimisticMessage = jest.fn();
  const { result } = renderHook(() =>
    useInstantSend({
      orgId: 'org-1',
      profileId: 'me',
      senderName: 'Me',
      messages: [],
      addOptimisticMessage,
      dropOptimisticMessage,
      sendingMessageIds: new Set(['in-flight']),
      ...overrides,
    }),
  );
  return { result, addOptimisticMessage, dropOptimisticMessage };
}

describe('useInstantSend', () => {
  beforeEach(() => {
    for (const key of Object.keys(mockFlags)) delete mockFlags[key];
  });

  it('does nothing while the flag is off', () => {
    const { result, addOptimisticMessage } = setup();
    expect(result.current.begin({ text: 'hello' })).toBeNull();
    expect(addOptimisticMessage).not.toHaveBeenCalled();
  });

  it('adds the message under the id it will be sent with, and rolls back', () => {
    mockFlags['enable-mobile-instant-send'] = true;
    const { result, addOptimisticMessage, dropOptimisticMessage } = setup();

    let handle: ReturnType<typeof result.current.begin> = null;
    act(() => {
      handle = result.current.begin({ text: 'hello', clientMessageId: 'client-1' });
    });

    expect(handle!.clientMessageId).toBe('client-1');
    expect(addOptimisticMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        ids: { id: 'client-1', orgId: 'org-1' },
        content: { text: 'hello' },
      }),
    );
    handle!.rollback();
    expect(dropOptimisticMessage).toHaveBeenCalledWith('client-1');
  });

  it('generates a client id when the composer did not provide one', () => {
    mockFlags['enable-mobile-instant-send'] = true;
    const { result } = setup();
    expect(result.current.begin({ text: 'hello' })?.clientMessageId).toMatch(
      /^[0-9a-f-]{36}$/,
    );
  });

  it('skips blank text and missing identity', () => {
    mockFlags['enable-mobile-instant-send'] = true;
    expect(setup().result.current.begin({ text: '   ' })).toBeNull();
    expect(setup({ profileId: '' }).result.current.begin({ text: 'hi' })).toBeNull();
  });

  it('reports messages that are still on their way', () => {
    const { result } = setup();
    expect(result.current.isSending('in-flight')).toBe(true);
    expect(result.current.isSending('confirmed')).toBe(false);
  });
});
