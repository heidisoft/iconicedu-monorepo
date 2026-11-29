import { act, renderHook, waitFor } from '@testing-library/react-native';
import { currentReleaseNotes, type ReleaseNotes } from '@/lib/release-notes';
import {
  useWhatsNewReleaseNotes,
  WHATS_NEW_LAST_SEEN_KEY,
} from './use-whats-new-release-notes';

const mockGetItemAsync = jest.fn();
const mockSetItemAsync = jest.fn();

jest.mock('expo-secure-store', () => ({
  getItemAsync: (...args: unknown[]) => mockGetItemAsync(...args),
  setItemAsync: (...args: unknown[]) => mockSetItemAsync(...args),
}));

const releaseNotes: ReleaseNotes = {
  id: 'release-1',
  title: "What's new",
  items: ['New message composer', 'Better class reminders'],
};

describe('useWhatsNewReleaseNotes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSetItemAsync.mockResolvedValue(undefined);
  });

  it('shows the current general release after the previous AI announcement was dismissed', async () => {
    mockGetItemAsync.mockResolvedValue('2026-09-29-ai-messaging');

    const { result } = renderHook(() => useWhatsNewReleaseNotes());

    await waitFor(() => expect(result.current.shouldShow).toBe(true));
    expect(result.current.releaseNotes).toBe(currentReleaseNotes);
    expect(result.current.releaseNotes.requiresAiAssistEligibility).not.toBe(true);

    act(() => result.current.dismiss());
    expect(mockSetItemAsync).toHaveBeenCalledWith(
      WHATS_NEW_LAST_SEEN_KEY,
      currentReleaseNotes.id,
    );
  });

  it('keeps the current release dismissed on the next launch', async () => {
    mockGetItemAsync.mockResolvedValue(currentReleaseNotes.id);

    const { result } = renderHook(() => useWhatsNewReleaseNotes());

    await waitFor(() => expect(mockGetItemAsync).toHaveBeenCalled());
    expect(result.current.shouldShow).toBe(false);
  });

  it('does not show on a fresh install and records the current release as seen', async () => {
    mockGetItemAsync.mockResolvedValue(null);

    const { result } = renderHook(() => useWhatsNewReleaseNotes(releaseNotes));

    await waitFor(() => {
      expect(mockSetItemAsync).toHaveBeenCalledWith(
        WHATS_NEW_LAST_SEEN_KEY,
        releaseNotes.id,
      );
    });
    expect(mockGetItemAsync).toHaveBeenCalledWith(WHATS_NEW_LAST_SEEN_KEY);
    expect(result.current.shouldShow).toBe(false);
  });

  it('still shows after an update from an earlier release', async () => {
    mockGetItemAsync.mockResolvedValue('release-0');

    const { result } = renderHook(() => useWhatsNewReleaseNotes(releaseNotes));

    await waitFor(() => {
      expect(result.current.shouldShow).toBe(true);
    });
  });

  it('does not show when the stored release id matches the current release', async () => {
    mockGetItemAsync.mockResolvedValue(releaseNotes.id);

    const { result } = renderHook(() => useWhatsNewReleaseNotes(releaseNotes));

    await waitFor(() => {
      expect(mockGetItemAsync).toHaveBeenCalledWith(WHATS_NEW_LAST_SEEN_KEY);
    });
    expect(result.current.shouldShow).toBe(false);
  });

  it('stores the release id on dismiss', async () => {
    mockGetItemAsync.mockResolvedValue('release-0');

    const { result } = renderHook(() => useWhatsNewReleaseNotes(releaseNotes));

    await waitFor(() => {
      expect(result.current.shouldShow).toBe(true);
    });

    act(() => {
      result.current.dismiss();
    });

    expect(result.current.shouldShow).toBe(false);
    expect(mockSetItemAsync).toHaveBeenCalledWith(
      WHATS_NEW_LAST_SEEN_KEY,
      releaseNotes.id,
    );
  });

  it('tolerates SecureStore read errors by showing the release notes', async () => {
    mockGetItemAsync.mockRejectedValue(new Error('read failed'));

    const { result } = renderHook(() => useWhatsNewReleaseNotes(releaseNotes));

    await waitFor(() => {
      expect(result.current.shouldShow).toBe(true);
    });
  });

  it('tolerates SecureStore write errors without throwing', async () => {
    mockGetItemAsync.mockResolvedValue('release-0');
    mockSetItemAsync.mockRejectedValue(new Error('write failed'));

    const { result } = renderHook(() => useWhatsNewReleaseNotes(releaseNotes));

    await waitFor(() => {
      expect(result.current.shouldShow).toBe(true);
    });

    expect(() => {
      act(() => {
        result.current.dismiss();
      });
    }).not.toThrow();
    expect(result.current.shouldShow).toBe(false);
  });
});
