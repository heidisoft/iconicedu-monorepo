import { useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  SUPPORT_CATEGORY_DETAILS,
  SUPPORT_QUEUE_VIEW_LABELS,
  SUPPORT_STATUS_LABELS,
  SUPPORT_STATUS_REQUESTER_LABELS,
  isSupportRequestOverdue,
  shownSupportQueueViews,
  type MySupportRequestVM,
  type SupportQueueResponse,
  type SupportQueueView,
  type SupportRequestVM,
} from '@iconicedu/shared-types';
import type { AppColors } from '@/lib/theme';

type Act = (id: string) => Promise<void>;

function useBusy() {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (id: string, action: Act) => {
    setBusyId(id);
    setError(null);
    try {
      await action(id);
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'Something went wrong. Try again.',
      );
    } finally {
      setBusyId(null);
    }
  };
  return { busyId, error, run };
}

function Chip({
  label,
  onPress,
  colors,
  primary = false,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  colors: AppColors;
  primary?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      style={[
        styles.button,
        primary
          ? { backgroundColor: colors.action }
          : { borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth },
      ]}
    >
      <Text
        style={[
          styles.buttonText,
          { color: primary ? colors.actionForeground : colors.text },
        ]}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
}

/** The staff queue: views with counts, then each request with Take it and Resolve. */
export function SupportQueueList({
  queue,
  view,
  colors,
  meProfileId,
  onView,
  onTake,
  onResolve,
  onReopen,
  onOpen,
}: {
  queue: SupportQueueResponse;
  view: SupportQueueView;
  colors: AppColors;
  meProfileId: string;
  onView: (view: SupportQueueView) => void;
  onTake: Act;
  onResolve: Act;
  onReopen: Act;
  onOpen: (request: SupportRequestVM) => void;
}) {
  const { busyId, error, run } = useBusy();
  return (
    <View>
      <View style={styles.tabs} accessibilityRole="tablist">
        {shownSupportQueueViews(queue, view).map((key) => (
          <TouchableOpacity
            key={key}
            accessibilityRole="tab"
            accessibilityState={{ selected: view === key }}
            accessibilityLabel={`${SUPPORT_QUEUE_VIEW_LABELS[key]}, ${queue.counts[key]}`}
            onPress={() => onView(key)}
            style={[
              styles.tab,
              view === key
                ? { backgroundColor: colors.action }
                : { borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth },
            ]}
          >
            <Text
              style={[
                styles.tabText,
                { color: view === key ? colors.actionForeground : colors.text },
              ]}
            >
              {SUPPORT_QUEUE_VIEW_LABELS[key]} {queue.counts[key]}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
      {error ? (
        <Text accessibilityRole="alert" style={[styles.error, { color: colors.warning }]}>
          {error}
        </Text>
      ) : null}
      {queue.requests.length ? (
        queue.requests.map((request) => (
          <View
            key={request.id}
            style={[styles.row, { borderBottomColor: colors.border }]}
          >
            <Text style={[styles.meta, { color: colors.textMuted }]}>
              {SUPPORT_STATUS_LABELS[request.status]} ·{' '}
              {SUPPORT_CATEGORY_DETAILS[request.category].label}
              {isSupportRequestOverdue(request) ? ' · No reply yet' : ''}
            </Text>
            <Text style={[styles.title, { color: colors.text }]} numberOfLines={2}>
              {request.snippet ?? 'No words, only files'}
            </Text>
            <Text style={[styles.meta, { color: colors.textMuted }]}>
              {request.requester.displayName} ·{' '}
              {request.assignee ? `With ${request.assignee.displayName}` : 'Unassigned'}
            </Text>
            {busyId === request.id ? (
              <ActivityIndicator color={colors.text} />
            ) : (
              <View style={styles.actions}>
                <Chip
                  label="Open"
                  colors={colors}
                  accessibilityLabel={`Open ${request.snippet ?? 'request'}`}
                  onPress={() => onOpen(request)}
                />
                {request.assignee?.profileId !== meProfileId &&
                request.status !== 'resolved' ? (
                  <Chip
                    label="Take it"
                    colors={colors}
                    onPress={() => void run(request.id, onTake)}
                  />
                ) : null}
                {request.status === 'resolved' ? (
                  <Chip
                    label="Reopen"
                    colors={colors}
                    onPress={() => void run(request.id, onReopen)}
                  />
                ) : (
                  <Chip
                    label="Resolve"
                    primary
                    colors={colors}
                    onPress={() => void run(request.id, onResolve)}
                  />
                )}
              </View>
            )}
          </View>
        ))
      ) : (
        <Text style={[styles.empty, { color: colors.textMuted }]}>Nothing here.</Text>
      )}
    </View>
  );
}

/** The person's own requests, with "Still need help" once one is resolved. */
export function MySupportRequestList({
  requests,
  colors,
  onReopen,
  onOpen,
}: {
  requests: MySupportRequestVM[];
  colors: AppColors;
  onReopen: Act;
  onOpen: (request: MySupportRequestVM) => void;
}) {
  const { busyId, error, run } = useBusy();
  if (!requests.length) {
    return (
      <Text style={[styles.empty, { color: colors.textMuted }]}>
        You haven’t asked support anything yet.
      </Text>
    );
  }
  return (
    <View>
      {error ? (
        <Text accessibilityRole="alert" style={[styles.error, { color: colors.warning }]}>
          {error}
        </Text>
      ) : null}
      {requests.map((request) => (
        <View key={request.id} style={[styles.row, { borderBottomColor: colors.border }]}>
          <Text style={[styles.meta, { color: colors.textMuted }]}>
            {SUPPORT_STATUS_REQUESTER_LABELS[request.status]}
            {request.category === 'confidential' ? ' · Confidential' : ''}
          </Text>
          <Text style={[styles.title, { color: colors.text }]} numberOfLines={2}>
            {request.snippet ?? 'Your question'}
          </Text>
          {busyId === request.id ? (
            <ActivityIndicator color={colors.text} />
          ) : (
            <View style={styles.actions}>
              <Chip
                label="Open"
                colors={colors}
                accessibilityLabel={`Open ${request.snippet ?? 'request'}`}
                onPress={() => onOpen(request)}
              />
              {request.status === 'resolved' ? (
                <Chip
                  label="Still need help"
                  primary
                  colors={colors}
                  onPress={() => void run(request.id, onReopen)}
                />
              ) : null}
            </View>
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  tab: { borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
  tabText: { fontSize: 13, fontWeight: '600' },
  row: {
    gap: 4,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: { fontSize: 15, fontWeight: '600' },
  meta: { fontSize: 13 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  button: {
    minHeight: 34,
    paddingHorizontal: 14,
    borderRadius: 17,
    borderColor: 'transparent',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 14, fontWeight: '600' },
  empty: { textAlign: 'center', padding: 24, fontSize: 14 },
  error: { paddingHorizontal: 16, paddingVertical: 8, fontSize: 13 },
});
