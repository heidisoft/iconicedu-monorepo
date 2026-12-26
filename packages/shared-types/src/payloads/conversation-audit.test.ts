import { describe, expect, it } from 'vitest';

import {
  isReviewableConversation,
  REVIEWABLE_CONVERSATION_KINDS,
} from './conversation-audit';

describe('isReviewableConversation', () => {
  it('covers direct and group messages, the kinds the audit API reads', () => {
    expect(REVIEWABLE_CONVERSATION_KINDS).toEqual(['dm', 'group_dm']);
    expect(isReviewableConversation('dm')).toBe(true);
    expect(isReviewableConversation('group_dm')).toBe(true);
  });

  it('leaves out channels and unknown kinds', () => {
    expect(isReviewableConversation('channel')).toBe(false);
    expect(isReviewableConversation('')).toBe(false);
    expect(isReviewableConversation(null)).toBe(false);
    expect(isReviewableConversation(undefined)).toBe(false);
  });
});
