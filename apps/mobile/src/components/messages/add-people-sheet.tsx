import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View, useWindowDimensions } from 'react-native';
import {
  GROUP_MESSAGE_MAX_PEOPLE,
  type GroupMessageCandidateVM,
  type GroupMessageOptionsVM,
} from '@iconicedu/shared-types';
import { NativeSheet } from '@/components/sheets/native-sheet';
import {
  OptionRow,
  SheetHeader,
  SheetPrimaryButton,
  SheetScrollArea,
  optionSheetStyles,
} from '@/components/sheets/option-sheet';
import type { AppColors } from '@/lib/theme';
import { MessageAvatar } from './message-item';

const KIND_LABELS: Record<GroupMessageCandidateVM['kind'], string> = {
  guardian: 'Parent',
  educator: 'Tutor',
  staff: 'Staff',
  child: 'Student',
};

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

function describe(candidate: GroupMessageCandidateVM): string {
  if (candidate.problem) return candidate.problem;
  const kind = KIND_LABELS[candidate.kind];
  return candidate.alsoAdds.length
    ? `${kind} · ${candidate.alsoAdds.join(' and ')} will be added too`
    : kind;
}

/** Chooses who joins a new group started from this conversation (ADR-028 §6). */
export function AddPeopleSheet({
  visible,
  onClose,
  colors,
  loadOptions,
  addPeople,
}: {
  visible: boolean;
  onClose: () => void;
  colors: AppColors;
  loadOptions: () => Promise<GroupMessageOptionsVM>;
  addPeople: (profileIds: string[]) => Promise<void>;
}) {
  const { height } = useWindowDimensions();
  const [options, setOptions] = useState<GroupMessageOptionsVM | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);

  // Loaded on each opening: who can be added follows classes and family links.
  useEffect(() => {
    if (!visible) return;
    let isCurrent = true;
    setOptions(null);
    setChosen([]);
    setError(null);
    loadOptions().then(
      (loaded) => isCurrent && setOptions(loaded),
      (reason: unknown) =>
        isCurrent && setError(messageOf(reason, 'Unable to load people.')),
    );
    return () => {
      isCurrent = false;
    };
  }, [loadOptions, visible]);

  const isFull =
    (options?.members.length ?? 0) + chosen.length >= GROUP_MESSAGE_MAX_PEOPLE;
  const toggle = (profileId: string) => {
    setError(null);
    setChosen((current) =>
      current.includes(profileId)
        ? current.filter((id) => id !== profileId)
        : [...current, profileId],
    );
  };
  const start = async () => {
    if (!chosen.length || isStarting) return;
    setIsStarting(true);
    setError(null);
    try {
      await addPeople(chosen);
      onClose();
    } catch (reason) {
      setError(messageOf(reason, 'Unable to start the group.'));
    } finally {
      setIsStarting(false);
    }
  };

  return (
    <NativeSheet visible={visible} onClose={onClose}>
      <View testID="add-people-sheet">
        <SheetHeader title="Add people" colors={colors} />
        <Text style={[optionSheetStyles.body, { color: colors.textMuted, fontSize: 13 }]}>
          This starts a new group. The people you add won’t see the messages in this
          conversation.
        </Text>
        <SheetScrollArea maxHeight={height * 0.5} testID="add-people-list">
          {!options && !error ? <ActivityIndicator style={{ margin: 16 }} /> : null}
          {options && !options.candidates.length ? (
            <Text style={[optionSheetStyles.body, { color: colors.textMuted }]}>
              There is no one else you can add.
            </Text>
          ) : null}
          {options?.candidates.map((candidate) => {
            const isChosen = chosen.includes(candidate.profileId);
            return (
              <OptionRow
                key={candidate.profileId}
                leading={
                  <MessageAvatar
                    name={candidate.name}
                    src={null}
                    seed={candidate.profileId}
                    role={candidate.kind}
                    size={36}
                  />
                }
                label={candidate.name}
                sublabel={describe(candidate)}
                trailing="checkbox"
                selected={isChosen}
                disabled={
                  isStarting || candidate.problem !== null || (isFull && !isChosen)
                }
                onPress={() => toggle(candidate.profileId)}
                colors={colors}
                testID={`add-people-${candidate.profileId}`}
              />
            );
          })}
        </SheetScrollArea>
        <View style={optionSheetStyles.body}>
          {error ? (
            <Text
              accessibilityRole="alert"
              style={{ color: colors.warning, marginBottom: 8 }}
            >
              {error}
            </Text>
          ) : null}
          <SheetPrimaryButton
            label={
              isStarting ? 'Starting…' : chosen.length ? 'Start group' : 'Choose people'
            }
            onPress={() => void start()}
            colors={colors}
            testID="add-people-start"
          />
        </View>
      </View>
    </NativeSheet>
  );
}
