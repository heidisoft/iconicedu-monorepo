import React, { useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Search, X } from 'lucide-react-native';
import type { AppColors } from '@/lib/theme';

/**
 * Search field for the conversation list. Styled with the app theme (not
 * NativeWind) so it matches the list around it in light and dark mode.
 */
export function ConversationSearchBar({
  value,
  onChangeText,
  onFocusChange,
  onCancel,
  colors,
  accessibilityLabel,
}: {
  value: string;
  onChangeText: (text: string) => void;
  onFocusChange?: (focused: boolean) => void;
  /** Called after Cancel has cleared the text and closed the keyboard. */
  onCancel?: () => void;
  colors: AppColors;
  accessibilityLabel: string;
}) {
  const inputRef = useRef<TextInput>(null);
  const [focused, setFocused] = useState(false);
  const searching = focused || value.length > 0;

  function setFocus(next: boolean) {
    setFocused(next);
    onFocusChange?.(next);
  }

  function cancel() {
    onChangeText('');
    inputRef.current?.blur();
    Keyboard.dismiss();
    setFocus(false);
    onCancel?.();
  }

  return (
    <View style={styles.row}>
      <View
        style={[
          styles.field,
          { backgroundColor: colors.inputBg, borderColor: colors.border },
        ]}
      >
        <Search size={17} color={colors.textMuted} />
        <TextInput
          ref={inputRef}
          value={value}
          onChangeText={onChangeText}
          onFocus={() => setFocus(true)}
          onBlur={() => setFocus(false)}
          placeholder="Search"
          placeholderTextColor={colors.textMuted}
          accessibilityLabel={accessibilityLabel}
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="never"
          underlineColorAndroid="transparent"
          maxFontSizeMultiplier={1.4}
          style={[styles.input, { color: colors.text }]}
        />
        {value.length > 0 ? (
          <Pressable
            onPress={() => onChangeText('')}
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            hitSlop={10}
          >
            <X size={16} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>
      {searching ? (
        <Pressable
          onPress={cancel}
          accessibilityRole="button"
          accessibilityLabel="Cancel search"
          hitSlop={8}
        >
          <Text
            maxFontSizeMultiplier={1.4}
            style={[styles.cancel, { color: colors.action }]}
          >
            Cancel
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  field: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    // Fixed: the messages list scrolls exactly this far to tuck the search away.
    height: 40,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  // No vertical padding: Android's default TextInput padding clips text in a fixed height.
  input: {
    flex: 1,
    alignSelf: 'stretch',
    fontSize: 16,
    paddingVertical: 0,
    paddingHorizontal: 0,
    textAlignVertical: 'center',
  },
  cancel: { fontSize: 16, fontWeight: '600' },
});
