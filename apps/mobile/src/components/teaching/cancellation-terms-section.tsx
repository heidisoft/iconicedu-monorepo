import React, { useState } from 'react';
import { Switch, Text, TextInput, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ScrollText, SlidersHorizontal } from 'lucide-react-native';
import {
  TUTOR_CANCELLATION_TERMS_COPY as COPY,
  type TutorCancellationTermsVM,
} from '@iconicedu/shared-types';
import { CancellationTermsSkeleton } from '@/components/skeletons';
import {
  fetchOwnCancellationTerms,
  submitOwnCancellationTerms,
} from '@/lib/api/tutor-booking';
import type { BookingStyles } from '@/lib/billing/booking-screen-styles';
import { useTheme } from '@/providers/theme-provider';
import { errorMessage } from './teaching-format';
import {
  ActionStatus,
  Labelled,
  StatusBadge,
  TeachingButton,
  TeachingCard,
  TeachingStatus,
  useTeachingAction,
} from './teaching-ui';

/** ADR-020: the tutor proposes their cancellation terms; the academy approves them. */
export function CancellationTermsSection({
  orgId,
  s,
}: {
  orgId: string;
  s: BookingStyles;
}) {
  const terms = useQuery({
    queryKey: ['tutor-cancellation-terms', orgId],
    queryFn: () => fetchOwnCancellationTerms(orgId),
  });
  if (terms.data) return <CancellationTermsForm orgId={orgId} terms={terms.data} s={s} />;
  return terms.error ? (
    <TeachingStatus
      error={errorMessage(terms.error, 'Could not load your cancellation terms.')}
    />
  ) : (
    <CancellationTermsSkeleton />
  );
}

function CancellationTermsForm({
  orgId,
  terms,
  s,
}: {
  orgId: string;
  terms: TutorCancellationTermsVM;
  s: BookingStyles;
}) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const start = terms.pending ?? terms.approved;
  const [allowance, setAllowance] = useState(
    String(start?.lateCancelAllowancePerMonth ?? 0),
  );
  const [lateMoves, setLateMoves] = useState(start?.lateMovesCount ?? false);
  const action = useTeachingAction();

  const submit = () => {
    const perMonth = /^\d{1,2}$/.test(allowance.trim()) ? Number(allowance) : NaN;
    if (!(perMonth >= 0 && perMonth <= 10))
      return action.fail('form', 'Enter a whole number from 0 to 10.');
    void action.run(
      'form',
      async () => {
        const saved = await submitOwnCancellationTerms(orgId, {
          lateCancelAllowancePerMonth: perMonth,
          lateMovesCount: lateMoves,
        });
        queryClient.setQueryData(['tutor-cancellation-terms', orgId], saved);
        return 'Sent to the academy for approval.';
      },
      'Could not send your cancellation terms.',
    );
  };

  return (
    <>
      <TeachingCard icon={SlidersHorizontal} title="Propose your terms" s={s}>
        <Labelled label={COPY.allowance} help={COPY.allowanceHelp} s={s}>
          <TextInput
            accessibilityLabel={COPY.allowance}
            keyboardType="number-pad"
            maxLength={2}
            value={allowance}
            onChangeText={setAllowance}
            style={[s.input, { width: 96 }]}
          />
        </Labelled>
        <View style={{ gap: 8 }}>
          <View style={s.row}>
            <Text style={[s.body, s.grow, { fontWeight: '600' }]}>{COPY.lateMoves}</Text>
            <Switch
              accessibilityLabel={COPY.lateMoves}
              value={lateMoves}
              trackColor={{ false: colors.switchTrackOff, true: colors.primary }}
              style={{ alignSelf: 'center' }}
              onValueChange={setLateMoves}
            />
          </View>
          <Text style={s.muted}>{COPY.lateMovesHelp}</Text>
        </View>
        <ActionStatus action={action} from="form" />
        <TeachingButton
          label="Send for approval"
          disabled={action.busy}
          onPress={submit}
          s={s}
        />
      </TeachingCard>
      <TeachingCard icon={ScrollText} title="Your terms" s={s}>
        <View style={{ gap: 8 }}>
          <StatusBadge tone="done">In force</StatusBadge>
          <Text style={s.body}>
            {terms.approved ? COPY.describe(terms.approved) : COPY.academyDefault}
          </Text>
        </View>
        {terms.pending ? (
          <View style={[s.historyRow, { gap: 8 }]}>
            <StatusBadge tone="waiting">Waiting for the academy</StatusBadge>
            <Text style={s.body}>{COPY.describe(terms.pending)}</Text>
          </View>
        ) : null}
        {terms.declined ? (
          <View style={[s.historyRow, { gap: 8 }]}>
            <StatusBadge tone="closed">Not approved</StatusBadge>
            <Text style={s.body}>
              {COPY.describe(terms.declined)} Reason: {terms.declined.reason}
            </Text>
          </View>
        ) : null}
      </TeachingCard>
    </>
  );
}
