import { describe, expect, it } from 'vitest';
import {
  CONVERSATION_PRESETS,
  conversationSettingsProblem,
  conversationTypeOf,
  visibilityForJoinMode,
  type ConversationType,
  defaultMembership,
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
        visibility: 'private',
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

describe('defaultMembership', () => {
  it('keeps the meaning of channels saved before membership', () => {
    expect(defaultMembership('general', 'public')).toEqual({
      joinMode: 'open',
      audienceKinds: null,
    });
    expect(defaultMembership('general', 'private')).toEqual({
      joinMode: 'invite',
      audienceKinds: null,
    });
    expect(defaultMembership('support', 'public')).toEqual({
      joinMode: 'invite',
      audienceKinds: null,
    });
  });
  it('sends announcements to families, tutors and staff', () => {
    expect(defaultMembership('announcement', 'private')).toEqual({
      joinMode: 'automatic',
      audienceKinds: ['guardian', 'educator', 'staff'],
    });
  });
  it('gives settings every type accepts', () => {
    for (const type of ['general', 'announcement', 'support', 'classroom'] as const) {
      const visibility = type === 'support' ? 'public' : 'private';
      expect(
        conversationSettingsProblem({
          type,
          visibility,
          postingPolicy: type === 'announcement' ? 'staff-only' : 'members-only',
          membership: defaultMembership(type, visibility),
        }),
      ).toBeNull();
    }
  });
});

describe('channel membership', () => {
  const general = (
    joinMode: 'invite' | 'open' | 'automatic',
    visibility: 'public' | 'private',
    audienceKinds: ('guardian' | 'staff')[] | null = null,
  ) =>
    conversationSettingsProblem({
      type: 'general',
      visibility,
      postingPolicy: 'members-only',
      membership: { joinMode, audienceKinds },
    });

  it('lists only channels that are open to join', () => {
    expect(general('open', 'public', ['guardian'])).toBeNull();
    expect(general('automatic', 'private', ['staff'])).toBeNull();
    expect(general('open', 'private')).toMatch(/open to join is listed/);
    expect(general('invite', 'public')).toMatch(/open to join is listed/);
    expect(general('invite', 'private', [])).toBe('Choose who the channel is for');
  });

  it('fills announcements automatically and gives classes no audience', () => {
    const announcement = (joinMode: 'invite' | 'automatic') =>
      conversationSettingsProblem({
        type: 'announcement',
        visibility: 'private',
        postingPolicy: 'staff-only',
        membership: { joinMode, audienceKinds: null },
      });
    expect(announcement('automatic')).toBeNull();
    expect(announcement('invite')).toMatch(/can’t be “By invitation”/);
    expect(
      conversationSettingsProblem({
        type: 'classroom',
        visibility: 'private',
        postingPolicy: 'members-only',
        membership: { joinMode: 'invite', audienceKinds: ['staff'] },
      }),
    ).toMatch(/no audience/);
    expect(visibilityForJoinMode('open')).toBe('public');
    expect(visibilityForJoinMode('automatic')).toBe('private');
  });
});
