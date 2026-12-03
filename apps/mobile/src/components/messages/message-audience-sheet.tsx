import React from 'react';
import { View, useWindowDimensions } from 'react-native';
import { NativeSheet } from '@/components/sheets/native-sheet';
import {
  OptionRow,
  SheetHeader,
  SheetPrimaryButton,
  SheetScrollArea,
  SheetSectionLabel,
  optionSheetStyles,
} from '@/components/sheets/option-sheet';
import {
  getMessageAudienceGroupTone,
  getMessageAudienceRoleLabel,
  getMessageAudienceTone,
  isExactAudienceSelection,
  type MessageAudienceGroupOption,
} from '@iconicedu/utils';
import type { AppColors } from '@/lib/theme';
import { AudienceAvatar, type AudienceAvatarContent } from './audience-avatar';
import { MessageAvatar } from './message-item';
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
  /** Replaces the audience marker, e.g. a person's own avatar. */
  leading?: React.ReactNode;
  onPress: () => void;
};

/**
 * "Who can see this message?" list for the composer's audience avatar.
 * Everyone, Staff and groups carry the composer button's colour-coded icon;
 * specific people show their own avatar.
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
      content: { kind: 'person', avatarUrl: person.avatarUrl },
      // The same avatar they have in the conversation.
      leading: (
        <View testID={`message-audience-person-avatar-${person.id}`}>
          <MessageAvatar
            name={person.name}
            src={person.avatarUrl ?? null}
            seed={person.avatarSeed ?? person.id}
            role={person.role}
            themeKey={person.themeKey}
            size={36}
          />
        </View>
      ),
      selected: selectedIds.includes(person.id),
      multi: true,
      hint: getMessageAudienceRoleLabel(person.role) ?? undefined,
      onPress: () => onTogglePerson(person.id),
    }),
  );

  const renderRow = (row: Row) => (
    <OptionRow
      key={row.key}
      leading={
        row.leading ?? (
          <AudienceAvatar
            tone={row.tone}
            content={row.content}
            colors={colors}
            size={36}
          />
        )
      }
      label={row.label}
      sublabel={row.sublabel}
      trailing={row.multi ? 'checkbox' : 'check'}
      selected={row.selected}
      onPress={row.onPress}
      colors={colors}
      accessibilityLabel={`Message audience ${row.label}`}
      accessibilityHint={row.hint}
    />
  );

  return (
    <NativeSheet visible={visible} onClose={onClose}>
      <View testID="message-audience-sheet">
        <SheetHeader title="Who can see this message?" colors={colors} />
        <SheetScrollArea maxHeight={height * 0.6} testID="message-audience-list">
          {choices.map(renderRow)}
          {personRows.length ? (
            <>
              <SheetSectionLabel colors={colors}>Specific people</SheetSectionLabel>
              {personRows.map(renderRow)}
            </>
          ) : null}
        </SheetScrollArea>
        <View style={optionSheetStyles.body}>
          <SheetPrimaryButton
            label="Done"
            onPress={onClose}
            colors={colors}
            accessibilityLabel="Hide audience options"
            testID="message-audience-done"
          />
        </View>
      </View>
    </NativeSheet>
  );
}
