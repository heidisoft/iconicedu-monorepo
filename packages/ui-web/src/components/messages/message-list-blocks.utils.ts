import { matchMessageListLine, type MessageMentionVM } from '@iconicedu/shared-types';

export type MessageListBlockItem = { text: string; start: number; end: number };

export type MessageContentBlock =
  | { kind: 'text'; text: string; start: number; end: number }
  | { kind: 'bullet-list' | 'numbered-list'; items: MessageListBlockItem[] };

function getLineOffsets(text: string): Array<{ text: string; start: number }> {
  const result: Array<{ text: string; start: number }> = [];
  let start = 0;
  for (const line of text.split('\n')) {
    result.push({ text: line, start });
    start += line.length + 1;
  }
  return result;
}

/**
 * Splits message text into a sequence of blocks: runs of consecutive bullet or numbered
 * lines become list blocks; everything else is grouped into text blocks that pass through
 * unchanged. A list line is any of the common typed/pasted forms ("- ", "* ", "• ", "1. ",
 * "1) ", indented, non-breaking spaces, "\r\n") — see `matchMessageListLine`, shared with
 * mobile. Each block/item keeps its absolute character offset range within the original
 * text, so mentions (which carry absolute offsets) can be sliced and remapped per block via
 * `sliceMentionsForRange`.
 *
 * When no list lines are present, this returns a single text block spanning the whole
 * input — equivalent to not splitting at all.
 */
export function splitTextIntoListBlocks(text: string): MessageContentBlock[] {
  const lines = getLineOffsets(text).map((line) => ({
    ...line,
    match: matchMessageListLine(line.text),
  }));
  const blocks: MessageContentBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const first = lines[i];
    if (first.match.kind !== 'plain') {
      const lineKind = first.match.kind;
      const items: MessageListBlockItem[] = [];
      while (i < lines.length && lines[i].match.kind === lineKind) {
        const { start, match } = lines[i];
        const itemStart = start + match.prefixLength;
        items.push({
          text: match.content,
          start: itemStart,
          end: itemStart + match.content.length,
        });
        i += 1;
      }
      blocks.push({
        kind: lineKind === 'bullet' ? 'bullet-list' : 'numbered-list',
        items,
      });
      continue;
    }

    const startLineIndex = i;
    while (i < lines.length && lines[i].match.kind === 'plain') {
      i += 1;
    }
    const textLines = lines.slice(startLineIndex, i);
    const start = textLines[0]?.start ?? 0;
    const lastLine = textLines[textLines.length - 1];
    const end = lastLine ? lastLine.start + lastLine.text.length : start;
    blocks.push({
      kind: 'text',
      text: textLines.map((line) => line.text).join('\n'),
      start,
      end,
    });
  }

  return blocks;
}

export function hasListBlocks(blocks: MessageContentBlock[]): boolean {
  return blocks.some((block) => block.kind !== 'text');
}

/** Filters mentions to those fully contained in [rangeStart, rangeEnd) and remaps their offsets to be relative to that range. */
export function sliceMentionsForRange(
  mentions: MessageMentionVM[] | undefined,
  rangeStart: number,
  rangeEnd: number,
): MessageMentionVM[] {
  if (!mentions?.length) return [];
  return mentions
    .filter((mention) => mention.start >= rangeStart && mention.end <= rangeEnd)
    .map((mention) => ({
      ...mention,
      start: mention.start - rangeStart,
      end: mention.end - rangeStart,
    }));
}
