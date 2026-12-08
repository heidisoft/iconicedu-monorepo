import { StyleSheet } from 'react-native';
import type { AppColors } from '@/lib/theme';

/** Shared layout for the Billing and Book a class screens. */
export function makeBillingStyles(C: AppColors) {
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
    navTitle: {
      flex: 1,
      fontSize: 19,
      fontWeight: '700',
      color: C.text,
      textAlign: 'center',
      marginRight: 40,
    },
    scroll: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 48, gap: 12 },
    sectionLabel: {
      fontSize: 13,
      fontWeight: '700',
      color: C.textFaint,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      paddingHorizontal: 4,
      paddingTop: 8,
    },
    card: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.card,
      padding: 16,
      gap: 8,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    title: { fontSize: 16, fontWeight: '700', color: C.text },
    body: { fontSize: 15, color: C.text },
    muted: { fontSize: 14, color: C.textMuted },
    amount: { fontSize: 28, fontWeight: '800', color: C.text },
    error: { fontSize: 14, color: C.coral },
    button: {
      borderRadius: 12,
      backgroundColor: C.action,
      paddingVertical: 12,
      paddingHorizontal: 16,
      alignItems: 'center',
    },
    buttonText: { fontSize: 15, fontWeight: '700', color: C.actionForeground },
    secondaryButton: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: C.border,
      paddingVertical: 10,
      paddingHorizontal: 14,
      alignItems: 'center',
    },
    secondaryButtonText: { fontSize: 15, fontWeight: '600', color: C.text },
    chip: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: C.border,
      paddingVertical: 6,
      paddingHorizontal: 12,
    },
    chipSelected: { backgroundColor: C.actionSubtle, borderColor: C.action },
    chipText: { fontSize: 14, color: C.text },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    disabled: { opacity: 0.5 },
  });
}
