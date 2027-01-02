import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ChannelInfoSheet } from './channel-info-sheet';
import type { UserProfileVM } from '@iconicedu/shared-types';

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: require('@/lib/theme').lightColors, isDark: false }),
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/hooks/use-account', () => ({
  useAccount: () => ({ data: { id: 'acc', org_id: 'org' } }),
}));
jest.mock('@/hooks/use-profile', () => ({ useProfile: () => ({ data: { id: 'me' } }) }));
jest.mock('@/hooks/use-join-live-session', () => ({
  useJoinLiveSession: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock('@/hooks/use-mobile-feature-flag', () => ({
  useMobileFeatureFlag: () => false,
}));
jest.mock('@/lib/api/http-client', () => ({
  apiGet: jest.fn((path: string) =>
    Promise.resolve(
      path === '/presence'
        ? [{ profile_id: 'partner-1', display_status: 'online' }]
        : { hide_role: false, hide_status: false },
    ),
  ),
}));
jest.mock('@/lib/supabase/client', () => {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  Object.assign(chain, {
    select: self,
    eq: self,
    in: self,
    is: self,
    order: self,
    limit: self,
    then: (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null }),
  });
  return {
    supabase: {
      from: () => chain,
      storage: { from: () => ({ createSignedUrl: jest.fn() }) },
    },
  };
});

const partner = {
  ids: { id: 'partner-1', orgId: 'org' },
  kind: 'educator',
  profile: { displayName: 'Denise R' },
  prefs: { timezone: 'America/New_York' },
  subjects: ['ELA'],
} as UserProfileVM;

function renderDm(dmSupervision?: { childName?: string | null } | null) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })}
    >
      <ChannelInfoSheet
        visible
        kind="dm"
        channelId="dm-1"
        title="Denise R"
        subtitle="Direct Message"
        avatarSeed="denise"
        avatarRole="educator"
        dmPartner={partner}
        dmSupervision={dmSupervision}
        messages={[]}
        onClose={jest.fn()}
      />
    </QueryClientProvider>,
  );
}

describe('ChannelInfoSheet — direct message', () => {
  it('shows the other person like the profile preview, with useful details', async () => {
    renderDm();
    expect(screen.getByText('Denise R')).toBeTruthy();
    expect(await screen.findByText('Teacher')).toBeTruthy();
    expect(screen.getByText('Current local time')).toBeTruthy();
    expect(screen.getByText('Last seen')).toBeTruthy();
    expect(screen.getByText('Online now')).toBeTruthy();
    expect(screen.getByText('Subjects')).toBeTruthy();
    expect(screen.getByText('ELA')).toBeTruthy();
  });

  it('drops the redundant "Direct Message" type row and subtitle', () => {
    renderDm();
    expect(screen.queryByText('Direct Message')).toBeNull();
    expect(screen.queryByText('Type')).toBeNull();
  });

  it('notes supervised conversations', () => {
    renderDm({ childName: 'Ava' });
    expect(screen.getByText('Supervised')).toBeTruthy();
    expect(screen.getByText('For Ava')).toBeTruthy();
  });
});
