import React, { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Pin } from 'lucide-react-native';
import type { FamilyContactVM } from '@iconicedu/shared-types';
import { formatCalendarDay } from '@iconicedu/utils';
import { AskQuestionSheet } from '@/components/home/ask-question-sheet';
import { AvatarImage } from '@/components/profile/avatar-image';
import { useOpenSupport } from '@/hooks/use-open-support';
import { useOrgPermissions } from '@/hooks/use-org-permissions';
import { ensureDirectMessageChannelForProfiles } from '@/lib/api/channel/queries';
import { fetchMyContacts } from '@/lib/api/staff-assignments';
import {
  MESSAGE_TITLE_FONT_SIZE,
  MESSAGE_TITLE_FONT_WEIGHT,
} from '@/lib/message-title-typography';
import { useTheme } from '@/providers/theme-provider';

/** Who a parent can ask (ADR-029). Nothing at all when there is nobody to show. */
type FamilyContactsCardProps = {
  orgId: string;
  /** The parent's own profile. */
  profileId: string;
};

/** Only with the Dedicated staff & teams add-on on (ADR-040 §8). */
export function FamilyContactsCard(props: FamilyContactsCardProps) {
  const { hasAddOn } = useOrgPermissions();
  return hasAddOn('dedicated_staff') ? <FamilyContacts {...props} /> : null;
}

/** The parent's contacts, or none while Dedicated staff & teams is off. */
export function useFamilyContacts(orgId: string, profileId: string) {
  const { hasAddOn } = useOrgPermissions();
  const on = hasAddOn('dedicated_staff');
  const { data } = useQuery({
    queryKey: ['myContacts', orgId, profileId] as const,
    queryFn: () => fetchMyContacts(orgId),
    enabled: on && Boolean(orgId && profileId),
    staleTime: 60_000,
    retry: 1,
  });
  return on ? (data?.contacts ?? []) : [];
}

/**
 * ADR-040 §9: with lessons coming, the parent's contact sits at the top right in
 * place of Support: their avatar and "Ask Marc", opening the ask-a-question sheet.
 * Families without a contact keep `fallback` (the Support button).
 */
export function FamilyContactButton({
  orgId,
  profileId,
  fallback,
}: FamilyContactsCardProps & { fallback: React.ReactNode }) {
  const { colors } = useTheme();
  const openSupport = useOpenSupport(orgId);
  const [asking, setAsking] = useState<FamilyContactVM | null>(null);
  const [contact] = useFamilyContacts(orgId, profileId);
  if (!contact) return <>{fallback}</>;
  const firstName = contact.displayName.trim().split(/\s+/)[0] || contact.displayName;
  const initial = (
    <View style={[styles.buttonAvatar, { backgroundColor: colors.tealBg }]}>
      <Text style={[styles.buttonText, { color: colors.teal }]}>
        {contact.displayName.slice(0, 1).toUpperCase()}
      </Text>
    </View>
  );
  return (
    <>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={`Ask ${contact.displayName} a question`}
        onPress={() => setAsking(contact)}
        activeOpacity={0.8}
        style={[
          styles.button,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        {contact.avatarUrl ? (
          <AvatarImage
            uri={contact.avatarUrl}
            fallback={initial}
            style={styles.buttonAvatar}
          />
        ) : (
          initial
        )}
        <Text style={[styles.buttonText, { color: colors.text }]}>Ask {firstName}</Text>
      </TouchableOpacity>
      <AskQuestionSheet
        orgId={orgId}
        contact={asking}
        onClose={() => setAsking(null)}
        onOpenConversation={openSupport ?? undefined}
      />
    </>
  );
}

/** Messages a contact, or asks through support where direct messages aren't allowed. */
function useMessageContact({ orgId, profileId }: FamilyContactsCardProps) {
  const router = useRouter();
  const openSupport = useOpenSupport(orgId);
  const [opening, setOpening] = useState(false);
  const [asking, setAsking] = useState<FamilyContactVM | null>(null);

  const message = async (contact: FamilyContactVM) => {
    if (contact.messaging !== 'direct') {
      setAsking(contact);
      return;
    }
    setOpening(true);
    try {
      const result = await ensureDirectMessageChannelForProfiles(
        orgId,
        profileId,
        contact.profileId,
      );
      if (!result) {
        // No longer allowed since this loaded: support still takes the question.
        openSupport?.();
        return;
      }
      router.push({
        pathname: '/(app)/dm/[channelId]',
        params: {
          ...result,
          presenceProfileId: contact.profileId,
          messageUiThemeKey: 'classic',
          subtitle: 'Direct Message',
        },
      } as never);
    } catch {
      Alert.alert('Unable to open conversation', 'Please try again.');
    } finally {
      setOpening(false);
    }
  };

  const sheet = (
    <AskQuestionSheet
      orgId={orgId}
      contact={asking}
      onClose={() => setAsking(null)}
      onOpenConversation={openSupport ?? undefined}
    />
  );
  return { message, opening, sheet };
}

const looksAfter = (contact: FamilyContactVM) =>
  `Looks after ${[
    ...(contact.forFamily ? ['your family'] : []),
    ...contact.classrooms,
  ].join(', ')}`;

const awayText = (contact: FamilyContactVM) =>
  contact.awayUntil
    ? [
        `Away until ${formatCalendarDay(contact.awayUntil)}.`,
        contact.coverName ? `${contact.coverName} is covering.` : null,
      ]
        .filter(Boolean)
        .join(' ')
    : null;

/**
 * ADR-042 §8: the parent's contacts as rows like a direct message, for the top of
 * Messages. Nothing when there is nobody to show.
 */
export function FamilyContactRows(props: FamilyContactsCardProps) {
  const { colors } = useTheme();
  const contacts = useFamilyContacts(props.orgId, props.profileId);
  const { message, opening, sheet } = useMessageContact(props);
  if (!contacts.length) return null;
  return (
    <View>
      {contacts.map((contact) => {
        const initial = (
          <View style={[styles.rowAvatar, { backgroundColor: colors.tealBg }]}>
            <Text style={[styles.rowInitial, { color: colors.teal }]}>
              {contact.displayName.slice(0, 1).toUpperCase()}
            </Text>
          </View>
        );
        return (
          <Pressable
            key={contact.profileId}
            accessibilityRole="button"
            accessibilityLabel={`${
              contact.messaging === 'direct' ? 'Message' : 'Ask'
            } ${contact.displayName}, your contact`}
            accessibilityState={{ disabled: opening }}
            disabled={opening}
            onPress={() => void message(contact)}
            style={({ pressed }) => [
              styles.dmRow,
              pressed && { backgroundColor: colors.inputBg },
            ]}
          >
            {contact.avatarUrl ? (
              <AvatarImage
                uri={contact.avatarUrl}
                fallback={initial}
                style={styles.rowAvatar}
              />
            ) : (
              initial
            )}
            <View style={styles.rowContent}>
              <Text style={[styles.rowName, { color: colors.text }]} numberOfLines={1}>
                {contact.displayName}
              </Text>
              <Text
                style={[styles.rowPreview, { color: colors.textMuted }]}
                numberOfLines={1}
              >
                {awayText(contact) ?? looksAfter(contact)}
              </Text>
            </View>
            <Pin size={14} color={colors.textMuted} />
          </Pressable>
        );
      })}
      <View style={[styles.rowLine, { backgroundColor: colors.border }]} />
      {sheet}
    </View>
  );
}

function FamilyContacts(props: FamilyContactsCardProps) {
  const { colors } = useTheme();
  const contacts = useFamilyContacts(props.orgId, props.profileId);
  const { message, opening, sheet } = useMessageContact(props);
  if (!contacts.length) return null;

  const muted = [styles.detail, { color: colors.textMuted }];
  return (
    <View
      style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
    >
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
        {contacts.length === 1 ? 'Your contact' : 'Your contacts'}
      </Text>
      {contacts.map((contact) => {
        const direct = contact.messaging === 'direct';
        const initial = (
          <View style={[styles.avatar, { backgroundColor: colors.tealBg }]}>
            <Text style={[styles.title, { color: colors.teal }]}>
              {contact.displayName.slice(0, 1).toUpperCase()}
            </Text>
          </View>
        );
        return (
          <View key={contact.profileId} style={styles.row}>
            {contact.avatarUrl ? (
              <AvatarImage
                uri={contact.avatarUrl}
                fallback={initial}
                style={styles.avatar}
              />
            ) : (
              initial
            )}
            <View style={styles.text}>
              <Text style={[styles.name, { color: colors.text }]}>
                {contact.displayName}
              </Text>
              <Text style={muted}>{looksAfter(contact)}</Text>
              {contact.awayUntil ? <Text style={muted}>{awayText(contact)}</Text> : null}
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={
                  direct
                    ? `Message ${contact.displayName}`
                    : `Ask ${contact.displayName} a question`
                }
                accessibilityState={{ disabled: opening }}
                disabled={opening}
                onPress={() => void message(contact)}
                style={styles.action}
              >
                <Text style={[styles.name, { color: colors.teal }]}>
                  {direct ? 'Message' : 'Ask a question'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        );
      })}
      {sheet}
    </View>
  );
}

const styles = StyleSheet.create({
  // The same sizes as a conversation row in Messages.
  dmRow: {
    minHeight: 70,
    paddingHorizontal: 16,
    paddingVertical: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rowAvatar: {
    width: 50,
    height: 50,
    borderRadius: 25,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowInitial: { fontSize: 18, fontWeight: '700' },
  rowContent: { flex: 1, minWidth: 0, gap: 3 },
  rowName: { fontSize: MESSAGE_TITLE_FONT_SIZE, fontWeight: MESSAGE_TITLE_FONT_WEIGHT },
  rowPreview: { fontSize: 14, lineHeight: 18 },
  rowLine: {
    marginLeft: 78,
    marginRight: 16,
    marginVertical: 4,
    height: StyleSheet.hairlineWidth,
  },
  card: { padding: 16, borderRadius: 16, borderWidth: 1, gap: 14 },
  title: { fontSize: 16, fontWeight: '700' },
  row: { flexDirection: 'row', gap: 12 },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, minWidth: 0, gap: 2 },
  name: { fontSize: 15, fontWeight: '600' },
  detail: { fontSize: 14 },
  action: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    paddingLeft: 4,
    paddingRight: 12,
    borderRadius: 999,
    borderWidth: 1,
  },
  buttonAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 14, fontWeight: '600' },
});
