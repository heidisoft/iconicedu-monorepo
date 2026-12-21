import {
  parseDecision,
  parsePublication,
  slugFor,
  withFirstNames,
} from './community.service';
import { waitWords } from '@iconicedu/api/lib/community/community-posts';
import {
  communityNoticeCopy,
  communityNoticePath,
} from '@iconicedu/api/lib/community/community-notices';

const person = (display_name: string, first_name: string | null = null) => ({
  display_name,
  first_name,
  last_name: null,
});

it('shortens full names to first names, the longest first', () => {
  const people = [person('Ann Lee'), person('Ann Lee-Roy', 'Annie'), person('Bo')];
  expect(withFirstNames('Ask @Ann Lee-Roy or Ann Lee, not Bo', people)).toBe(
    'Ask Annie or Ann, not Bo',
  );
});

it('makes a readable, unguessable address', () => {
  expect(slugFor('  How do I explain ½ to José?? ')).toMatch(
    /^how-do-i-explain-1-2-to-jose-[0-9a-f]{8}$/,
  );
  expect(slugFor('分数')).toMatch(/^answer-[0-9a-f]{8}$/);
  expect(slugFor('a '.repeat(150))).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
});

it('needs a word to the author when a post is sent back', () => {
  expect(parseDecision({ decision: 'approve' })).toEqual({ decision: 'approve' });
  expect(() => parseDecision({ decision: 'return', response: '  ' })).toThrow(
    /Tell the author/,
  );
  expect(() => parseDecision({ decision: 'delete' })).toThrow();
});

it('refuses to publish links, contact details or a question alone', () => {
  const items = (body: string) => [
    { messageId: 'q', body: 'How?' },
    { messageId: 'a', body },
  ];
  const parse = (body: string, title = 'How it works') =>
    parsePublication({ rootMessageId: 'q', title, items: items(body) });
  expect(parse(' Like this ').items[1]).toEqual({ messageId: 'a', body: 'Like this' });
  expect(() => parse('mail me@example.com')).toThrow(/contact details/);
  expect(() => parse('ok', 'www.example.test')).toThrow(/contact details/);
  expect(() =>
    parsePublication({
      rootMessageId: 'q',
      title: 'How it works',
      items: items('x').slice(1),
    }),
  ).toThrow(/Choose the question/);
});

it('words waits and notices for people', () => {
  expect([1, 45, 61, 600].map(waitWords)).toEqual([
    '1 second',
    '45 seconds',
    '2 minutes',
    '10 minutes',
  ]);
  const returned = {
    kind: 'returned',
    channelTopic: 'Maths',
    response: 'No links, please.',
  };
  expect(communityNoticeCopy(returned).summary).toBe('No links, please.');
  expect(communityNoticePath(returned)).toBe('/community');
  expect(communityNoticePath({ kind: 'approved', channelId: 'c1' })).toBe('/c/c1');
  expect(communityNoticePath({ kind: 'held' })).toBe('/admin/community');
});
