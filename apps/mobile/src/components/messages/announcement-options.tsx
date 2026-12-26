import { StyleSheet, Switch, Text, View } from 'react-native';
import type { AppColors } from '@/lib/theme';

export type AnnouncementNoticeChoice = { urgent: boolean; askAcknowledgement: boolean };

export const NO_ANNOUNCEMENT_NOTICE: AnnouncementNoticeChoice = {
  urgent: false,
  askAcknowledgement: false,
};

/** Above the composer in announcements, for the people who post them. */
export function AnnouncementOptions({
  value,
  onChange,
  colors,
}: {
  value: AnnouncementNoticeChoice;
  onChange: (value: AnnouncementNoticeChoice) => void;
  colors: AppColors;
}) {
  return (
    <View
      style={[styles.box, { borderTopColor: colors.border }]}
      testID="announcement-options"
    >
      <View style={styles.row}>
        <Text style={[styles.label, { color: colors.text }]}>
          Urgent: notify people who muted it
        </Text>
        <Switch
          accessibilityLabel="Urgent"
          value={value.urgent}
          onValueChange={(urgent) => onChange({ ...value, urgent })}
        />
      </View>
      <View style={styles.row}>
        <Text style={[styles.label, { color: colors.text }]}>
          Ask people to confirm they’ve read it
        </Text>
        <Switch
          accessibilityLabel="Ask people to confirm they’ve read it"
          value={value.askAcknowledgement}
          onValueChange={(askAcknowledgement) =>
            onChange({ ...value, askAcknowledgement })
          }
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingTop: 6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 40,
  },
  label: { fontSize: 13, flex: 1, paddingRight: 8 },
});
