import React, { useMemo } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import type { StaffAssignmentRole } from '@iconicedu/shared-types';
import { QueryError } from '@/components/errors/query-error';
import { useMobileFeatureFlag } from '@/hooks/use-mobile-feature-flag';
import { TimeAwaySection } from '@/components/home/time-away-section';
import { useMyAssignedWork } from '@/hooks/use-my-assigned-work';
import { useOrgPermissions } from '@/hooks/use-org-permissions';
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
    body: { paddingBottom: 32 },
    section: {
      fontSize: 13,
      fontWeight: '700',
      color: C.textMuted,
      paddingHorizontal: 16,
      paddingTop: 20,
      paddingBottom: 6,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minHeight: 60,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: C.border,
    },
    rowText: { flex: 1, minWidth: 0, gap: 2 },
    title: { fontSize: 16, fontWeight: '600', color: C.text },
    detail: { fontSize: 14, color: C.textMuted },
    role: { fontSize: 13, fontWeight: '600', color: C.textMuted },
    empty: {
      fontSize: 15,
      color: C.textMuted,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    notice: { fontSize: 15, color: C.textMuted, textAlign: 'center', padding: 32 },
    loading: { padding: 32 },
  });
}

/**
 * The families and classrooms a staff member looks after (ADR-029). A classroom opens its
 * conversation, a family its support requests; each only when their role allows it.
 */
export default function AssignmentsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const { enabled, orgId, query } = useMyAssignedWork();
  const { can } = useOrgPermissions();
  const supportQueue = useMobileFeatureFlag(mobileFeatureFlagKeys.enableSupportQueue);
  const canOpenFamily = supportQueue && can('support.answer');

  const row = (
    key: string,
    title: string,
    detail: string | null,
    role: StaffAssignmentRole,
    hint: string,
    open: (() => void) | null,
  ) => {
    const roleLabel = role === 'lead' ? 'Lead' : 'Team';
    return (
      <TouchableOpacity
        key={key}
        style={s.row}
        disabled={!open}
        onPress={open ?? undefined}
        accessibilityRole={open ? 'button' : 'text'}
        accessibilityLabel={[title, detail, roleLabel].filter(Boolean).join(', ')}
        accessibilityHint={open ? hint : undefined}
      >
        <View style={s.rowText}>
          <Text style={s.title} numberOfLines={1}>
            {title}
          </Text>
          {detail ? (
            <Text style={s.detail} numberOfLines={1}>
              {detail}
            </Text>
          ) : null}
        </View>
        <Text style={s.role}>{roleLabel}</Text>
        {open ? <ChevronRight size={18} color={colors.textMuted} /> : null}
      </TouchableOpacity>
    );
  };

  const content = () => {
    if (!enabled) return <Text style={s.notice}>{"This isn't available yet."}</Text>;
    if (query.isPending) {
      return <ActivityIndicator style={s.loading} color={colors.text} />;
    }
    if (!query.data) return <QueryError onRetry={() => void query.refetch()} />;
    const { families, classrooms, away } = query.data;
    if (!families && !classrooms) {
      return (
        <Text style={s.notice}>{"Your role can't see families or classrooms."}</Text>
      );
    }
    return (
      <>
        {families ? (
          <View>
            <Text style={s.section} accessibilityRole="header">
              Families
            </Text>
            {families.length ? (
              families.map((family) =>
                row(
                  family.familyId,
                  family.displayName,
                  family.guardians.map((g) => g.displayName).join(', ') || null,
                  family.role,
                  'Opens their support requests',
                  canOpenFamily
                    ? () =>
                        router.push({
                          pathname: '/support',
                          params: {
                            familyId: family.familyId,
                            familyName: family.displayName,
                          },
                        })
                    : null,
                ),
              )
            ) : (
              <Text style={s.empty}>No families yet.</Text>
            )}
          </View>
        ) : null}
        {classrooms ? (
          <View>
            <Text style={s.section} accessibilityRole="header">
              Classrooms
            </Text>
            {classrooms.length ? (
              classrooms.map((classroom) =>
                row(
                  classroom.learningSpaceId,
                  classroom.title,
                  classroom.subject,
                  classroom.role,
                  'Opens the classroom',
                  classroom.channelId
                    ? () => router.push(`/spaces/${classroom.channelId}`)
                    : null,
                ),
              )
            ) : (
              <Text style={s.empty}>No classrooms yet.</Text>
            )}
          </View>
        ) : null}
        <TimeAwaySection
          orgId={orgId}
          periods={away}
          onChanged={() => void query.refetch()}
        />
      </>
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
        <Text style={s.navTitle}>My families and classrooms</Text>
      </View>
      <ScrollView
        contentContainerStyle={s.body}
        refreshControl={
          <RefreshControl
            refreshing={query.isRefetching}
            onRefresh={() => void query.refetch()}
            tintColor={colors.text}
          />
        }
      >
        {content()}
      </ScrollView>
    </SafeAreaView>
  );
}
