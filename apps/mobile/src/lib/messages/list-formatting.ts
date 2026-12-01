/**
 * Reads lists out of message text so sent messages render them nicely
 * (message-item.tsx / feed-message-list.tsx). People type lists however they
 * like; there is no composer toolbar or flag.
 *
 * Lists are plain-text markdown-ish conventions — "- " for a bullet line and
 * "1. " (etc.) for a numbered line — so no new wire format is needed. Reading
 * is shared with web (matchMessageListLine).
 */

import { matchMessageListLine } from '@iconicedu/shared-types';

export type ListLineKind = 'plain' | 'bullet' | 'numbered';

export type ParsedMessageLine = {
  kind: ListLineKind;
  /** The line's text with any list marker stripped. */
  content: string;
  /** Only set for numbered lines — the literal number the author typed. */
  number?: string;
};

/**
 * One entry per "\n"-separated line. Recognises the common ways people type
 * or paste lists ("- ", "* ", "• ", "1. ", "1) ", indented, non-breaking
 * spaces, "\r\n") — see matchMessageListLine in @iconicedu/shared-types,
 * shared with web so both apps read the same text the same way.
 */
export function parseMessageLines(text: string): ParsedMessageLine[] {
  return text.split('\n').map((line) => {
    const match = matchMessageListLine(line);
    if (match.kind === 'numbered') {
      return { kind: 'numbered', content: match.content, number: match.number };
    }
    return { kind: match.kind, content: match.content };
  });
}

/** True when at least one line in the text is a bullet or numbered list line. */
export function messageTextHasListLines(text: string): boolean {
  return parseMessageLines(text).some((line) => line.kind !== 'plain');
}
