import React, { useEffect, useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import {
  INTRODUCTORY_GUARANTEE_COPY as COPY,
  type IntroductoryGuaranteeVM,
} from '@iconicedu/shared-types';
import {
  confirmIntroductoryGuarantee,
  fetchIntroductoryGuarantee,
} from '@/lib/api/billing';
import { formatMinor, operationKey } from '@/lib/billing/billing-format';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';

/** The "not a fit" guarantee for one class; renders nothing unless it is open. */
export function IntroductoryGuarantee({
  orgId,
  familyId,
  enrollmentId,
  refreshBilling,
  title,
  s,
}: {
  orgId: string;
  familyId: string;
  enrollmentId: string;
  refreshBilling: () => Promise<unknown>;
  /** The class it is about. */
  title: string;
  s: ReturnType<typeof makeBillingStyles>;
}) {
  const [guarantee, setGuarantee] = useState<IntroductoryGuaranteeVM>();
  const [key, setKey] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  useEffect(() => {
    let current = true;
    fetchIntroductoryGuarantee(orgId, familyId, enrollmentId).then(
      (result) => {
        if (current) setGuarantee(result);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [orgId, familyId, enrollmentId]);

  if (!guarantee?.available) return null;
  const amount = (minor: number) =>
    minor > 0 ? formatMinor(minor, guarantee.currency) : null;

  async function confirm(operation: string) {
    setBusy(true);
    setError('');
    try {
      const result = await confirmIntroductoryGuarantee(
        orgId,
        familyId,
        enrollmentId,
        operation,
      );
      setDone(COPY.done(amount(result.refundMinor), result.refundRequested));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not end this class.');
    } finally {
      setBusy(false);
    }
  }

  function button(label: string, action: () => void) {
    return (
      <TouchableOpacity
        accessibilityRole="button"
        disabled={busy}
        accessibilityState={{ disabled: busy }}
        onPress={action}
        style={s.secondaryButton}
      >
        <Text style={s.secondaryButtonText}>{label}</Text>
      </TouchableOpacity>
    );
  }

  if (done)
    return (
      <View style={s.card}>
        <Text style={s.title}>{title}</Text>
        <Text accessibilityLiveRegion="polite" style={s.body}>
          {done}
        </Text>
        {button('Done', () => void refreshBilling())}
      </View>
    );
  return (
    <View style={s.card}>
      <Text style={s.title}>{title}</Text>
      <Text style={s.body}>{COPY.question}</Text>
      <Text style={s.muted}>
        {key ? COPY.consequence(amount(guarantee.refundMinor)) : COPY.intro}
        {!key && guarantee.availableUntil
          ? ` Available until ${new Date(guarantee.availableUntil).toLocaleString()}.`
          : ''}
      </Text>
      {key
        ? button(COPY.confirm, () => void confirm(key))
        : button(COPY.action, () => setKey(operationKey('not-a-fit')))}
      {key ? button(COPY.keep, () => setKey(undefined)) : null}
      {error ? (
        <Text accessibilityLiveRegion="polite" style={s.body}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}
