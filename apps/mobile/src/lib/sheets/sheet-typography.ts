import type { TextStyle } from 'react-native';
import {
  MESSAGE_TITLE_FONT_SIZE,
  MESSAGE_TITLE_FONT_WEIGHT,
} from '@/lib/message-title-typography';

/**
 * Type and spacing for sheet headers, shared by every <NativeSheet> through
 * `SheetHeader`. The title matches the conversation header title so sheets
 * read as part of the same app.
 */
export const SHEET_TITLE_TEXT: TextStyle = {
  fontSize: MESSAGE_TITLE_FONT_SIZE,
  lineHeight: 22,
  fontWeight: MESSAGE_TITLE_FONT_WEIGHT,
};

export const SHEET_SUBTITLE_TEXT: TextStyle = {
  fontSize: 13,
  lineHeight: 18,
};

/** Round header buttons (back / close) and the matching right-hand slot. */
export const SHEET_HEADER_BUTTON_SIZE = 44;

/** The native grabber sits above the header, so the top inset stays small. */
export const SHEET_HEADER_SPACING = { horizontal: 16, top: 8, bottom: 12 } as const;
