import { describe, expect, it } from 'vitest';
import {
  CONVERSATION_PRESETS,
  conversationSettingsProblem,
  conversationTypeOf,
  type ConversationType,
} from './conversation-access';

const TYPES = Object.keys(CONVERSATION_PRESETS) as ConversationType[];

describe('conversationTypeOf', () => {
  it.each(TYPES)('finds %s again from what its preset stores', (type) => {
    const { kind, purpose } = CONVERSATION_PRESETS[type];
    expect(conversationTypeOf(kind, purpose)).toBe(type);
  });

  it('treats class requests as support, and a direct message as one whatever its purpose', () => {
    expect(conversationTypeOf('channel', 'chass-requests')).toBe('support');
    expect(conversationTypeOf('dm', 'support')).toBe('direct');
  });
});

describe('conversationSettingsProblem', () => {
  it.each(TYPES)('accepts the settings %s starts with', (type) => {
    const { visibility, postingPolicy } = CONVERSATION_PRESETS[type].defaults;
    expect(
      conversationSettingsProblem({
        type,
        visibility,
        postingPolicy: postingPolicy.kind,
      }),
    ).toBeNull();
  });

  it('refuses a public direct message and announcements anyone can post in', () => {
    expect(
      conversationSettingsProblem({
        type: 'direct',
        visibility: 'public',
        postingPolicy: 'members-only',
      }),
    ).toBe('Direct message can’t be public');
    expect(
      conversationSettingsProblem({
        type: 'announcement',
        visibility: 'public',
        postingPolicy: 'everyone',
      }),
    ).toContain('Anyone who can join');
    // A support question is answered in its thread, so threads can't be switched off.
    expect(
      conversationSettingsProblem({
        type: 'support',
        visibility: 'public',
        postingPolicy: 'members-only',
        allowThreads: false,
      }),
    ).toBe('Support always has threads and reactions');
  });
});
