import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { FlaskConical } from 'lucide-react-native';
import {
  EXPERIMENTAL_BILLING_NOTICE,
  EXPERIMENTAL_BILLING_TITLE,
  type ExperimentalBillingAudience,
} from '@iconicedu/shared-types';
import { useTheme } from '@/providers/theme-provider';

/** Says billing is new, on every screen that shows what someone pays or is paid. */
export function ExperimentalBillingNotice({
  audience,
}: {
  audience: Exclude<ExperimentalBillingAudience, 'staff'>;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.notice,
        { backgroundColor: colors.warningSubtle, borderColor: colors.warning },
      ]}
    >
      <FlaskConical size={18} color={colors.warning} />
      <Text style={[styles.text, { color: colors.text }]}>
        <Text style={styles.title}>{EXPERIMENTAL_BILLING_TITLE}.</Text>{' '}
        {EXPERIMENTAL_BILLING_NOTICE[audience]}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  text: { flex: 1, fontSize: 14, lineHeight: 20 },
  title: { fontWeight: '700' },
});
