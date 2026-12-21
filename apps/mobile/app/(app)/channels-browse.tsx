import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChevronLeft } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ChannelDirectoryList } from '@/components/messages/channel-directory-list';
import { QueryError } from '@/components/errors/query-error';
import { useAccount } from '@/hooks/use-account';
import { useProfile } from '@/hooks/use-profile';
import { useMobileFeatureFlag } from '@/hooks/use-mobile-feature-flag';
import { fetchChannelDirectory, leaveChannel } from '@/lib/api/channel/directory';
import { joinConversation } from '@/lib/api/channel/queries';
import { mobileFeatureFlagKeys } from '@/lib/feature-flags';
import { useTheme } from '@/providers/theme-provider';
import type { AppColors } from '@/lib/theme';

function makeStyles(C: AppColors) {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: C.pageBg },
    nav: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 8,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: C.border,
    },
    navBack: { padding: 8, borderRadius: 8 },
    navTitle: { flex: 1, fontSize: 19, fontWeight: '700', color: C.text, marginLeft: 4 },
    body: { padding: 16, gap: 12 },
    intro: { fontSize: 14, color: C.textMuted },
    link: { minHeight: 44, justifyContent: 'center' },
    linkText: { fontSize: 15, fontWeight: '600', color: C.action },
    empty: { fontSize: 15, color: C.textMuted, textAlign: 'center', paddingVertical: 32 },
  });
}

/** Browse open channels (ADR-028 §8): join, open or leave them. */
export default function ChannelsBrowseScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const enabled = useMobileFeatureFlag(mobileFeatureFlagKeys.enableChannelDirectory);
  const { data: account } = useAccount();
  const { data: profile } = useProfile();
  const orgId = account?.org_id ?? '';
  const profileId =
    ((profile as Record<string, unknown> | undefined)?.id as string | undefined) ?? '';

  const directory = useQuery({
    queryKey: ['channelDirectory', orgId, profileId] as const,
    queryFn: () => fetchChannelDirectory(orgId, profileId),
    enabled: enabled && !!orgId && !!profileId,
  });

  const community =
    useMobileFeatureFlag(mobileFeatureFlagKeys.enableCommunityChannels) &&
    (profile as { kind?: string } | undefined)?.kind !== 'child';

  const openChannel = (channelId: string) => router.push(`/channel/${channelId}`);

  return (
    <SafeAreaView style={s.safe}>
      <View style={s.nav}>
        <TouchableOpacity
          style={s.navBack}
          onPress={() => router.back()}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <ChevronLeft size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={s.navTitle}>Browse channels</Text>
      </View>
      <ScrollView contentContainerStyle={s.body}>
        {!enabled ? (
          <Text style={s.empty}>{"Browsing channels isn't available yet."}</Text>
        ) : directory.isError ? (
          <QueryError onRetry={() => void directory.refetch()} />
        ) : directory.isPending ? null : directory.data.length === 0 ? (
          <Text style={s.empty}>There are no open channels for you to join yet.</Text>
        ) : (
          <>
            <Text style={s.intro}>Open channels you can join. Leave any time.</Text>
            {community ? (
              <TouchableOpacity
                accessibilityRole="link"
                accessibilityLabel="Your community"
                accessibilityHint="Your waiting posts, pages with your words, and people you blocked"
                onPress={() => router.push('/community')}
                style={s.link}
              >
                <Text style={s.linkText}>Your community</Text>
              </TouchableOpacity>
            ) : null}
            <ChannelDirectoryList
              entries={directory.data}
              colors={colors}
              onOpen={openChannel}
              onJoin={async (channelId, agreedToRules) => {
                await joinConversation(orgId, channelId, profileId, agreedToRules);
                openChannel(channelId);
              }}
              onLeave={async (channelId) => {
                await leaveChannel(orgId, channelId, profileId);
                await directory.refetch();
              }}
            />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
