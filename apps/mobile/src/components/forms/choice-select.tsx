import React, { useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text } from 'react-native';
import { ChevronDown } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SearchableSelectionSheet } from '@/components/sheets/native-selection-sheet';
import { useTheme } from '@/providers/theme-provider';

export type Choice = { id: string; label: string };

/** A field that opens a searchable list to pick one option from. */
export function ChoiceSelect({
  label,
  value,
  options,
  onChange,
  title = `Choose ${label.toLowerCase()}`,
  searchPlaceholder = 'Search',
  closeLabel = `Close ${label.toLowerCase()} list`,
  emptyMessage = 'Nothing found. Try another search.',
  placeholder = 'Select',
  disabled = false,
  testID,
}: {
  /** Names the field for screen readers. */
  label: string;
  value: string | null;
  options: readonly Choice[];
  onChange: (id: string) => void;
  title?: string;
  searchPlaceholder?: string;
  closeLabel?: string;
  emptyMessage?: string;
  placeholder?: string;
  disabled?: boolean;
  testID?: string;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.id === value);
  return (
    <>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityValue={{ text: selected?.label ?? placeholder }}
        accessibilityState={{ expanded: open, disabled }}
        disabled={disabled}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(true);
        }}
        style={[
          styles.selector,
          { backgroundColor: colors.inputBg, borderColor: colors.border },
        ]}
      >
        <Text
          style={[styles.value, { color: selected ? colors.text : colors.textMuted }]}
        >
          {selected?.label ?? placeholder}
        </Text>
        <ChevronDown size={20} color={colors.textMuted} />
      </Pressable>
      {open ? (
        <SearchableSelectionSheet
          visible
          options={[...options]}
          selectedId={value ?? ''}
          preserveOrder
          colors={colors}
          bottomInset={insets.bottom}
          title={title}
          searchPlaceholder={searchPlaceholder}
          closeLabel={closeLabel}
          emptyMessage={emptyMessage}
          onClose={() => setOpen(false)}
          onSelect={(option) => {
            onChange(option.id);
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  selector: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 16,
    borderWidth: 1,
    borderRadius: 16,
    marginBottom: 16,
  },
  value: { flex: 1, fontSize: 17 },
});
