import React from 'react';
import { Share, Text, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2, UserPlus, UsersRound } from 'lucide-react-native';
import {
  TUTOR_INVITE_COPY as COPY,
  tutorLinkPath,
  type MyTutorInviteVM,
} from '@iconicedu/shared-types';
import { FormSkeleton } from '@/components/skeletons';
import {
  fetchMyTutorInvite,
  issueMyTutorInvite,
  revokeMyTutorInvite,
} from '@/lib/api/tutor-invites';
import { webAppUrl } from '@/lib/billing/billing-format';
import type { BookingStyles } from '@/lib/billing/booking-screen-styles';
import { useTheme } from '@/providers/theme-provider';
import { errorMessage } from './teaching-format';
import {
  ActionStatus,
  TeachingButton,
  TeachingCard,
  TeachingEmpty,
  TeachingStatus,
  useTeachingAction,
} from './teaching-ui';

/**
 * ADR-032 Phase 3: the tutor's own invitation link. A family who opens it signs up
 * on the web and lands in Book a class narrowed to this tutor.
 */
export function TutorInviteSection({ orgId, s }: { orgId: string; s: BookingStyles }) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const key = ['tutor-invite', orgId];
  const invite = useQuery({ queryKey: key, queryFn: () => fetchMyTutorInvite(orgId) });
  const action = useTeachingAction();

  const data = invite.data;
  if (!data) {
    return invite.error ? (
      <TeachingStatus
        error={errorMessage(invite.error, 'Could not load your invitation link.')}
      />
    ) : (
      <FormSkeleton label="Loading your invitation link" />
    );
  }
  if (!data.allowed && !data.link) {
    return (
      <TeachingEmpty icon={UserPlus} s={s}>
        {COPY.notAllowed}
      </TeachingEmpty>
    );
  }

  const change = (work: () => Promise<MyTutorInviteVM>, fallback: string, done: string) =>
    void action.run(
      'link',
      async () => {
        queryClient.setQueryData(key, await work());
        return done;
      },
      fallback,
    );
  const issue = () =>
    change(
      () => issueMyTutorInvite(orgId),
      'Could not create your link.',
      'Your link is ready to share.',
    );
  const url = data.link ? webAppUrl(tutorLinkPath(data.link.code)) : null;

  return (
    <TeachingCard icon={Link2} title="Your invitation link" s={s}>
      {data.allowed ? null : <Text style={s.body}>{COPY.notAllowed}</Text>}
      {url ? (
        <>
          <View style={s.inset}>
            <Text selectable style={s.body}>
              {url}
            </Text>
          </View>
          <TeachingButton
            label="Share link"
            disabled={action.busy}
            onPress={() =>
              void Share.share({ message: `${COPY.shareText}\n${url}`, url }).catch(
                () => undefined,
              )
            }
            s={s}
          />
          <View style={s.inline}>
            {data.allowed ? (
              <TeachingButton
                kind="small"
                label="New link"
                disabled={action.busy}
                onPress={issue}
                s={s}
              />
            ) : null}
            <TeachingButton
              kind="small"
              label="Turn off link"
              disabled={action.busy}
              onPress={() =>
                change(
                  () => revokeMyTutorInvite(orgId),
                  'Could not turn off your link.',
                  COPY.revoked,
                )
              }
              s={s}
            />
          </View>
          {data.allowed ? <Text style={s.muted}>{COPY.replaceWarning}</Text> : null}
        </>
      ) : (
        <>
          <Text style={s.body}>{COPY.noLink}</Text>
          <TeachingButton
            label="Create link"
            disabled={action.busy}
            onPress={issue}
            s={s}
          />
        </>
      )}
      <ActionStatus action={action} from="link" />
      <View style={[s.offerNote, s.inline]}>
        <UsersRound size={18} color={colors.primary} />
        <Text style={[s.body, s.grow, { color: colors.primary, fontWeight: '600' }]}>
          {COPY.familiesBooked(data.familiesBooked)}
        </Text>
      </View>
    </TeachingCard>
  );
}
