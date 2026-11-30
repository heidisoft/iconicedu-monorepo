import {
  compareConversations,
  matchesConversationSearch,
  filterEligibleDirectMessages,
  filterEngagedConversations,
} from './conversation-order';
import type { ChannelListItem } from '@/lib/api/types';
const channel = (
  id: string,
  changes: Partial<ChannelListItem> = {},
): ChannelListItem => ({
  id,
  org_id: 'org',
  kind: 'dm',
  topic: id,
  description: null,
  updated_at: '2026-11-28',
  unread_count: 0,
  thread_unread_count: 0,
  last_message_at: null,
  last_message_text: null,
  last_message_sender: null,
  ...changes,
});
it('places unread, including threads and manual marks, before newer read conversations', () => {
  const read = channel('read', { last_message_at: '2026-11-28' });
  const thread = channel('thread', {
    thread_unread_count: 1,
    last_message_at: '2026-11-26',
  });
  const manual = channel('manual', {
    is_manually_unread: true,
    last_message_at: '2026-11-27',
  });
  expect([read, thread, manual].sort(compareConversations).map((c) => c.id)).toEqual([
    'manual',
    'thread',
    'read',
  ]);
});
it('keeps conversations ahead of contacts without messages and breaks ties deterministically', () => {
  expect(
    [channel('b'), channel('a'), channel('recent', { last_message_at: '2026-11-27' })]
      .sort(compareConversations)
      .map((c) => c.id),
  ).toEqual(['recent', 'a', 'b']);
});
it('searches names without case or surrounding whitespace sensitivity', () => {
  expect(matchesConversationSearch(channel('Tutor Jane'), '  JANE ')).toBe(true);
  expect(matchesConversationSearch(channel('Tutor Jane'), 'alex')).toBe(false);
});

it('removes former class contacts while retaining eligible and staff conversations', () => {
  const conversations = ['current', 'former', 'staff'].map((id) =>
    channel(id, {
      participants: [
        { id, kind: id === 'staff' ? 'staff' : 'educator' },
      ] as ChannelListItem['participants'],
    }),
  );
  expect(
    filterEligibleDirectMessages(
      conversations,
      [{ id: 'current', name: 'Tutor', kind: 'educator' }],
      'guardian',
      true,
    ).map((c) => c.id),
  ).toEqual(['current', 'staff']);
  expect(filterEligibleDirectMessages(conversations, [], 'staff', true)).toEqual(
    conversations,
  );
  expect(filterEligibleDirectMessages(conversations, [], 'guardian', false)).toEqual(
    conversations,
  );
});
it('removes former parents from the tutor list after the directory refreshes', () => {
  const conversation = channel('parent', {
    participants: [{ id: 'parent', kind: 'guardian' }] as ChannelListItem['participants'],
  });
  expect(filterEligibleDirectMessages([conversation], [], 'educator', true)).toEqual([]);
});

it('searches classroom titles, descriptions, students and participants', () => {
  const classroom = channel('class', {
    kind: 'group',
    topic: 'Mathematics',
    description: 'Year seven algebra',
    student_profiles: [{ name: 'Alex Student' }],
    participant_profiles: [{ name: 'Taylor Tutor', kind: 'educator' }],
  });
  for (const query of ['MATH', 'algebra', 'alex', 'taylor', '  ']) {
    expect(matchesConversationSearch(classroom, query)).toBe(true);
  }
  expect(matchesConversationSearch(classroom, 'history')).toBe(false);
});
it('filters a mixed All list while retaining conversation order', () => {
  const mixed = [
    channel('unread', { topic: 'Alex tutor', unread_count: 1 }),
    channel('class', { topic: 'Alex mathematics', is_learning_space: true }),
    channel('other'),
  ];
  expect(
    mixed
      .filter((item) => matchesConversationSearch(item, 'alex'))
      .map((item) => item.id),
  ).toEqual(['unread', 'class']);
});

describe('filterEngagedConversations', () => {
  const conversations = [
    channel('messaged', { last_message_at: '2026-11-28' }),
    channel('opened-only'),
    channel('joined', { kind: 'channel', is_learning_space: true, viewer_engaged: true }),
    channel('unjoined', {
      kind: 'channel',
      is_learning_space: true,
      viewer_engaged: false,
    }),
    channel('request', { kind: 'channel', purpose: 'class_request' }),
  ];
  it('keeps only the classrooms and people a staff member engaged with', () => {
    expect(
      filterEngagedConversations(conversations, 'staff').map((item) => item.id),
    ).toEqual(['messaged', 'joined', 'request']);
  });
  it.each(['guardian', 'educator', null])('leaves %s lists unchanged', (kind) => {
    expect(filterEngagedConversations(conversations, kind)).toBe(conversations);
  });
});
