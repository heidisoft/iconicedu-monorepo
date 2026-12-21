import { useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  AUDIENCE_KIND_LABELS,
  CHANNEL_AUDIENCE_KINDS,
  type ChannelDirectoryEntryVM,
} from '@iconicedu/shared-types';
import type { AppColors } from '@/lib/theme';

const members = (count: number) => (count === 1 ? '1 member' : `${count} members`);

/** "parents and staff"; everyone when no audience is chosen. */
export function audienceWords(kinds: ChannelDirectoryEntryVM['audienceKinds']): string {
  if (!kinds?.length || kinds.length === CHANNEL_AUDIENCE_KINDS.length) {
    return 'anyone in the organization';
  }
  const words = CHANNEL_AUDIENCE_KINDS.filter((kind) => kinds.includes(kind)).map(
    (kind) => AUDIENCE_KIND_LABELS[kind].toLowerCase(),
  );
  return words.length > 1
    ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`
    : words[0];
}

/** Open channels, each with Join, or Open and Leave once joined. */
export function ChannelDirectoryList({
  entries,
  colors,
  onJoin,
  onLeave,
  onOpen,
}: {
  entries: ChannelDirectoryEntryVM[];
  colors: AppColors;
  onJoin: (channelId: string) => Promise<void>;
  onLeave: (channelId: string) => Promise<void>;
  onOpen: (channelId: string) => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (
    channelId: string,
    action: (id: string) => Promise<void>,
    failed: string,
  ) => {
    setBusyId(channelId);
    setError(null);
    try {
      await action(channelId);
    } catch {
      setError(failed);
    } finally {
      setBusyId(null);
    }
  };

  if (!entries.length) {
    return (
      <Text style={[styles.empty, { color: colors.textMuted }]}>
        There are no channels to join yet.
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
      {entries.map((entry) => (
        <View
          key={entry.channelId}
          style={[styles.row, { borderBottomColor: colors.border }]}
        >
          <View style={styles.text}>
            <Text style={[styles.topic, { color: colors.text }]}># {entry.topic}</Text>
            {entry.description ? (
              <Text style={[styles.meta, { color: colors.textMuted }]}>
                {entry.description}
              </Text>
            ) : null}
            <Text style={[styles.meta, { color: colors.textMuted }]}>
              {members(entry.memberCount)} · For {audienceWords(entry.audienceKinds)}
            </Text>
          </View>
          {busyId === entry.channelId ? (
            <ActivityIndicator color={colors.text} />
          ) : entry.isMember ? (
            <View style={styles.actions}>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`Open ${entry.topic}`}
                onPress={() => onOpen(entry.channelId)}
                style={[styles.button, { borderColor: colors.border }]}
              >
                <Text style={[styles.buttonText, { color: colors.text }]}>Open</Text>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`Leave ${entry.topic}`}
                onPress={() =>
                  void run(entry.channelId, onLeave, 'Could not leave. Try again.')
                }
                style={styles.button}
              >
                <Text style={[styles.buttonText, { color: colors.textMuted }]}>
                  Leave
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`Join ${entry.topic}`}
              onPress={() =>
                void run(entry.channelId, onJoin, 'Could not join. Try again.')
              }
              style={[styles.button, { backgroundColor: colors.action }]}
            >
              <Text style={[styles.buttonText, { color: colors.actionForeground }]}>
                Join
              </Text>
            </TouchableOpacity>
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { textAlign: 'center', padding: 24, fontSize: 14 },
  error: { paddingHorizontal: 16, paddingVertical: 8, fontSize: 13 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  text: { flex: 1, gap: 2 },
  topic: { fontSize: 15, fontWeight: '600' },
  meta: { fontSize: 13 },
  actions: { flexDirection: 'row', gap: 6 },
  button: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 14, fontWeight: '600' },
});
