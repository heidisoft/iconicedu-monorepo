import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChevronLeft } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { QueryError } from '@/components/errors/query-error';
import { useAccount } from '@/hooks/use-account';
import { useOrgPermissions } from '@/hooks/use-org-permissions';
import { useProfile } from '@/hooks/use-profile';
import {
  answerPublication,
  fetchMyCommunity,
  unblockMember,
  withdrawHeldPost,
} from '@/lib/api/community';
import { useTheme } from '@/providers/theme-provider';
import type { AppColors } from '@/lib/theme';

function makeStyles(C: AppColors) {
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
    navTitle: { flex: 1, fontSize: 19, fontWeight: '700', color: C.text, marginLeft: 4 },
    body: { padding: 16, gap: 24 },
    section: { gap: 10 },
    heading: { fontSize: 17, fontWeight: '700', color: C.text },
    card: {
      gap: 10,
      padding: 14,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: C.border,
    },
    title: { fontSize: 15, fontWeight: '600', color: C.text },
    text: { fontSize: 15, lineHeight: 21, color: C.text },
    muted: { fontSize: 14, lineHeight: 20, color: C.textMuted },
    error: { fontSize: 14, color: C.warning },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    button: {
      minHeight: 44,
      paddingHorizontal: 16,
      borderRadius: 22,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: C.border,
      justifyContent: 'center',
    },
    primary: { backgroundColor: C.action, borderColor: C.action },
    buttonText: { fontSize: 14, fontWeight: '600', color: C.text },
    primaryText: { color: C.actionForeground },
  });
}

/**
 * A person's own side of the community (ADR-028 §10). It works while the community is
 * switched off, so anyone can still take back a yes to publishing their words.
 */
export default function CommunityScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const { data: account } = useAccount();
  const { data: profile } = useProfile();
  const person = profile as { id?: string; kind?: string } | null | undefined;
  const me = { orgId: account?.org_id ?? '', profileId: person?.id ?? '' };
  const isStudent = person?.kind === 'child';
  // ADR-040 §8: with Community channels off, only taking things back still works.
  const { hasAddOn, isReady } = useOrgPermissions();
  const communityOff = isReady && !hasAddOn('community_channels');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mine = useQuery({
    queryKey: ['myCommunity', me.orgId, me.profileId] as const,
    queryFn: () => fetchMyCommunity(me),
    enabled: !isStudent && !!me.orgId && !!me.profileId,
  });

  /** Does it, then shows how things are now, also when it was too late. */
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'Something went wrong. Try again.',
      );
    }
    await mine.refetch();
    setBusy(false);
  };

  const button = (
    label: string,
    action: () => Promise<unknown>,
    { primary = false, name = label } = {},
  ) => (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ disabled: busy }}
      disabled={busy}
      onPress={() => void run(action)}
      style={[s.button, primary && s.primary]}
    >
      <Text style={[s.buttonText, primary && s.primaryText]}>{label}</Text>
    </TouchableOpacity>
  );

  const section = (title: string, empty: string, items: React.ReactNode[]) => (
    <View style={s.section}>
      <Text accessibilityRole="header" style={s.heading}>
        {title}
      </Text>
      {items.length ? items : <Text style={s.muted}>{empty}</Text>}
    </View>
  );

  const content = () => {
    if (isStudent) return <Text style={s.muted}>The community is for adults.</Text>;
    if (mine.isError) return <QueryError onRetry={() => void mine.refetch()} />;
    if (mine.isPending) return null;
    const { publicationRequests, heldPosts, blocked } = mine.data;
    return (
      <>
        {communityOff ? (
          <Text accessibilityRole="text" style={s.muted}>
            Your academy has switched the community off. You can still take back what you
            shared and unblock people.
          </Text>
        ) : null}
        {error ? (
          <Text accessibilityRole="alert" style={s.error}>
            {error}
          </Text>
        ) : null}
        {section(
          'Pages with your words',
          'We haven’t asked to publish anything.',
          publicationRequests.map((page) => (
            <View key={page.publicationId} style={s.card}>
              <Text style={s.title}>{page.title}</Text>
              <Text style={s.muted}>
                {page.consent === 'pending'
                  ? `May we show this to everyone on the internet, as “${page.authorName}”? Nothing is published until you say yes.`
                  : page.isLive
                    ? `Public now, as “${page.authorName}”.`
                    : 'You said yes. It appears once everyone in the thread has agreed.'}
              </Text>
              {page.bodies.map((body, index) => (
                <Text key={index} style={s.text}>
                  {body}
                </Text>
              ))}
              <View style={s.actions}>
                {page.consent === 'pending' ? (
                  <>
                    {communityOff
                      ? null
                      : button(
                          'Yes, publish it',
                          () => answerPublication(me, page.publicationId, true),
                          { primary: true },
                        )}
                    {button('No', () => answerPublication(me, page.publicationId, false))}
                  </>
                ) : (
                  button('Stop publishing my words', () =>
                    answerPublication(me, page.publicationId, false),
                  )
                )}
              </View>
            </View>
          )),
        )}
        {section(
          'Waiting for a moderator',
          'None of your posts are waiting.',
          heldPosts.map((post) => (
            <View key={post.id} style={s.card}>
              <Text style={s.muted}>{post.channelTopic}</Text>
              <Text style={s.text}>{post.content}</Text>
              <View style={s.actions}>
                {button('Take back', () => withdrawHeldPost(me, post.id))}
              </View>
            </View>
          )),
        )}
        {section(
          'People you blocked',
          'You haven’t blocked anyone.',
          blocked.map((member) => (
            <View key={member.profileId} style={s.card}>
              <Text style={s.title}>{member.displayName}</Text>
              <View style={s.actions}>
                {button('Unblock', () => unblockMember(me, member.profileId), {
                  name: `Unblock ${member.displayName}`,
                })}
              </View>
            </View>
          )),
        )}
      </>
    );
  };

  return (
    <SafeAreaView style={s.safe}>
      <View style={s.nav}>
        <TouchableOpacity
          style={s.navBack}
          onPress={() => router.back()}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <ChevronLeft size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={s.navTitle}>Your community</Text>
      </View>
      <ScrollView contentContainerStyle={s.body}>{content()}</ScrollView>
    </SafeAreaView>
  );
}
