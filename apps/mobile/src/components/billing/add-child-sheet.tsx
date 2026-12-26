import React from 'react';
import { Modal, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AddChildDraft } from '@/components/profile/add-child-draft';
import { useTheme } from '@/providers/theme-provider';

/**
 * The family's add-child form over the current screen, for Book a class and a tutor's
 * class offer (ADR-032 §7): the parent adds the child and carries on with that child.
 */
export function AddChildSheet({
  visible,
  onClose,
  onCreated,
}: {
  visible: boolean;
  onClose: () => void;
  onCreated: (child: { learnerProfileId: string; displayName: string }) => void;
}) {
  const { colors } = useTheme();
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.pageBg }}>
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingHorizontal: 16,
            minHeight: 48,
          }}
        >
          <Text style={{ color: colors.text, fontSize: 17, fontWeight: '600' }}>
            Add a child
          </Text>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={onClose}
            style={{ minHeight: 44, justifyContent: 'center' }}
          >
            <Text style={{ color: colors.action, fontSize: 16 }}>Cancel</Text>
          </TouchableOpacity>
        </View>
        {visible ? (
          <View style={{ flex: 1, paddingHorizontal: 16 }}>
            <AddChildDraft onCreated={onCreated} />
          </View>
        ) : null}
      </SafeAreaView>
    </Modal>
  );
}
