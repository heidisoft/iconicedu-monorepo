import { NativeSheet } from '@/components/sheets/native-sheet';
import React, { useMemo } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Bell } from 'lucide-react-native';
import { useTheme } from '@/providers/theme-provider';
import { PRESENTATION_PRIORITY, usePresentationSlot } from '@/lib/presentation-slot';
import type { AppColors } from '@/lib/theme';

function makeStyles(C: AppColors) {
  return StyleSheet.create({
    content: {
      paddingHorizontal: 24,
      paddingBottom: 24,
      alignItems: 'center',
      gap: 16,
    },
    iconWrap: {
      width: 72,
      height: 72,
      borderRadius: 36,
      backgroundColor: C.tealBg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    title: {
      fontSize: 22,
      fontWeight: '700',
      color: C.text,
      textAlign: 'center',
    },
    body: {
      fontSize: 16,
      color: C.textMuted,
      textAlign: 'center',
      lineHeight: 22,
    },
    btnPrimary: {
      width: '100%',
      paddingVertical: 14,
      borderRadius: 12,
      backgroundColor: C.teal,
      alignItems: 'center',
    },
    btnPrimaryLabel: {
      fontSize: 17,
      fontWeight: '700',
      color: C.tealFg,
    },
    btnSecondary: {
      width: '100%',
      paddingVertical: 14,
      borderRadius: 12,
      alignItems: 'center',
    },
    btnSecondaryLabel: {
      fontSize: 16,
      color: C.textMuted,
    },
  });
}

type Props = {
  visible: boolean;
  onEnable: () => void;
  onDismiss: () => void;
};

export function PushPermissionSheet({ visible, onEnable, onDismiss }: Props) {
  const { colors } = useTheme();
  const hasSlot = usePresentationSlot(
    'push-permission',
    PRESENTATION_PRIORITY.pushPermission,
    visible,
  );
  const s = useMemo(() => makeStyles(colors), [colors]);

  return (
    <NativeSheet visible={hasSlot} onClose={onDismiss}>
      <View style={s.content}>
        <View style={s.iconWrap}>
          <Bell size={32} color={colors.teal} />
        </View>
        <Text style={s.title}>Stay on top of classes</Text>
        <Text style={s.body}>
          Get reminders before sessions, tutor messages, and schedule changes. No
          marketing notifications.
        </Text>
        <TouchableOpacity style={s.btnPrimary} onPress={onEnable} activeOpacity={0.8}>
          <Text style={s.btnPrimaryLabel}>Turn on class reminders</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.btnSecondary} onPress={onDismiss} activeOpacity={0.7}>
          <Text style={s.btnSecondaryLabel}>Not Now</Text>
        </TouchableOpacity>
      </View>
    </NativeSheet>
  );
}
