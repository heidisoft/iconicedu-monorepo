import React, { useEffect, useState } from 'react';
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

const EXPAND_DURATION_MS = 260;
const NAME_GAP = 6;
/** Room after the name so the next overlapping avatar never covers it. */
const NAME_TRAILING_SPACE = 14;

/**
 * A participant avatar in a conversation header. Pressing it slides the
 * person's name out beside the avatar; the avatar itself is unchanged.
 *
 * The name's width and opacity animate on the UI thread (Reanimated), so the
 * avatars after it glide aside smoothly, including on Android.
 */
export function ExpandableParticipantAvatar({
  name,
  initials,
  size,
  backgroundColor,
  foregroundColor,
  borderColor,
  nameStyle,
  nameMaxWidth,
  expanded,
  onPress,
  marginLeft = 0,
  zIndex,
  nameTestID,
}: {
  name: string;
  initials: string;
  size: number;
  backgroundColor: string;
  foregroundColor: string;
  borderColor: string;
  nameStyle?: StyleProp<TextStyle>;
  nameMaxWidth: number;
  expanded: boolean;
  onPress: () => void;
  marginLeft?: number;
  zIndex?: number;
  nameTestID?: string;
}) {
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(expanded ? 1 : 0);
  // The name's natural one-line width, measured off-screen.
  const [nameWidth, setNameWidth] = useState(0);
  const openWidth = useSharedValue(0);

  useEffect(() => {
    progress.value = withTiming(expanded ? 1 : 0, {
      duration: reduceMotion ? 0 : EXPAND_DURATION_MS,
      easing: Easing.out(Easing.cubic),
    });
  }, [expanded, progress, reduceMotion]);

  useEffect(() => {
    openWidth.value = nameWidth ? nameWidth + NAME_GAP + NAME_TRAILING_SPACE : 0;
  }, [nameWidth, openWidth]);

  const revealStyle = useAnimatedStyle(() => ({
    width: openWidth.value * progress.value,
    opacity: progress.value,
  }));
  const slideStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (1 - progress.value) * -8 }],
  }));

  const onMeasure = (event: LayoutChangeEvent) => {
    const width = Math.ceil(event.nativeEvent.layout.width);
    if (width !== nameWidth) setNameWidth(width);
  };

  return (
    // TouchableOpacity with a plain style array: NativeWind's interop drops
    // Pressable's function `style`, which lost the row layout on device.
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.75}
      accessibilityRole="button"
      accessibilityLabel={expanded ? `Hide ${name}` : `Show ${name}`}
      accessibilityState={{ expanded }}
      hitSlop={4}
      style={[styles.row, { marginLeft, zIndex }]}
    >
      <View
        style={[
          styles.avatar,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor,
            borderColor,
          },
        ]}
      >
        <Text style={[styles.initials, { color: foregroundColor }]}>{initials}</Text>
      </View>
      {/*
        Clipped by the animating width; the name keeps its own width (absolute
        track) so it slides out whole instead of re-wrapping every frame.
      */}
      <Animated.View style={[styles.reveal, { height: size }, revealStyle]}>
        <Animated.View style={[styles.nameTrack, slideStyle]}>
          <Text
            style={[nameStyle, { maxWidth: nameMaxWidth }]}
            numberOfLines={1}
            onLayout={onMeasure}
            testID={expanded ? nameTestID : undefined}
          >
            {name}
          </Text>
        </Animated.View>
      </Animated.View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  avatar: { alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  initials: { fontSize: 11, fontWeight: '700' },
  // Height is the avatar size (set inline): a percentage height here resolved
  // against the whole screen in the hero header and stretched the tray.
  reveal: { overflow: 'hidden' },
  nameTrack: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: NAME_GAP,
    width: 1000,
    flexDirection: 'row',
    alignItems: 'center',
  },
});
