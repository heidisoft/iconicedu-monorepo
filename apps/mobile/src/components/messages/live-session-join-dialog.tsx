import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Share2, Video } from 'lucide-react-native';
import { NativeSheet } from '@/components/sheets/native-sheet';
import { SheetHeader } from '@/components/sheets/option-sheet';
import { MeetingPasscode } from '@iconicedu/ui-native/components/MeetingPasscode';
import { useTheme } from '@/providers/theme-provider';
import {
  isClassroomPaused,
  paymentNeededCoverage,
} from '@/lib/billing/join-payment-needed';
import type { AppColors } from '@/lib/theme';
import { useMeetingDialogLaunch } from '@/hooks/use-meeting-dialog-launch';
import {
  getLiveSessionShareUrl,
  openLiveSession,
} from '@/lib/messages/open-live-session';
import {
  isExternalJoinHref,
  resolveExternalJoinProviderLabel,
} from '@/lib/messages/live-session-join';

export type ResolveJoinHref = () => Promise<{
  href: string;
  provider?: string;
  passcode?: string | null;
} | null>;

export type ExternalJoinTarget = {
  joinHref: string;
  providerLabel: string | null;
  passcode?: string | null;
  /**
   * Set when the class has not started yet (e.g. "Starts in 8m"): the sheet
   * shows the link ahead of time instead of saying the session is ready.
   */
  startsLabel?: string;
};

/**
 * The classroom "Join" flow shared by every conversation header: resolve a
 * server-issued join href (falling back to the static channel link), open
 * internal links directly, and confirm external providers in a dialog.
 */
export function useLiveSessionJoin(input: {
  liveJoinUrl?: string | null;
  onResolveJoinHref?: ResolveJoinHref;
  onJoinPress?: () => void;
}) {
  const { liveJoinUrl, onResolveJoinHref, onJoinPress } = input;
  const [externalJoinTarget, setExternalJoinTarget] = useState<ExternalJoinTarget | null>(
    null,
  );
  const [isResolvingJoin, setIsResolvingJoin] = useState(false);

  const canJoin = Boolean(liveJoinUrl || onResolveJoinHref);

  const handleJoinPress = useCallback(async () => {
    if (!liveJoinUrl && !onResolveJoinHref) return;
    if (isResolvingJoin) return;
    onJoinPress?.();

    // Precedence matches web's header pill: prefer the server join handler
    // (creates/reuses the live session and records attendance) over the
    // static channel-level link, which is only a fallback for when the
    // dynamic handler isn't wired or fails.
    let joinHref: string | null = null;
    let providerHint: string | undefined;
    let passcode: string | null | undefined;
    if (onResolveJoinHref) {
      setIsResolvingJoin(true);
      try {
        const resolved = await onResolveJoinHref();
        joinHref = resolved?.href ?? null;
        providerHint = resolved?.provider;
        passcode = resolved?.passcode;
      } catch (error) {
        // Payment needed: already explained; the static link must not bypass it.
        if (paymentNeededCoverage(error) || isClassroomPaused(error)) return;
        joinHref = null;
      } finally {
        setIsResolvingJoin(false);
      }
    }
    joinHref ??= liveJoinUrl ?? null;
    if (!joinHref) return;

    if (isExternalJoinHref(joinHref)) {
      setExternalJoinTarget({
        joinHref,
        passcode,
        providerLabel: resolveExternalJoinProviderLabel(joinHref, providerHint),
      });
      return;
    }
    void openLiveSession(joinHref);
  }, [isResolvingJoin, liveJoinUrl, onJoinPress, onResolveJoinHref]);

  const dialog = (
    <LiveSessionJoinDialog
      target={externalJoinTarget}
      onClose={() => setExternalJoinTarget(null)}
    />
  );

  return { canJoin, handleJoinPress, isResolvingJoin, dialog };
}

/**
 * "Session ready to join" for external providers, as a native bottom sheet
 * (system dimming, grabber, drag to dismiss). Shared by every surface that
 * offers a Join button so they all behave the same.
 */
export function LiveSessionJoinDialog({
  target,
  onClose,
}: {
  target: ExternalJoinTarget | null;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const meetingDialogLaunch = useMeetingDialogLaunch(Boolean(target));
  // Keep showing the last target while the sheet animates away.
  const lastTargetRef = useRef<ExternalJoinTarget | null>(target);
  if (target) lastTargetRef.current = target;
  const shown = target ?? lastTargetRef.current;

  const handleShare = useCallback(async () => {
    if (!shown?.joinHref) return;
    try {
      const shareUrl = await getLiveSessionShareUrl(shown.joinHref);
      await Share.share({ message: shareUrl, url: shareUrl });
    } catch {
      Alert.alert('Unable to share meeting', 'Please try again.');
    }
  }, [shown?.joinHref]);

  return (
    <NativeSheet
      visible={Boolean(target)}
      onClose={onClose}
      // iOS cannot present Safari until the sheet has fully gone.
      onDidDismiss={meetingDialogLaunch.onDismiss}
    >
      <SheetHeader
        title={
          shown?.startsLabel
            ? `Class ${lowerFirst(shown.startsLabel)}`
            : 'Session ready to join'
        }
        onClose={onClose}
        closeAccessibilityLabel="Close join dialog"
        colors={colors}
      />
      <View style={s.body}>
        <Text style={s.description}>
          {shown?.startsLabel
            ? 'The class has not started yet. Here is the link so you have it ready; Join opens 10 minutes before the start.'
            : 'This session opens in an external provider. Stay here until you are ready, then use the link below to join.'}
        </Text>
        <View style={s.linkBox}>
          <Text style={s.linkLabel}>Join link</Text>
          <Text style={s.linkValue}>{shown?.joinHref}</Text>
        </View>
        <MeetingPasscode
          passcode={shown?.passcode}
          color={colors.text}
          mutedColor={colors.textMuted}
        />
        <View style={s.footer}>
          <TouchableOpacity
            style={[s.button, s.buttonSecondary]}
            onPress={() => void handleShare()}
            activeOpacity={0.85}
            accessibilityLabel="Share join link"
          >
            <Share2 size={16} color={colors.text} />
            <Text style={s.buttonSecondaryText}>Share</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[s.button, s.buttonPrimary]}
            onPress={() => {
              if (shown?.joinHref) meetingDialogLaunch.queueLaunch(shown.joinHref);
              onClose();
            }}
            activeOpacity={0.85}
            accessibilityLabel={
              shown?.providerLabel ? `Open ${shown.providerLabel}` : 'Open session'
            }
          >
            <Video size={16} color={colors.actionForeground} />
            <Text style={s.buttonPrimaryText}>
              {shown?.providerLabel ? `Join ${shown.providerLabel}` : 'Join session'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </NativeSheet>
  );
}

function makeStyles(C: AppColors) {
  return StyleSheet.create({
    body: { gap: 16, paddingHorizontal: 20, paddingBottom: 8 },
    description: { fontSize: 15, lineHeight: 20, color: C.textMuted },
    linkBox: {
      gap: 6,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.inputBg,
      padding: 14,
    },
    linkLabel: {
      fontSize: 12,
      fontWeight: '700',
      letterSpacing: 0.5,
      textTransform: 'uppercase',
      color: C.textMuted,
    },
    linkValue: { fontSize: 14, lineHeight: 19, color: C.text },
    // Full-width stacked-equal buttons, the native sheet action layout.
    footer: { flexDirection: 'row', gap: 10 },
    button: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      flexDirection: 'row',
      gap: 8,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 13,
    },
    buttonSecondary: {
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.inputBg,
    },
    buttonPrimary: { backgroundColor: C.action },
    buttonSecondaryText: { fontSize: 15, fontWeight: '600', color: C.text },
    buttonPrimaryText: { fontSize: 15, fontWeight: '700', color: C.actionForeground },
  });
}

/** "Starts in 8m" → "starts in 8m", for "Class starts in 8m". */
function lowerFirst(text: string): string {
  return text ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}
