import React, { useState } from 'react';
import { Share, Text, TouchableOpacity, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TUTOR_INVITE_COPY as COPY,
  tutorLinkPath,
  type MyTutorInviteVM,
} from '@iconicedu/shared-types';
import { ApiError } from '@/lib/api/http-client';
import {
  fetchMyTutorInvite,
  issueMyTutorInvite,
  revokeMyTutorInvite,
} from '@/lib/api/tutor-invites';
import { webAppUrl } from '@/lib/billing/billing-format';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';

type Styles = ReturnType<typeof makeBillingStyles>;

function message(error: unknown, fallback: string) {
  return error instanceof ApiError && error.status < 500 && error.message
    ? error.message
    : fallback;
}

function Action({
  label,
  onPress,
  disabled,
  secondary,
  s,
}: {
  label: string;
  onPress: () => void;
  disabled: boolean;
  secondary?: boolean;
  s: Styles;
}) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[secondary ? s.secondaryButton : s.button, disabled && s.disabled]}
    >
      <Text style={secondary ? s.secondaryButtonText : s.buttonText}>{label}</Text>
    </TouchableOpacity>
  );
}

/**
 * ADR-032 Phase 3: the tutor's own invitation link. A family who opens it signs up
 * on the web and lands in Book a class narrowed to this tutor.
 */
export function TutorInviteSection({ orgId, s }: { orgId: string; s: Styles }) {
  const queryClient = useQueryClient();
  const key = ['tutor-invite', orgId];
  const invite = useQuery({ queryKey: key, queryFn: () => fetchMyTutorInvite(orgId) });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');

  const act = async (
    action: () => Promise<MyTutorInviteVM>,
    fallback: string,
    done: string,
  ) => {
    setBusy(true);
    setNotice('');
    setProblem('');
    try {
      queryClient.setQueryData(key, await action());
      setNotice(done);
    } catch (error) {
      setProblem(message(error, fallback));
    } finally {
      setBusy(false);
    }
  };

  if (invite.error) {
    return (
      <Text style={s.error}>
        {message(invite.error, 'Could not load your invitation link.')}
      </Text>
    );
  }
  const data = invite.data;
  if (!data) return null;
  const url = data.link ? webAppUrl(tutorLinkPath(data.link.code)) : null;

  return (
    <View style={s.card}>
      <Text style={s.title}>Invite families</Text>
      <Text style={s.muted}>
        Share your own link. Families who open it sign up and see your free times first.
      </Text>
      {!data.allowed ? <Text style={s.body}>{COPY.notAllowed}</Text> : null}
      {url ? (
        <>
          <Text selectable style={s.body}>
            {url}
          </Text>
          <Action
            label="Share link"
            disabled={busy}
            onPress={() =>
              void Share.share({ message: `${COPY.shareText}\n${url}`, url }).catch(
                () => undefined,
              )
            }
            s={s}
          />
          {data.allowed ? (
            <Action
              label="New link"
              secondary
              disabled={busy}
              onPress={() =>
                void act(
                  () => issueMyTutorInvite(orgId),
                  'Could not create your link.',
                  'Your link is ready to share.',
                )
              }
              s={s}
            />
          ) : null}
          <Action
            label="Turn off link"
            secondary
            disabled={busy}
            onPress={() =>
              void act(
                () => revokeMyTutorInvite(orgId),
                'Could not turn off your link.',
                COPY.revoked,
              )
            }
            s={s}
          />
          {data.allowed ? <Text style={s.muted}>{COPY.replaceWarning}</Text> : null}
        </>
      ) : data.allowed ? (
        <>
          <Text style={s.body}>{COPY.noLink}</Text>
          <Action
            label="Create link"
            disabled={busy}
            onPress={() =>
              void act(
                () => issueMyTutorInvite(orgId),
                'Could not create your link.',
                'Your link is ready to share.',
              )
            }
            s={s}
          />
        </>
      ) : null}
      {problem ? <Text style={s.error}>{problem}</Text> : null}
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={s.body}>
          {notice}
        </Text>
      ) : null}
      {data.allowed || data.link ? (
        <Text style={s.muted}>{COPY.familiesBooked(data.familiesBooked)}</Text>
      ) : null}
    </View>
  );
}
