import React, { useMemo } from 'react';
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChevronLeft } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { AuditEventRow, auditWhen } from '@/components/audit/audit-event-row';
import { useAccount } from '@/hooks/use-account';
import { useMobileFeatureFlag } from '@/hooks/use-mobile-feature-flag';
import { fetchMyActivity, fetchMySignIns } from '@/lib/api/audit';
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
    navTitle: {
      flex: 1,
      fontSize: 19,
      fontWeight: '700',
      color: C.text,
      textAlign: 'center',
      marginRight: 40,
    },
    list: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 48 },
    intro: { fontSize: 14, color: C.textMuted, paddingBottom: 12 },
    row: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.card,
      padding: 14,
      marginBottom: 8,
      gap: 4,
    },
    summary: { fontSize: 15, fontWeight: '600', color: C.text },
    meta: { fontSize: 13, color: C.textMuted },
    empty: { fontSize: 15, color: C.textMuted, textAlign: 'center', paddingTop: 40 },
    more: { paddingVertical: 14, alignItems: 'center' },
    sectionLabel: {
      fontSize: 13,
      fontWeight: '700',
      color: C.textFaint,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      paddingTop: 20,
      paddingBottom: 8,
    },
    hint: { fontSize: 13, color: C.textMuted, paddingTop: 4 },
    moreText: { fontSize: 15, fontWeight: '600', color: C.text },
  });
}

/** Your activity (ADR-031). Reviews of private messages are never listed. */
export default function ActivityScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const enabled = useMobileFeatureFlag(mobileFeatureFlagKeys.enableActivityHistory);
  const { data: account } = useAccount();
  const orgId = account?.org_id ?? '';

  const activity = useInfiniteQuery({
    queryKey: ['myActivity', orgId] as const,
    queryFn: ({ pageParam }) => fetchMyActivity(orgId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: enabled && !!orgId,
  });
  const events = activity.data?.pages.flatMap((page) => page.events) ?? [];
  const signIns = useQuery({
    queryKey: ['mySignIns', orgId] as const,
    queryFn: () => fetchMySignIns(orgId),
    enabled: enabled && !!orgId,
  });

  return (
    <SafeAreaView style={s.safe} edges={['top']}>
      <View style={s.nav}>
        <TouchableOpacity
          style={s.navBack}
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <ChevronLeft size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={s.navTitle}>Your activity</Text>
      </View>
      {!enabled ? (
        <Text style={s.empty}>Your activity isn’t available yet.</Text>
      ) : activity.isPending ? (
        <ActivityIndicator style={{ marginTop: 40 }} accessibilityLabel="Loading" />
      ) : activity.isError ? (
        <Text style={s.empty}>Your activity couldn’t load. Pull back and try again.</Text>
      ) : (
        <FlatList
          contentContainerStyle={s.list}
          data={events}
          keyExtractor={(event) => event.id}
          ListHeaderComponent={
            <Text style={s.intro}>
              Changes you made, and changes made to your account, your children or your
              family’s billing.
            </Text>
          }
          ListEmptyComponent={<Text style={s.empty}>Nothing yet.</Text>}
          renderItem={({ item }) => <AuditEventRow event={item} />}
          ListFooterComponent={
            <>
              {activity.hasNextPage ? (
                <TouchableOpacity
                  style={s.more}
                  onPress={() => void activity.fetchNextPage()}
                  disabled={activity.isFetchingNextPage}
                  accessibilityRole="button"
                >
                  <Text style={s.moreText}>
                    {activity.isFetchingNextPage ? 'Loading…' : 'Show older'}
                  </Text>
                </TouchableOpacity>
              ) : null}
              {signIns.data?.available ? (
                <View>
                  <Text style={s.sectionLabel} accessibilityRole="header">
                    Sign-ins
                  </Text>
                  {signIns.data.events.length === 0 ? (
                    <Text style={s.meta}>No recent sign-ins.</Text>
                  ) : (
                    signIns.data.events.map((event) => (
                      <View key={event.id} style={s.row}>
                        <Text style={s.summary}>{event.summary}</Text>
                        <Text style={s.meta}>
                          {auditWhen(event.occurredAt)}
                          {event.ipAddress ? ` · ${event.ipAddress}` : ''}
                        </Text>
                      </View>
                    ))
                  )}
                  <Text style={s.hint}>
                    Don’t recognise one? Change your password and sign out everywhere.
                  </Text>
                </View>
              ) : null}
            </>
          }
        />
      )}
    </SafeAreaView>
  );
}
