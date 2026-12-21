import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AUDIT_CATEGORY_LABELS, type AuditEventVM } from '@iconicedu/shared-types';
import type { AppColors } from '@/lib/theme';
import { useTheme } from '@/providers/theme-provider';

export function auditWhen(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function byLine(event: AuditEventVM) {
  if (event.actorName) return event.actorName;
  if (event.actorKind === 'provider') return 'Payment provider';
  if (event.actorKind === 'account') return 'Someone';
  return 'Automatic';
}

function makeStyles(C: AppColors) {
  return StyleSheet.create({
    row: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.card,
      padding: 14,
      marginBottom: 8,
      gap: 4,
    },
    summary: { fontSize: 15, fontWeight: '600', color: C.text },
    meta: { fontSize: 13, color: C.textMuted },
  });
}

/** One recorded change (ADR-031): what, when, who, and the reason when one was given. */
export function AuditEventRow({ event }: { event: AuditEventVM }) {
  const { colors } = useTheme();
  const s = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={s.row}>
      <Text style={s.summary}>{event.summary}</Text>
      <Text style={s.meta}>
        {auditWhen(event.createdAt)} · {byLine(event)} ·{' '}
        {AUDIT_CATEGORY_LABELS[event.category]}
      </Text>
      {event.reason ? <Text style={s.meta}>Reason: {event.reason}</Text> : null}
    </View>
  );
}
