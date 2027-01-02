import { expect, it } from 'vitest';
import { conversationSettingsProblem, conversationTypeOf } from './conversation-access';
import { contentHoldReasons } from './community';
import {
  CUSTOM_ROLE_PERMISSION_KEYS,
  BUILTIN_ROLE_PERMISSIONS,
  STANDARD_ROLE_TEMPLATES,
  normalizeCustomRolePermissions,
} from './org-access';

it.each([
  'Email me: someone@example.com',
  'someone at example dot com',
  'Ring 077 555 0100 9',
  'call +1 (555) 010-0199',
  'Find me on WhatsApp',
])('holds contact details: %s', (text) => {
  expect(contentHoldReasons(text)).toContain('contact_details');
});

it.each(['See https://example.org/x', 'try www.example.test', 'it’s on example.com'])(
  'holds links: %s',
  (text) => expect(contentHoldReasons(text)).toContain('link'),
);

it.each([
  'How do I explain 3/4 + 1/8 to a nine year old?',
  'The exam is on 2026-12-21, and results are on 04/01/2027.',
  'We did 20 minutes at a time. That helped.e.g. mornings',
  'She got 1,250 out of 2,000',
])('lets ordinary posts through: %s', (text) => {
  expect(contentHoldReasons(text)).toEqual([]);
});

it('is its own type, for adults who join', () => {
  expect(conversationTypeOf('channel', 'community')).toBe('community');
  const problem = (
    audienceKinds: Parameters<typeof conversationSettingsProblem>[0]['membership'],
  ) =>
    conversationSettingsProblem({
      type: 'community',
      visibility: 'public',
      postingPolicy: 'members-only',
      membership: audienceKinds,
    });
  expect(problem({ joinMode: 'open', audienceKinds: ['guardian', 'staff'] })).toBeNull();
  for (const kinds of [null, ['guardian', 'child'] as const]) {
    expect(problem({ joinMode: 'open', audienceKinds: kinds && [...kinds] })).toMatch(
      /adults/,
    );
  }
  expect(problem({ joinMode: 'automatic', audienceKinds: ['guardian'] })).toMatch(
    /can’t be/,
  );
});

it('offers a Moderator role that can moderate and nothing else', () => {
  const [moderator] = STANDARD_ROLE_TEMPLATES;
  expect(moderator.name).toBe('Moderator');
  expect(moderator.permissions).toEqual(['messages.moderate', 'community.moderate']);
  // What is saved is exactly what is offered.
  expect(normalizeCustomRolePermissions(moderator.permissions)).toEqual(
    moderator.permissions,
  );
  expect(CUSTOM_ROLE_PERMISSION_KEYS).toContain('community.moderate');
  expect(BUILTIN_ROLE_PERMISSIONS.admin).toContain('community.moderate');
  expect(BUILTIN_ROLE_PERMISSIONS.staff).not.toContain('community.moderate');
});
