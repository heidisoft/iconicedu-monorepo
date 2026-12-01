import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { UserProfileVM } from '@iconicedu/shared-types';
import { ProfileSheet } from './profile-sheet';
import { clearAvatarUriCache } from '@/lib/profile-avatar-url';

const mockNativeSheet = jest.fn();
jest.mock('@/components/sheets/native-sheet', () => ({
  NativeSheet: (props: {
    visible: boolean;
    fullScreen?: boolean;
    expandable?: boolean;
    children: React.ReactNode;
  }) => {
    mockNativeSheet(props);
    return props.visible ? props.children : null;
  },
}));

let mockProfile: { avatar_url?: string | null; hide_role: boolean; hide_status: boolean };
const mockSign = jest.fn();
jest.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) => ({
    data: queryKey[0] === 'profile-visibility' ? mockProfile : null,
  }),
}));
jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: require('@/lib/theme').lightColors }),
}));
jest.mock('./message-item', () => ({
  avatarBgColor: () => '#ccc',
  getInitials: () => 'EX',
}));
jest.mock('@/lib/supabase/client', () => ({
  supabase: { storage: { from: () => ({ createSignedUrl: mockSign }) } },
}));
const user = {
  ids: { id: 'profile-1', orgId: 'org-1', accountId: 'account-1' },
  kind: 'guardian',
  profile: { displayName: 'Example Person', avatar: { source: 'seed', seed: 'example' } },
  prefs: {},
} as UserProfileVM;

beforeEach(() => {
  clearAvatarUriCache();
  mockSign.mockReset();
  mockProfile = {
    avatar_url: 'org-1/profile-1/current.jpg',
    hide_role: true,
    hide_status: true,
  };
  mockSign.mockResolvedValue({
    data: { signedUrl: 'https://example.invalid/signed.jpg' },
    error: null,
  });
});

it('loads the current uploaded photo even when the message contains an old seeded avatar', async () => {
  render(<ProfileSheet visible user={user} onClose={jest.fn()} />);
  const image = await screen.findByLabelText('Example Person');
  expect(image.props.source).toEqual({ uri: 'https://example.invalid/signed.jpg' });
  expect(mockSign).toHaveBeenCalledWith('org-1/profile-1/current.jpg', 3600);
});

it('uses initials if the current photo was removed or cannot load', async () => {
  const view = render(<ProfileSheet visible user={user} onClose={jest.fn()} />);
  const image = await screen.findByLabelText('Example Person');
  fireEvent(image, 'error', { nativeEvent: { error: 'unavailable' } });
  expect(screen.getByText('EX')).toBeTruthy();
  mockProfile = { ...mockProfile, avatar_url: null };
  view.rerender(
    <ProfileSheet
      visible
      user={{
        ...user,
        profile: {
          ...user.profile,
          avatar: { source: 'external', url: 'https://example.invalid/old.jpg' },
        },
      }}
      onClose={jest.fn()}
    />,
  );
  expect(screen.queryByLabelText('Example Person')).toBeNull();
  expect(screen.getByText('EX')).toBeTruthy();
});

it('keeps initials if signing a private photo is denied', async () => {
  mockSign.mockResolvedValue({ data: null, error: { message: 'not accessible' } });
  render(<ProfileSheet visible user={user} onClose={jest.fn()} />);
  await waitFor(() => expect(screen.getByText('EX')).toBeTruthy());
  expect(screen.queryByLabelText('Example Person')).toBeNull();
});

it('opens as a content-sized preview rather than a full-screen page', () => {
  render(<ProfileSheet visible user={user} onClose={jest.fn()} />);
  expect(mockNativeSheet).toHaveBeenLastCalledWith(
    expect.not.objectContaining({ fullScreen: true }),
  );
  expect(mockNativeSheet).toHaveBeenLastCalledWith(
    expect.not.objectContaining({ expandable: true }),
  );
});

it('shows the staff role once, as the chip, not also as a tag on the name', () => {
  mockProfile = { ...mockProfile, hide_role: false };
  render(
    <ProfileSheet
      visible
      user={{ ...user, kind: 'staff' } as UserProfileVM}
      onClose={jest.fn()}
    />,
  );
  expect(screen.queryAllByLabelText('STAFF')).toHaveLength(0);
  expect(screen.queryByTestId('staff-name-indicator')).toBeNull();
  expect(screen.getAllByText(/staff/i)).toHaveLength(1);
});
