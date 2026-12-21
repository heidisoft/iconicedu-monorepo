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
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { isAuditHistoryTarget } from '@iconicedu/shared-types';
import { AuditEventRow } from '@/components/audit/audit-event-row';
import { useAccount } from '@/hooks/use-account';
import { useMobileFeatureFlag } from '@/hooks/use-mobile-feature-flag';
import { fetchRecordHistory } from '@/lib/api/audit';
import { mobileFeatureFlagKeys } from '@/lib/feature-flags';
import type { AppColors } from '@/lib/theme';
import { useTheme } from '@/providers/theme-provider';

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
    list: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 48 },
    intro: { fontSize: 14, color: C.textMuted, paddingBottom: 12 },
    empty: { fontSize: 15, color: C.textMuted, textAlign: 'center', paddingTop: 40 },
    more: { paddingVertical: 14, alignItems: 'center' },
    moreText: { fontSize: 15, fontWeight: '600', color: C.text },
  });
}

/**
 * A family's or classroom's History (ADR-031), opened from My families. The API shows
 * only what the reader's permissions cover, and never safeguarding reviews.
 */
export default function RecordHistoryScreen() {
  const router = useRouter();
  const { target, id, title } = useLocalSearchParams<{
    target?: string;
    id?: string;
    title?: string;
  }>();
  const { colors } = useTheme();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const enabled = useMobileFeatureFlag(mobileFeatureFlagKeys.enableActivityHistory);
  const { data: account } = useAccount();
  const orgId = account?.org_id ?? '';
  const valid = isAuditHistoryTarget(target) && !!id;

  const history = useInfiniteQuery({
    queryKey: ['recordHistory', orgId, target, id] as const,
    queryFn: ({ pageParam }) =>
      fetchRecordHistory(orgId, target as 'family' | 'classroom', id!, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: enabled && valid && !!orgId,
  });
  const events = history.data?.pages.flatMap((page) => page.events) ?? [];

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
        <Text style={s.navTitle} numberOfLines={1}>
          {title ? `History · ${title}` : 'History'}
        </Text>
      </View>
      {!enabled || !valid ? (
        <Text style={s.empty}>History isn’t available here.</Text>
      ) : history.isPending ? (
        <ActivityIndicator style={{ marginTop: 40 }} accessibilityLabel="Loading" />
      ) : history.isError ? (
        <Text style={s.empty}>The history couldn’t load. Go back and try again.</Text>
      ) : (
        <FlatList
          contentContainerStyle={s.list}
          data={events}
          keyExtractor={(event) => event.id}
          ListHeaderComponent={
            <Text style={s.intro}>
              {target === 'family'
                ? 'Changes to this family, its people and its billing that you can see.'
                : 'Changes to this classroom that you can see.'}
            </Text>
          }
          ListEmptyComponent={<Text style={s.empty}>Nothing recorded yet.</Text>}
          renderItem={({ item }) => <AuditEventRow event={item} />}
          ListFooterComponent={
            history.hasNextPage ? (
              <TouchableOpacity
                style={s.more}
                onPress={() => void history.fetchNextPage()}
                disabled={history.isFetchingNextPage}
                accessibilityRole="button"
              >
                <Text style={s.moreText}>
                  {history.isFetchingNextPage ? 'Loading…' : 'Show older'}
                </Text>
              </TouchableOpacity>
            ) : null
          }
        />
      )}
    </SafeAreaView>
  );
}
