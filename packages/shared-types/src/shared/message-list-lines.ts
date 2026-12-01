/**
 * The plain-text list convention shared by web and mobile messages: a line is
 * a bullet or numbered list item when it starts with one of the markers people
 * commonly type or paste — no special wire format, the text is stored as typed.
 *
 * Accepted (each followed by at least one space, tab or non-breaking space):
 * - bullets: "-", "*", "•", "◦", "▪", "–" (en dash, from smart punctuation)
 * - numbers: "1." or "1)" with up to three digits (so "2024. Was…" stays text)
 * - up to three spaces of indentation before the marker
 * - Windows line endings ("\r\n")
 *
 * Kept as plain text: "-5 degrees", "*bold*", a marker with nothing after it.
 */

export type MessageListLineKind = 'plain' | 'bullet' | 'numbered';

export type MessageListLineMatch = {
  kind: MessageListLineKind;
  /** The item text without its marker (the whole line for plain lines). */
  content: string;
  /** Characters before `content` on the raw line (indent + marker + spacing). */
  prefixLength: number;
  /** Only for numbered lines — the number as typed. */
  number?: string;
};

const SPACE = '[ \\t\\u00a0]';
const BULLET_LINE = new RegExp(`^(${SPACE}{0,3}[-*•◦▪–]${SPACE}+)(\\S.*?)\\r?$`);
const NUMBERED_LINE = new RegExp(`^(${SPACE}{0,3}(\\d{1,3})[.)]${SPACE}+)(\\S.*?)\\r?$`);

/** Classifies one raw line of message text (split on "\n"). */
export function matchMessageListLine(line: string): MessageListLineMatch {
  const bullet = BULLET_LINE.exec(line);
  if (bullet) {
    return { kind: 'bullet', content: bullet[2] ?? '', prefixLength: bullet[1]!.length };
  }
  const numbered = NUMBERED_LINE.exec(line);
  if (numbered) {
    return {
      kind: 'numbered',
      content: numbered[3] ?? '',
      prefixLength: numbered[1]!.length,
      number: numbered[2],
    };
  }
  return { kind: 'plain', content: line.replace(/\r$/, ''), prefixLength: 0 };
}
