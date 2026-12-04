import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Star } from 'lucide-react-native';
import type { ActivityFeedLeafItemVM } from '@iconicedu/shared-types';
import type { AppColors } from '@/lib/theme';
import { rateSessionCompletion } from '@/lib/api/session-completions';

const EDIT_WINDOW_MS = 60_000;
const COMMENT_AUTOSAVE_MS = 600;
// Lets the just-picked stars stay visible (filled, disabled) for a beat before the
// "Thank you" confirmation replaces them — mirrors the web ActivityFeedbackRequest.
// Without this, submitting looked like the stars just vanished, since the
// confirmation appeared the instant the API resolved.
const CONFIRMATION_REVEAL_DELAY_MS = 500;
// Rating is optional. When the standalone "Rate your session" tile is left
// untouched, retire it after this long so it never turns into a permanent nag in
// the feed. Any interaction (a star, a comment keystroke) cancels the countdown.
const AUTO_DISMISS_MS = 5_000;

type CompletionStatus = 'pending' | 'confirmed' | 'disputed' | 'auto_confirmed';

export type RatingSubmitResult = { final: boolean };

type ActivityFeedbackRequestProps = {
  activity: ActivityFeedLeafItemVM;
  colors: AppColors;
  currentProfileId?: string | null;
  /**
   * Fires after each successful save. `final` is false while the low-rating
   * comment box is still open (the star tap saved the rating, the viewer may
   * still type a comment) and for comment autosaves; true for a 5-star tap or
   * an explicit "Submit feedback".
   */
  onRatingSubmit?: (result: RatingSubmitResult) => void;
  /**
   * Standalone tile (the feed's `session.feedback_request.sent` row) auto-hides
   * itself after AUTO_DISMISS_MS when untouched. The copy embedded in
   * ActivityCompletionCheck's "confirmed" step passes `false` — there it is part
   * of the completion flow, not a throwaway prompt.
   */
  autoDismiss?: boolean;
  /**
   * Drop the card chrome (border, fill, padding) when nested inside another
   * panel — e.g. ActivityCompletionCheck's "confirmed" step — so it does not
   * render as a card inside a card.
   */
  bare?: boolean;
};

type FeedbackMetadata = {
  sessionCompletionId: string | null;
  feedbackUiEnabled: boolean;
  sessionCompletionStatus: CompletionStatus | null;
};

type FeedbackState = {
  rating: number;
  comment: string;
  submittedAt: string | null;
};

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }

  return value as Record<string, unknown>;
}

function getFeedbackMetadata(activity: ActivityFeedLeafItemVM): FeedbackMetadata {
  const metadata = asRecord(activity.metadata);
  const sessionCompletion = asRecord(metadata.sessionCompletion);
  const rawStatus = sessionCompletion.status;
  return {
    sessionCompletionId:
      typeof sessionCompletion.id === 'string'
        ? sessionCompletion.id
        : typeof metadata.sessionCompletionId === 'string'
          ? metadata.sessionCompletionId
          : null,
    feedbackUiEnabled: metadata.feedbackUiEnabled !== false,
    sessionCompletionStatus:
      rawStatus === 'pending' ||
      rawStatus === 'confirmed' ||
      rawStatus === 'disputed' ||
      rawStatus === 'auto_confirmed'
        ? rawStatus
        : null,
  };
}

function getInitialFeedback(activity: ActivityFeedLeafItemVM): FeedbackState {
  const metadata = asRecord(activity.metadata);
  const feedback = asRecord(metadata.sessionCompletion);

  return {
    rating: typeof feedback.rating === 'number' ? feedback.rating : 0,
    comment: typeof feedback.ratingComment === 'string' ? feedback.ratingComment : '',
    submittedAt: typeof feedback.ratedAt === 'string' ? feedback.ratedAt : null,
  };
}

function resolveEditWindowOpen(submittedAt: string | null) {
  if (!submittedAt) {
    return false;
  }

  const submittedTimestamp = new Date(submittedAt).getTime();
  if (Number.isNaN(submittedTimestamp)) {
    return false;
  }

  return submittedTimestamp + EDIT_WINDOW_MS > Date.now();
}

function normalizeComment(value: string) {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function canRenderMobileActivityFeedbackRequest(activity: ActivityFeedLeafItemVM) {
  const metadata = getFeedbackMetadata(activity);
  if (!metadata.feedbackUiEnabled || !metadata.sessionCompletionId) {
    return false;
  }
  // Once the session has been confirmed or disputed through the completion check,
  // the standalone rating tile is redundant (confirm already offers an inline
  // rating) or inappropriate (a disputed session). Rating is optional — drop it.
  if (
    metadata.sessionCompletionStatus === 'confirmed' ||
    metadata.sessionCompletionStatus === 'auto_confirmed' ||
    metadata.sessionCompletionStatus === 'disputed'
  ) {
    return false;
  }
  return true;
}

export function ActivityFeedbackRequest({
  activity,
  colors,
  onRatingSubmit,
  autoDismiss = true,
  bare = false,
}: ActivityFeedbackRequestProps) {
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const initialFeedback = useMemo(() => getInitialFeedback(activity), [activity]);
  const metadata = useMemo(() => getFeedbackMetadata(activity), [activity]);

  const [rating, setRating] = useState(initialFeedback.rating);
  const [comment, setComment] = useState(initialFeedback.comment);
  const [lastSavedComment, setLastSavedComment] = useState(initialFeedback.comment);
  const [submittedAt, setSubmittedAt] = useState<string | null>(
    initialFeedback.submittedAt,
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isEditWindowOpen, setIsEditWindowOpen] = useState(() =>
    resolveEditWindowOpen(initialFeedback.submittedAt),
  );
  const [isCommentSaving, setIsCommentSaving] = useState(false);
  const [isCommentOpen, setIsCommentOpen] = useState(
    initialFeedback.rating > 0 &&
      initialFeedback.rating < 5 &&
      !initialFeedback.submittedAt,
  );
  const commentAutosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // True immediately when resuming an already-submitted rating (no artificial delay
  // on screen load) — only set with a delay for a fresh, in-session submit.
  const [showConfirmation, setShowConfirmation] = useState(() =>
    Boolean(initialFeedback.submittedAt),
  );
  const confirmationTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Sticky for the life of this instance — a dismissed tile must not reappear when
  // the parent feed re-renders with a fresh metadata object.
  const [isDismissed, setIsDismissed] = useState(false);
  const autoDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setRating(initialFeedback.rating);
    setComment(initialFeedback.comment);
    setLastSavedComment(initialFeedback.comment);
    setSubmittedAt(initialFeedback.submittedAt);
    setError(null);
    setIsEditing(false);
    setIsEditWindowOpen(resolveEditWindowOpen(initialFeedback.submittedAt));
    setIsCommentSaving(false);
    setIsCommentOpen(
      initialFeedback.rating > 0 &&
        initialFeedback.rating < 5 &&
        !initialFeedback.submittedAt,
    );
    setShowConfirmation(Boolean(initialFeedback.submittedAt));
  }, [initialFeedback]);

  // Optional-rating auto-dismiss: fade the untouched standalone tile out after a
  // few seconds. Re-runs whenever the "has the user engaged?" inputs change, so
  // the first star or comment keystroke tears the timer down via the cleanup.
  useEffect(() => {
    if (
      autoDismiss === false ||
      isDismissed ||
      rating > 0 ||
      submittedAt ||
      normalizeComment(comment) ||
      isSubmitting ||
      isCommentSaving
    ) {
      return;
    }

    autoDismissTimerRef.current = setTimeout(() => {
      autoDismissTimerRef.current = null;
      setIsDismissed(true);
    }, AUTO_DISMISS_MS);

    return () => {
      if (autoDismissTimerRef.current) {
        clearTimeout(autoDismissTimerRef.current);
        autoDismissTimerRef.current = null;
      }
    };
  }, [
    autoDismiss,
    isDismissed,
    rating,
    submittedAt,
    comment,
    isSubmitting,
    isCommentSaving,
  ]);

  useEffect(() => {
    return () => {
      if (commentAutosaveTimerRef.current) {
        clearTimeout(commentAutosaveTimerRef.current);
      }
      if (autoDismissTimerRef.current) {
        clearTimeout(autoDismissTimerRef.current);
      }
      if (confirmationTimeoutRef.current) {
        clearTimeout(confirmationTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!submittedAt) {
      setIsEditWindowOpen(false);
      return;
    }

    const submittedTimestamp = new Date(submittedAt).getTime();
    if (Number.isNaN(submittedTimestamp)) {
      setIsEditWindowOpen(false);
      return;
    }

    const remainingMs = submittedTimestamp + EDIT_WINDOW_MS - Date.now();
    if (remainingMs <= 0) {
      setIsEditWindowOpen(false);
      return;
    }

    const timer = setTimeout(() => {
      setIsEditWindowOpen(false);
    }, remainingMs);

    return () => clearTimeout(timer);
  }, [submittedAt]);

  const canSubmit = metadata.feedbackUiEnabled && Boolean(metadata.sessionCompletionId);
  const hasLowRating = canSubmit && rating > 0 && rating < 5;
  const shouldShowCommentBox =
    hasLowRating && (isEditing || !submittedAt || isCommentOpen);
  const isSubmitted = Boolean(submittedAt) && !isEditing && !shouldShowCommentBox;
  const normalizedDraftComment = normalizeComment(comment);
  const normalizedSavedComment = normalizeComment(lastSavedComment);
  const hasPendingCommentChanges =
    shouldShowCommentBox && normalizedDraftComment !== normalizedSavedComment;

  const submitFeedback = useCallback(
    async (
      nextRating: number,
      nextComment?: string,
      options?: {
        keepCommentOpen?: boolean;
        savingComment?: boolean;
        final?: boolean;
      },
    ) => {
      if (!canSubmit || nextRating < 1 || nextRating > 5) {
        return;
      }

      if (options?.savingComment) {
        setIsCommentSaving(true);
      } else {
        setIsSubmitting(true);
      }
      setError(null);
      try {
        await rateSessionCompletion({
          orgId: activity.ids.orgId,
          sessionCompletionId: metadata.sessionCompletionId!,
          rating: nextRating,
          comment: nextComment ?? null,
        });

        const nextSubmittedAt = new Date().toISOString();
        const nextResolvedComment = nextComment ?? '';
        setRating(nextRating);
        setLastSavedComment(nextResolvedComment);
        setSubmittedAt(nextSubmittedAt);
        setIsEditing(false);
        setIsEditWindowOpen(true);
        setIsCommentOpen(Boolean(options?.keepCommentOpen && nextRating < 5));

        if (options?.savingComment) {
          // A comment autosave on an already-submitted rating — the confirmation
          // card is already showing (or about to be), don't hide/re-delay it, that
          // would just flicker while the user is typing.
          setShowConfirmation(true);
        } else {
          setShowConfirmation(false);
          if (confirmationTimeoutRef.current) {
            clearTimeout(confirmationTimeoutRef.current);
          }
          confirmationTimeoutRef.current = setTimeout(() => {
            confirmationTimeoutRef.current = null;
            setShowConfirmation(true);
          }, CONFIRMATION_REVEAL_DELAY_MS);
        }
        onRatingSubmit?.({ final: options?.final ?? false });
      } catch (submitError) {
        setError(
          submitError instanceof Error
            ? submitError.message
            : 'Unable to submit feedback',
        );
      } finally {
        if (options?.savingComment) {
          setIsCommentSaving(false);
        } else {
          setIsSubmitting(false);
        }
      }
    },
    [activity.ids.orgId, canSubmit, metadata.sessionCompletionId, onRatingSubmit],
  );

  const handleSelectRating = async (value: number) => {
    if (isSubmitting || isCommentSaving || isSubmitted) {
      return;
    }

    setError(null);
    setRating(value);
    await submitFeedback(
      value,
      value < 5 ? (normalizedDraftComment ?? undefined) : undefined,
      {
        keepCommentOpen: value < 5,
        // Below 5 the comment box opens — not finished until it is submitted.
        final: value === 5,
      },
    );
  };

  const handleResetRating = () => {
    setIsEditing(true);
    setIsCommentOpen(rating > 0 && rating < 5);
    setError(null);
  };

  const handleSaveComment = async () => {
    if (isSubmitting || isCommentSaving || rating < 1) {
      return;
    }

    if (hasPendingCommentChanges || !submittedAt) {
      await submitFeedback(rating, normalizedDraftComment ?? undefined, { final: true });
      return;
    }

    setIsEditing(false);
    setIsCommentOpen(false);
    onRatingSubmit?.({ final: true });
  };

  useEffect(() => {
    if (!shouldShowCommentBox || !submittedAt || isSubmitting || isCommentSaving) {
      return;
    }

    if (!hasPendingCommentChanges) {
      return;
    }

    if (commentAutosaveTimerRef.current) {
      clearTimeout(commentAutosaveTimerRef.current);
    }

    commentAutosaveTimerRef.current = setTimeout(() => {
      commentAutosaveTimerRef.current = null;
      void submitFeedback(rating, normalizedDraftComment ?? undefined, {
        keepCommentOpen: true,
        savingComment: true,
      });
    }, COMMENT_AUTOSAVE_MS);

    return () => {
      if (commentAutosaveTimerRef.current) {
        clearTimeout(commentAutosaveTimerRef.current);
        commentAutosaveTimerRef.current = null;
      }
    };
  }, [
    hasPendingCommentChanges,
    isCommentSaving,
    isSubmitting,
    normalizedDraftComment,
    rating,
    shouldShowCommentBox,
    submitFeedback,
    submittedAt,
  ]);

  if (!metadata.feedbackUiEnabled || isDismissed) {
    return null;
  }

  return (
    <View style={[styles.card, bare && styles.cardBare]}>
      <View style={styles.cardHeader}>
        <Text style={styles.kicker}>Rate your session</Text>
        {isSubmitted && isEditWindowOpen && showConfirmation ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Edit rating"
            onPress={handleResetRating}
            style={styles.editButton}
          >
            <Text style={[styles.editButtonText, { color: colors.teal }]}>
              Edit rating
            </Text>
          </Pressable>
        ) : null}
      </View>

      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Session feedback rating"
        style={styles.starRow}
      >
        {Array.from({ length: 5 }).map((_, index) => {
          const value = index + 1;
          const isActive = value <= rating;
          return (
            <Pressable
              key={value}
              accessibilityRole="button"
              accessibilityLabel={`Rate ${value} star${value === 1 ? '' : 's'}`}
              accessibilityState={{ disabled: !canSubmit || isSubmitting || isSubmitted }}
              disabled={!canSubmit || isSubmitting || isSubmitted}
              onPress={() => void handleSelectRating(value)}
            >
              {/* Static style on an inner View — NativeWind's interop drops
                  Pressable's function-form style. */}
              <View style={[styles.starButton, { borderColor: colors.border }]}>
                <Star
                  size={22}
                  color={isActive ? colors.warning : colors.textMuted}
                  fill={isActive ? colors.warning : 'transparent'}
                />
              </View>
            </Pressable>
          );
        })}
      </View>

      {shouldShowCommentBox ? (
        <View style={styles.commentWrap}>
          <TextInput
            value={comment}
            onChangeText={(value) => {
              setComment(value);
              if (error) {
                setError(null);
              }
            }}
            placeholder="Tell us what could be better..."
            placeholderTextColor={colors.textFaint}
            multiline
            style={[
              styles.commentInput,
              {
                borderColor: colors.border,
                backgroundColor: colors.inputBg,
                color: colors.text,
              },
            ]}
          />
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Submit feedback"
            disabled={isSubmitting || isCommentSaving}
            onPress={() => void handleSaveComment()}
            activeOpacity={0.8}
            style={[
              styles.saveButton,
              {
                backgroundColor: colors.teal,
                opacity: isSubmitting || isCommentSaving ? 0.7 : 1,
              },
            ]}
          >
            <Text style={styles.saveButtonText}>
              {isSubmitting || isCommentSaving ? 'Saving...' : 'Submit feedback'}
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {isSubmitted && showConfirmation ? (
        <View style={[styles.submittedCard, { backgroundColor: colors.inputBg }]}>
          <Text style={[styles.submittedTitle, { color: colors.text }]}>
            Thank you for your feedback.
          </Text>
        </View>
      ) : null}

      {!isSubmitted && !canSubmit ? (
        <Text style={[styles.supportText, { color: colors.textMuted }]}>
          Feedback is unavailable for this session.
        </Text>
      ) : null}

      {error ? <Text style={styles.errorText}>{error}</Text> : null}
    </View>
  );
}

function makeStyles(colors: AppColors) {
  return StyleSheet.create({
    // Parent owns the spacing above (row widget margin / panel gap).
    card: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
      alignSelf: 'stretch',
      width: '100%',
      padding: 14,
      gap: 10,
    },
    cardBare: {
      borderWidth: 0,
      backgroundColor: 'transparent',
      padding: 0,
    },
    cardHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },
    kicker: {
      fontSize: 12,
      fontWeight: '700',
      letterSpacing: 0.5,
      textTransform: 'uppercase',
      color: colors.textMuted,
    },
    editButton: {
      paddingVertical: 2,
    },
    editButtonText: {
      fontSize: 13,
      fontWeight: '600',
    },
    starRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    starButton: {
      width: 40,
      height: 40,
      borderRadius: 20,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.card,
    },
    commentWrap: {
      gap: 8,
    },
    commentInput: {
      minHeight: 112,
      borderWidth: 1,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 14,
      lineHeight: 20,
      textAlignVertical: 'top',
    },
    saveButton: {
      borderRadius: 10,
      paddingVertical: 10,
      alignItems: 'center',
      justifyContent: 'center',
    },
    saveButtonText: {
      color: '#ffffff',
      fontSize: 13,
      fontWeight: '700',
    },
    submittedCard: {
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    submittedTitle: {
      fontSize: 14,
      fontWeight: '700',
    },
    supportText: {
      fontSize: 13,
      lineHeight: 19,
    },
    errorText: {
      fontSize: 13,
      lineHeight: 19,
      color: colors.red,
    },
  });
}
