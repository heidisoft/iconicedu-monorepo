import React, { useEffect, useRef, useState } from 'react';
import { Animated, LayoutAnimation, StyleSheet, View } from 'react-native';

/** How long the skeleton takes to hand over to the list. */
export const CONVERSATION_REVEAL_MS = 180;

/**
 * Shows a conversation's list once it has settled, cross-fading from the
 * theme skeleton. The list lays out underneath (invisible) while it measures
 * its rows and scrolls to the newest message, so the reader never sees posts
 * jump or threads push each other around on the way in.
 */
export function ConversationReveal({
  ready,
  skeleton,
  children,
}: {
  /** The list has measured and scrolled into place. */
  ready: boolean;
  skeleton: React.ReactNode;
  children: React.ReactNode;
}) {
  const progress = useRef(new Animated.Value(ready ? 1 : 0)).current;
  const [skeletonGone, setSkeletonGone] = useState(ready);

  useEffect(() => {
    if (!ready || skeletonGone) return;
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: CONVERSATION_REVEAL_MS,
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished) setSkeletonGone(true);
    });
    return () => animation.stop();
  }, [progress, ready, skeletonGone]);

  return (
    <View style={styles.fill}>
      <Animated.View
        style={[styles.fill, { opacity: progress }]}
        testID="conversation-reveal-content"
      >
        {children}
      </Animated.View>
      {skeletonGone ? null : (
        <Animated.View
          pointerEvents="none"
          testID="conversation-reveal-skeleton"
          style={[
            StyleSheet.absoluteFill,
            {
              opacity: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [1, 0],
              }),
            },
          ]}
        >
          {skeleton}
        </Animated.View>
      )}
    </View>
  );
}

/**
 * Animates the next layout change (a thread opening, closing, or gaining
 * replies) instead of jumping to the new size in one frame. Rows around it
 * move with it, because the whole native layout pass is animated.
 */
export function animateNextLayout(duration = 200) {
  try {
    LayoutAnimation.configureNext({
      duration,
      create: { type: 'easeInEaseOut', property: 'opacity' },
      update: { type: 'easeInEaseOut' },
      delete: { type: 'easeInEaseOut', property: 'opacity' },
    });
  } catch {
    // Animation is decoration; never let it block the state change.
  }
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
