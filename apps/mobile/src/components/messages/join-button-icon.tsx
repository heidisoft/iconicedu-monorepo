import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Video } from 'lucide-react-native';

/** The platform's small ActivityIndicator is about 20pt square. */
const NATIVE_SMALL_SPINNER = 20;

/**
 * The Join button's camera icon, which turns into a spinner while the join
 * link is being fetched. The slot is fixed to the icon's size and the spinner
 * is scaled to fit, so the button keeps exactly the same size, text and
 * layout — only the icon animates.
 */
export function JoinButtonIcon({
  loading,
  size,
  color,
}: {
  loading: boolean;
  size: number;
  color: string;
}) {
  return (
    <View
      testID="join-icon-slot"
      style={{
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {loading ? (
        <ActivityIndicator
          size="small"
          color={color}
          testID="join-loading"
          style={{ transform: [{ scale: size / NATIVE_SMALL_SPINNER }] }}
        />
      ) : (
        <Video size={size} color={color} />
      )}
    </View>
  );
}
