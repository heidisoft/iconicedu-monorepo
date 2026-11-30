import React, { useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  Keyboard,
  type TextInputProps,
} from 'react-native';
import { cn } from '@iconicedu/ui-native/lib/utils';
import { Search, X } from 'lucide-react-native';

export type SearchBarProps = Omit<TextInputProps, 'value' | 'onChangeText'> & {
  value: string;
  onChangeText: (text: string) => void;
  onCancel?: () => void;
  showCancel?: boolean;
  className?: string;
};

/**
 * Pill-shaped search field in the style of chat apps: a magnifier on the left,
 * a clear button while there is text, and "Cancel" while searching, which
 * clears the text and closes the keyboard.
 */
export const SearchBar: React.FC<SearchBarProps> = ({
  value,
  onChangeText,
  onCancel,
  showCancel = false,
  className,
  placeholder = 'Search...',
  onFocus,
  onBlur,
  ...rest
}) => {
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<TextInput>(null);

  const handleCancel = useCallback(() => {
    onChangeText('');
    inputRef.current?.blur();
    Keyboard.dismiss();
    setFocused(false);
    onCancel?.();
  }, [onChangeText, onCancel]);

  return (
    <View className={cn('flex-row items-center gap-3', className)}>
      <View className="min-h-10 flex-1 flex-row items-center rounded-full bg-muted px-3.5 py-2">
        <Search size={17} color="#a1a1aa" style={{ marginRight: 8 }} />
        <TextInput
          ref={inputRef}
          className="flex-1 py-0 text-base text-foreground"
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor="#a1a1aa"
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="never"
          accessibilityLabel={placeholder}
          {...rest}
        />
        {value.length > 0 && (
          <Pressable
            onPress={() => onChangeText('')}
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            hitSlop={10}
          >
            <X size={16} color="#a1a1aa" />
          </Pressable>
        )}
      </View>
      {(showCancel || focused || value.length > 0) && onCancel && (
        <Pressable
          onPress={handleCancel}
          accessibilityRole="button"
          accessibilityLabel="Cancel search"
          hitSlop={8}
        >
          <Text className="text-base font-medium text-action">Cancel</Text>
        </Pressable>
      )}
    </View>
  );
};
