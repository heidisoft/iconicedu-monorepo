import React from 'react';
import { Text, View } from 'react-native';
import { OFFER_COPY, type FamilyOffersVM } from '@iconicedu/shared-types';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';

/**
 * ADR-024: each child's progress toward this month's monthly-lessons saving,
 * as on the web Billing page. Shows only when the offer is on for a child.
 */
export function MonthlyOffersCard({
  offers,
  s,
}: {
  offers?: FamilyOffersVM | null;
  s: ReturnType<typeof makeBillingStyles>;
}) {
  const rows = offers?.monthly ?? [];
  if (!rows.length) return null;
  return (
    <View style={s.card}>
      <Text style={s.title}>{rows[0]!.label}</Text>
      <Text style={s.muted}>{OFFER_COPY.monthlyNote}</Text>
      {rows.map((row) => {
        const reached = row.expected >= row.minCount;
        const width = Math.min(100, Math.round((row.expected / row.minCount) * 100));
        return (
          <View key={row.learnerProfileId} style={{ gap: 6 }}>
            <Text style={s.body}>{OFFER_COPY.monthlyProgress(row)}</Text>
            <View
              accessibilityRole="progressbar"
              accessibilityLabel={`${row.learnerName ?? 'Child'}: lessons this month`}
              accessibilityValue={{
                min: 0,
                max: row.minCount,
                now: Math.min(row.expected, row.minCount),
              }}
              style={s.meterTrack}
            >
              <View
                style={[reached ? s.meterFillDone : s.meterFill, { width: `${width}%` }]}
              />
            </View>
          </View>
        );
      })}
    </View>
  );
}
