import React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Check } from 'lucide-react-native';
import {
  getMessageAudienceGroupTone,
  getMessageAudienceInitials,
  getMessageAudienceRoleLabel,
  getMessageAudienceTone,
  isExactAudienceSelection,
  type MessageAudienceGroupOption,
} from '@iconicedu/utils';
import type { AppColors } from '@/lib/theme';
import { AudienceAvatar, type AudienceAvatarContent } from './audience-avatar';
import type { MessageAudienceParticipant } from './message-visibility';
import type { MessageAudienceTone } from '@iconicedu/utils';

type Row = {
  key: string;
  label: string;
  sublabel?: string | null;
  tone: MessageAudienceTone;
  content: AudienceAvatarContent;
  selected: boolean;
  /** Checkbox rows toggle and keep the list open; the others pick and close. */
  multi: boolean;
  hint?: string;
  onPress: () => void;
};

/**
 * "Who can see this message?" list for the composer's audience avatar. Each
 * choice carries the same colour-coded avatar as the composer button.
 */
export function MessageAudienceSheet({
  visible,
  onClose,
  colors,
  selectedIds,
  staffIds,
  staffSelected,
  groupOptions,
  people,
  onSelectEveryone,
  onToggleStaff,
  onSelectGroup,
  onTogglePerson,
}: {
  visible: boolean;
  onClose: () => void;
  colors: AppColors;
  selectedIds: string[];
  staffIds: string[];
  staffSelected: boolean;
  groupOptions: MessageAudienceGroupOption[];
  people: MessageAudienceParticipant[];
  onSelectEveryone: () => void;
  onToggleStaff: () => void;
  onSelectGroup: (ids: string[]) => void;
  onTogglePerson: (id: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();

  const choices: Row[] = [
    {
      key: 'everyone',
      label: 'Everyone',
      sublabel: 'Everyone in this channel',
      tone: 'everyone',
      content: { kind: 'everyone' },
      selected: !selectedIds.length,
      multi: false,
      onPress: onSelectEveryone,
    },
    ...(staffIds.length
      ? [
          {
            key: 'staff',
            label: 'Staff',
            sublabel: 'Alert the staff team',
            tone: 'staff' as const,
            content: { kind: 'staff' } as const,
            selected: staffSelected,
            multi: true,
            hint: 'Alert the staff team',
            onPress: onToggleStaff,
          },
        ]
      : []),
    ...groupOptions.map(
      (option): Row => ({
        key: option.key,
        label: option.label,
        sublabel:
          option.ids.length === 1 ? 'Only them' : `All ${option.ids.length} of them`,
        tone: getMessageAudienceGroupTone(option.key),
        content: { kind: 'group' },
        selected: isExactAudienceSelection(selectedIds, option.ids),
        multi: false,
        onPress: () => onSelectGroup(option.ids),
      }),
    ),
  ];
  const personRows = people.map(
    (person): Row => ({
      key: `person:${person.id}`,
      label: person.name,
      sublabel: getMessageAudienceRoleLabel(person.role),
      tone: getMessageAudienceTone(person.role),
      content: { kind: 'initials', initials: getMessageAudienceInitials(person.name) },
      selected: selectedIds.includes(person.id),
      multi: true,
      hint: getMessageAudienceRoleLabel(person.role) ?? undefined,
      onPress: () => onTogglePerson(person.id),
    }),
  );

  const renderRow = (row: Row) => (
    <TouchableOpacity
      key={row.key}
      style={[styles.row, row.selected && { backgroundColor: colors.actionSubtle }]}
      onPress={row.onPress}
      activeOpacity={0.7}
      accessibilityRole={row.multi ? 'checkbox' : 'button'}
      accessibilityState={
        row.multi
          ? { checked: row.selected, selected: row.selected }
          : { selected: row.selected }
      }
      accessibilityLabel={`Message audience ${row.label}`}
      accessibilityHint={row.hint}
    >
      <AudienceAvatar tone={row.tone} content={row.content} colors={colors} size={36} />
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, { color: colors.text }]} numberOfLines={1}>
          {row.label}
        </Text>
        {row.sublabel ? (
          <Text style={[styles.rowSub, { color: colors.textMuted }]} numberOfLines={1}>
            {row.sublabel}
          </Text>
        ) : null}
      </View>
      {row.multi ? (
        <View
          style={[
            styles.checkbox,
            { borderColor: row.selected ? colors.action : colors.border },
            row.selected && { backgroundColor: colors.action },
          ]}
        >
          {row.selected ? <Check size={14} color={colors.actionForeground} /> : null}
        </View>
      ) : row.selected ? (
        <Check size={20} color={colors.action} />
      ) : (
        <View style={styles.checkSpacer} />
      )}
    </TouchableOpacity>
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <Pressable
        style={[styles.overlay, { backgroundColor: colors.modalOverlay }]}
        onPress={onClose}
        accessibilityLabel="Close audience options"
      >
        <Pressable
          style={[
            styles.sheet,
            {
              backgroundColor: colors.card,
              paddingBottom: 12 + insets.bottom,
              maxHeight: height * 0.75,
            },
          ]}
          testID="message-audience-sheet"
        >
          <View style={[styles.handle, { backgroundColor: colors.border }]} />
          <Text style={[styles.title, { color: colors.text }]}>
            Who can see this message?
          </Text>
          <ScrollView contentContainerStyle={styles.list} bounces={false}>
            {choices.map(renderRow)}
            {personRows.length ? (
              <>
                <Text style={[styles.section, { color: colors.textMuted }]}>
                  Specific people
                </Text>
                {personRows.map(renderRow)}
              </>
            ) : null}
          </ScrollView>
          <TouchableOpacity
            style={[styles.done, { backgroundColor: colors.action }]}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Hide audience options"
            testID="message-audience-done"
          >
            <Text style={[styles.doneText, { color: colors.actionForeground }]}>
              Done
            </Text>
          </TouchableOpacity>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 8,
    paddingHorizontal: 12,
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    marginBottom: 12,
  },
  title: { fontSize: 17, fontWeight: '700', paddingHorizontal: 8, marginBottom: 8 },
  list: { paddingBottom: 8 },
  section: {
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    paddingHorizontal: 8,
    marginTop: 12,
    marginBottom: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 12,
    minHeight: 52,
  },
  rowText: { flex: 1, minWidth: 0 },
  rowLabel: { fontSize: 16, fontWeight: '600' },
  rowSub: { fontSize: 13, marginTop: 1 },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkSpacer: { width: 20 },
  done: {
    marginTop: 8,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneText: { fontSize: 16, fontWeight: '700' },
});
