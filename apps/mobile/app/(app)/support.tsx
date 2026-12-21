import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChevronLeft } from 'lucide-react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import type { SupportQueueView } from '@iconicedu/shared-types';
import {
  MySupportRequestList,
  SupportQueueList,
} from '@/components/support/support-request-lists';
import { FamilyContactsCard } from '@/components/home/family-contacts-card';
import { QueryError } from '@/components/errors/query-error';
import { useAccount } from '@/hooks/use-account';
import { useOrgPermissions } from '@/hooks/use-org-permissions';
import { useProfile } from '@/hooks/use-profile';
import { useMobileFeatureFlag } from '@/hooks/use-mobile-feature-flag';
import {
  fetchMySupportRequests,
  fetchSupportQueue,
  reopenMySupportRequest,
  updateSupportRequest,
} from '@/lib/api/support/requests';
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
    body: { paddingVertical: 8 },
    intro: {
      fontSize: 14,
      color: C.textMuted,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    contacts: { paddingHorizontal: 16, paddingVertical: 8 },
    empty: { fontSize: 15, color: C.textMuted, textAlign: 'center', paddingVertical: 32 },
  });
}

/**
 * Support (ADR-028 §7). People who answer support see the queue, or one family's requests
 * when opened from My families; everyone else sees their own. The API checks again.
 */
export default function SupportScreen() {
  const router = useRouter();
  const { familyId, familyName } = useLocalSearchParams<{
    familyId?: string;
    familyName?: string;
  }>();
  const { colors } = useTheme();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const enabled = useMobileFeatureFlag(mobileFeatureFlagKeys.enableSupportQueue);
  const { can, isReady } = useOrgPermissions();
  const staff = isReady && can('support.answer');
  const requester = isReady && !staff;
  const { data: account } = useAccount();
  const { data: profile } = useProfile();
  const orgId = account?.org_id ?? '';
  const profileId =
    ((profile as Record<string, unknown> | undefined)?.id as string | undefined) ?? '';
  const parent = (profile as { kind?: string } | undefined)?.kind === 'guardian';
  const [view, setView] = useState<SupportQueueView>(familyId ? 'open' : 'unassigned');

  const queue = useQuery({
    queryKey: ['supportQueue', orgId, view, familyId ?? null] as const,
    queryFn: () => fetchSupportQueue(orgId, view, familyId),
    enabled: enabled && staff && !!orgId,
  });
  const mine = useQuery({
    queryKey: ['mySupportRequests', orgId, profileId] as const,
    queryFn: () => fetchMySupportRequests(orgId, profileId),
    enabled: enabled && requester && !!profileId,
  });

  const openChannel = (channelId: string) => router.push(`/channel/${channelId}`);
  const change = async (
    requestId: string,
    changes: { assigneeProfileId?: string; status?: 'open' | 'resolved' },
  ) => {
    await updateSupportRequest(requestId, { orgId, ...changes });
    await queue.refetch();
  };

  const content = () => {
    if (!enabled) return <Text style={s.empty}>{"Support isn't available yet."}</Text>;
    if (requester) {
      if (mine.isError) return <QueryError onRetry={() => void mine.refetch()} />;
      if (mine.isPending) return null;
      return (
        <>
          <Text style={s.intro}>
            Your questions to support. Ask a new one in the support channel.
          </Text>
          {parent ? (
            <View style={s.contacts}>
              <FamilyContactsCard orgId={orgId} profileId={profileId} />
            </View>
          ) : null}
          <MySupportRequestList
            requests={mine.data}
            colors={colors}
            onOpen={(request) => openChannel(request.channelId)}
            onReopen={async (requestId) => {
              await reopenMySupportRequest(orgId, profileId, requestId);
              await mine.refetch();
            }}
          />
        </>
      );
    }
    if (queue.isError) return <QueryError onRetry={() => void queue.refetch()} />;
    if (queue.isPending) return null;
    return (
      <SupportQueueList
        queue={queue.data}
        view={view}
        colors={colors}
        meProfileId={profileId}
        onView={setView}
        onOpen={(request) => openChannel(request.channelId)}
        onTake={(requestId) => change(requestId, { assigneeProfileId: profileId })}
        onResolve={(requestId) => change(requestId, { status: 'resolved' })}
        onReopen={(requestId) => change(requestId, { status: 'open' })}
      />
    );
  };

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
        <Text style={s.navTitle}>
          {requester ? 'My requests' : (familyId && familyName) || 'Support'}
        </Text>
      </View>
      <ScrollView contentContainerStyle={s.body}>{content()}</ScrollView>
    </SafeAreaView>
  );
}
