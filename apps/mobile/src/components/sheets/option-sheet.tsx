import React from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type AccessibilityRole,
  type AccessibilityState,
} from 'react-native';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  X,
  type LucideIcon,
} from 'lucide-react-native';
import {
  SHEET_HEADER_BUTTON_SIZE,
  SHEET_HEADER_SPACING,
  SHEET_SUBTITLE_TEXT,
  SHEET_TITLE_TEXT,
} from '@/lib/sheets/sheet-typography';
import type { AppColors } from '@/lib/theme';

/**
 * Shared look for option and action lists shown in a <NativeSheet>, modelled
 * on the composer's audience picker: a bold title, a colour-coded circle on
 * every row, and clear selection marks. Colours come from theme tokens only.
 */
export type OptionTone =
  | 'leaf'
  | 'periwinkle'
  | 'peach'
  | 'lime'
  | 'pink'
  | 'neutral'
  | 'danger';

export function optionToneColors(
  tone: OptionTone,
  colors: AppColors,
): { bg: string; fg: string } {
  switch (tone) {
    case 'leaf':
      return { bg: colors.primarySubtle, fg: colors.primary };
    case 'periwinkle':
      return { bg: colors.periwinkle, fg: colors.periwinkleFg };
    case 'peach':
      return { bg: colors.peach, fg: colors.peachFg };
    case 'lime':
      return { bg: colors.lime, fg: colors.limeFg };
    case 'pink':
      return { bg: colors.pink, fg: colors.pinkFg };
    case 'danger':
      return { bg: colors.warningSubtle, fg: colors.red };
    default:
      return { bg: colors.inkSubtle, fg: colors.text };
  }
}

/**
 * The one header for every sheet: a round 44pt button on the left (back
 * chevron or close ✕), a centred title in the app's title type
 * (SHEET_TITLE_TEXT), and a balancing slot on the right for a busy spinner or
 * a trailing action such as "Save". Use it instead of hand-rolled headers so
 * sizes, weights and spacing match across sheets.
 */
export function SheetHeader({
  title,
  subtitle,
  onBack,
  onClose,
  backAccessibilityLabel = 'Back',
  closeAccessibilityLabel = 'Close',
  badge,
  trailing,
  busy,
  divider = false,
  buttonDisabled = false,
  flush = false,
  colors,
}: {
  title: string;
  subtitle?: string | null;
  /** Shows a back chevron (takes precedence over onClose). */
  onBack?: () => void;
  /** Shows a close ✕ when there is no onBack. */
  onClose?: () => void;
  backAccessibilityLabel?: string;
  closeAccessibilityLabel?: string;
  /** Small marker next to the title, e.g. the AI badge. */
  badge?: React.ReactNode;
  /** Right-hand action, e.g. a "Save" button. Replaces the spacer. */
  trailing?: React.ReactNode;
  busy?: boolean;
  /** Hairline under the header, for sheets whose body scrolls under it. */
  divider?: boolean;
  /** Disables the back/close button, e.g. while saving. */
  buttonDisabled?: boolean;
  /** Drops the side padding when the sheet body already pads its content. */
  flush?: boolean;
  colors: AppColors;
}) {
  const leading = onBack ? (
    <TouchableOpacity
      onPress={onBack}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={backAccessibilityLabel}
      accessibilityState={{ disabled: buttonDisabled }}
      disabled={buttonDisabled}
      style={[
        styles.headerButton,
        { backgroundColor: colors.inputBg },
        buttonDisabled && styles.disabled,
      ]}
    >
      <ChevronLeft size={20} color={colors.text} />
    </TouchableOpacity>
  ) : onClose ? (
    <TouchableOpacity
      onPress={onClose}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={closeAccessibilityLabel}
      accessibilityState={{ disabled: buttonDisabled }}
      disabled={buttonDisabled}
      style={[
        styles.headerButton,
        { backgroundColor: colors.inputBg },
        buttonDisabled && styles.disabled,
      ]}
    >
      <X size={18} color={colors.text} />
    </TouchableOpacity>
  ) : (
    <View style={styles.headerSlot} />
  );

  return (
    <View
      testID="sheet-header"
      style={[
        styles.header,
        flush && styles.headerFlush,
        divider && {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        },
      ]}
    >
      {leading}
      <View style={styles.headerText}>
        <View style={styles.titleRow}>
          {badge}
          <Text
            accessibilityRole="header"
            style={[SHEET_TITLE_TEXT, { color: colors.text }]}
            numberOfLines={1}
          >
            {title}
          </Text>
        </View>
        {subtitle ? (
          <Text
            style={[SHEET_SUBTITLE_TEXT, styles.subtitle, { color: colors.textMuted }]}
            numberOfLines={2}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
      <View style={styles.headerSlot}>
        {busy ? <ActivityIndicator size="small" color={colors.action} /> : trailing}
      </View>
    </View>
  );
}

/** Round, colour-coded leading marker; pass an icon or custom content (initials). */
export function OptionIcon({
  Icon,
  tone,
  colors,
  size = 36,
  children,
}: {
  Icon?: LucideIcon;
  tone: OptionTone;
  colors: AppColors;
  size?: number;
  children?: React.ReactNode;
}) {
  const { bg, fg } = optionToneColors(tone, colors);
  return (
    <View
      style={[
        styles.icon,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: bg },
      ]}
    >
      {Icon ? <Icon size={Math.round(size * 0.5)} color={fg} /> : children}
    </View>
  );
}

export function OptionRow({
  leading,
  label,
  sublabel,
  value,
  trailing = null,
  selected = false,
  destructive = false,
  disabled = false,
  onPress,
  colors,
  accessibilityLabel,
  accessibilityHint,
  accessibilityRole,
  testID,
}: {
  leading?: React.ReactNode;
  label: string;
  sublabel?: string | null;
  /** Right-aligned current value, e.g. "Muted". */
  value?: string | null;
  trailing?: 'check' | 'checkbox' | 'chevron' | null;
  selected?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  onPress: () => void;
  colors: AppColors;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityRole?: AccessibilityRole;
  testID?: string;
}) {
  const state: AccessibilityState =
    trailing === 'checkbox'
      ? { checked: selected, selected, disabled }
      : { selected, disabled };
  return (
    <TouchableOpacity
      style={[
        styles.row,
        selected && trailing !== 'chevron'
          ? { backgroundColor: colors.actionSubtle }
          : null,
        disabled ? styles.disabled : null,
      ]}
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.7}
      accessibilityRole={
        accessibilityRole ?? (trailing === 'checkbox' ? 'checkbox' : 'button')
      }
      accessibilityState={state}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityValue={value ? { text: value } : undefined}
      testID={testID}
    >
      {leading}
      <View style={styles.rowText}>
        <Text
          style={[styles.rowLabel, { color: destructive ? colors.red : colors.text }]}
          numberOfLines={1}
        >
          {label}
        </Text>
        {sublabel ? (
          <Text style={[styles.rowSub, { color: colors.textMuted }]} numberOfLines={1}>
            {sublabel}
          </Text>
        ) : null}
      </View>
      {value ? (
        <Text style={[styles.value, { color: colors.textMuted }]} numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      {trailing === 'checkbox' ? (
        <View
          style={[
            styles.checkbox,
            { borderColor: selected ? colors.action : colors.border },
            selected ? { backgroundColor: colors.action } : null,
          ]}
        >
          {selected ? <Check size={14} color={colors.actionForeground} /> : null}
        </View>
      ) : trailing === 'check' ? (
        selected ? (
          <Check size={20} color={colors.action} />
        ) : (
          <View style={styles.checkSpacer} />
        )
      ) : trailing === 'chevron' ? (
        <ChevronRight size={18} color={colors.textMuted} />
      ) : null}
    </TouchableOpacity>
  );
}

export function SheetSectionLabel({
  children,
  colors,
}: {
  children: string;
  colors: AppColors;
}) {
  return (
    <Text
      style={[styles.section, { color: colors.textMuted }]}
      accessibilityRole="header"
    >
      {children}
    </Text>
  );
}

export function SheetPrimaryButton({
  label,
  onPress,
  colors,
  accessibilityLabel,
  testID,
}: {
  label: string;
  onPress: () => void;
  colors: AppColors;
  accessibilityLabel?: string;
  testID?: string;
}) {
  return (
    <TouchableOpacity
      style={[styles.primary, { backgroundColor: colors.action }]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      testID={testID}
    >
      <Text style={[styles.primaryText, { color: colors.actionForeground }]}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

/**
 * Scrolling list for a long sheet (e.g. many people). iOS gives the first
 * scroll view in a system sheet automatic content insets, which shifts the
 * rows up under the header and leaves a gap below; turn that off and size the
 * list to its content so a fit-to-content sheet measures correctly.
 */
export function SheetScrollArea({
  maxHeight,
  children,
  testID,
}: {
  maxHeight: number;
  children: React.ReactNode;
  testID?: string;
}) {
  return (
    <ScrollView
      testID={testID}
      style={[styles.scroll, { maxHeight }]}
      contentContainerStyle={optionSheetStyles.body}
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustContentInsets={false}
      automaticallyAdjustsScrollIndicatorInsets={false}
      bounces={false}
      alwaysBounceVertical={false}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

/** Horizontal padding and spacing shared by every option sheet body. */
export const optionSheetStyles = StyleSheet.create({
  body: { paddingHorizontal: 12 },
});

const styles = StyleSheet.create({
  scroll: { flexGrow: 0 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: SHEET_HEADER_SPACING.horizontal,
    paddingTop: SHEET_HEADER_SPACING.top,
    paddingBottom: SHEET_HEADER_SPACING.bottom,
  },
  headerFlush: { paddingHorizontal: 0 },
  headerButton: {
    width: SHEET_HEADER_BUTTON_SIZE,
    height: SHEET_HEADER_BUTTON_SIZE,
    // Minimum touch target, kept explicit so it survives style overrides.
    minWidth: SHEET_HEADER_BUTTON_SIZE,
    minHeight: SHEET_HEADER_BUTTON_SIZE,
    borderRadius: SHEET_HEADER_BUTTON_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerSlot: {
    minWidth: SHEET_HEADER_BUTTON_SIZE,
    minHeight: SHEET_HEADER_BUTTON_SIZE,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  headerText: { flex: 1, minWidth: 0, alignItems: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%' },
  subtitle: { marginTop: 2, textAlign: 'center' },
  icon: { alignItems: 'center', justifyContent: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 12,
    minHeight: 52,
  },
  disabled: { opacity: 0.5 },
  rowText: { flex: 1, minWidth: 0 },
  rowLabel: { fontSize: 16, fontWeight: '600' },
  rowSub: { fontSize: 13, marginTop: 1 },
  value: { fontSize: 14, maxWidth: '45%' },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkSpacer: { width: 20 },
  section: {
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    paddingHorizontal: 8,
    marginTop: 12,
    marginBottom: 4,
  },
  primary: {
    marginTop: 12,
    marginHorizontal: 4,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { fontSize: 16, fontWeight: '700' },
});
