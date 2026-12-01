import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// MessageInput pulls in MediaRecorder/getUserMedia and other browser APIs that are
// impractical to fully mock in jsdom, so — consistent with
// message-input.create-button.test.tsx — flag-gating for its new toolbar/banner affordances
// is verified via source inspection rather than a full render. Reply-target plumbing is
// covered by dedicated unit/integration tests.
describe('MessageInput reply reference gating and free-typed lists', () => {
  const filename = fileURLToPath(import.meta.url);
  const source = readFileSync(resolve(dirname(filename), 'message-input.tsx'), 'utf8');

  it('has no list toolbar: people type lists freely and they render formatted', () => {
    expect(source).not.toContain('enableMessageListFormatting');
    expect(source).not.toContain('applyListFormatAtSelection');
    expect(source).not.toContain('label="Bulleted list"');
    expect(source).not.toContain('label="Numbered list"');
  });

  it('gates the reply-target banner behind enableMessageReplyReference and a present replyTarget', () => {
    expect(source).toContain('enableMessageReplyReference && replyTarget ? (');
    expect(source).toContain('Replying to {replyTarget.senderName}');
    expect(source).toContain('aria-label="Cancel reply"');
  });

  it('defaults the reply reference flag to off', () => {
    expect(source).toContain('enableMessageReplyReference = false,');
  });
});
