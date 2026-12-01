import React from 'react';
import { render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MessageVM } from '@iconicedu/shared-types';
import { MessageItem } from '@/components/messages/message-item';
import { FeedMessageList } from '@/components/messages/themes/feed-message-list';
import { lightColors } from '@/lib/theme';

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: require('@/lib/theme').lightColors, isDark: false }),
}));
jest.mock('@/hooks/use-online-profile-ids', () => ({
  useOnlineProfileIds: () => new Map(),
}));

// Real messages as stored (names illustrative): a list after a blank line, and a
// list straight after a sentence followed by more paragraphs.
const SCHEDULE_PROPOSAL =
  'Ok, how’s this:\n\n- No classes today (if you want to squeeze one in last minute, I’m free)\n- Wednesday: Nailah 3:30-4:30\n- Thursday: Elias and Zayne 3:30-5:30\n- Friday: Nailah 3:30-4:30\n- Next Monday: Elias and Zayne 3:30-5:30';
const SCHEDULE_QUESTION =
  'Hi, I teach a new student from 5-6 tomorrow. Would you like to do (for example):\n- no classes today\n- Elias and Nailah Wednesday from 3-5\n- Zayne and Nailah Thursday 3:30-5:30\n- Elias and Zayne Friday 3:30-5:30\n\nIt doesn’t have to be those specific children, I was just using names as an example to show how each kid will still have two lessons total this school week- but the organization of who goes when is up to you. \n\nWould this schedule work? Let me know!';

function textMessage(id: string, text: string, createdAt = '2026-01-01T10:00:00Z') {
  return {
    ids: { id, orgId: 'org-1' },
    core: {
      type: 'text',
      sender: {
        ids: { id: 'tutor-1', orgId: 'org-1' },
        kind: 'educator',
        profile: { displayName: 'Tutor' },
      },
      createdAt,
      visibility: { type: 'all' },
    },
    social: { reactions: [] },
    content: { text },
  } as unknown as MessageVM;
}

function linkPreviewMessage(id: string, url: string): MessageVM {
  return {
    ...textMessage(id, url),
    core: { ...textMessage(id, url).core, type: 'link-preview' },
    link: {
      url,
      title: 'December class credits',
      siteName: 'Stripe',
    },
  } as unknown as MessageVM;
}

/** All rendered strings, in order. */
function renderedText(tree: unknown): string[] {
  const out: string[] = [];
  const walk = (node: unknown) => {
    if (node == null) return;
    if (typeof node === 'string') return void out.push(node);
    if (Array.isArray(node)) return node.forEach(walk);
    walk((node as { children?: unknown }).children);
  };
  walk(tree);
  return out;
}

function renderClassic(text: string) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MessageItem
        message={textMessage('m1', text)}
        channelId="channel-1"
        isOwn={false}
        colors={lightColors}
        currentProfileId="parent-1"
      />
    </QueryClientProvider>,
  );
}

function renderFeed(messages: MessageVM[]) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <FeedMessageList
        messages={messages}
        channelId="channel-1"
        currentProfileId="parent-1"
        currentAccountId="account-1"
        orgId="org-1"
      />
    </QueryClientProvider>,
  );
}

const PROPOSAL_ITEMS = [
  'No classes today (if you want to squeeze one in last minute, I’m free)',
  'Wednesday: Nailah 3:30-4:30',
  'Thursday: Elias and Zayne 3:30-5:30',
  'Friday: Nailah 3:30-4:30',
  'Next Monday: Elias and Zayne 3:30-5:30',
];

describe.each([
  ['classic (DMs)', (text: string) => renderClassic(text)],
  ['feed (classrooms)', (text: string) => renderFeed([textMessage('m1', text)])],
])('typed lists in the %s layout', (_layout, renderText) => {
  it('renders the schedule proposal as an intro and bulleted items, no raw dashes', () => {
    const view = renderText(SCHEDULE_PROPOSAL);
    const text = renderedText(view.toJSON());
    expect(text).toContain('Ok, how’s this:');
    for (const item of PROPOSAL_ITEMS) expect(text).toContain(item);
    expect(text.filter((t) => t === '•')).toHaveLength(5);
    expect(text.some((t) => t.startsWith('- '))).toBe(false);
  });

  it('keeps the sentence before and the paragraphs after a list', () => {
    const view = renderText(SCHEDULE_QUESTION);
    const text = renderedText(view.toJSON());
    expect(text).toContain(
      'Hi, I teach a new student from 5-6 tomorrow. Would you like to do (for example):',
    );
    expect(text.filter((t) => t === '•')).toHaveLength(4);
    expect(text).toContain('Would this schedule work? Let me know!');
    expect(text.join('')).toContain(
      'but the organization of who goes when is up to you.',
    );
  });

  it('renders pasted bullets and "1)" numbering with Windows line endings', () => {
    const view = renderText('Plan:\r\n• one\r\n• two\r\n1) first\r\n2) second');
    const text = renderedText(view.toJSON());
    expect(text).toEqual(
      expect.arrayContaining(['Plan:', '•', 'one', 'two', '1.', 'first', '2.', 'second']),
    );
    expect(text.some((t) => t.includes('\r'))).toBe(false);
  });

  // Jest can't measure layout, so pin the layout contract that broke on device:
  // the marker inherited the message text's `width: '100%'`, took the whole row,
  // and every item rendered as a bare "•" with zero-width text beside it.
  it('sizes the marker to itself and gives the item text the rest of the row', () => {
    const view = renderText('This is an\n- this\n- and this');
    const rows = view.getAllByTestId('message-list-row');
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      const marker = StyleSheet.flatten(
        within(row).getByTestId('message-list-marker').props.style,
      );
      expect(String(marker.width ?? 'auto')).not.toMatch(/%$/);
      expect(marker.maxWidth).toBeUndefined();
      expect(marker.flexGrow ?? 0).toBe(0);
      expect(marker.flexShrink).toBe(0);

      const body = within(row).getByTestId('message-list-row-body');
      expect(StyleSheet.flatten(body.props.style)).toMatchObject({
        flex: 1,
        minWidth: 0,
      });
    }
    expect(within(rows[0]!).getByText('this')).toBeTruthy();
    expect(within(rows[1]!).getByText('and this')).toBeTruthy();
  });

  it('keeps hostile text inert: no HTML, no non-http links', () => {
    const hostile =
      'Hi <b>there</b>\n- <script>alert(1)</script>\n- javascript:alert(1)\n- [x](javascript:alert(1))\n- https://example.com/ok';
    const view = renderText(hostile);
    const text = renderedText(view.toJSON());
    expect(text).toContain('<script>alert(1)</script>');
    expect(text).toContain('javascript:alert(1)');
    expect(text.join('')).toContain('Hi <b>there</b>');
    const links = view.UNSAFE_root.findAll(
      (node) => node.props?.accessibilityRole === 'link' && typeof node.type === 'string',
    );
    const linkTexts = links.map((link) => renderedText(link.props.children).join(''));
    expect(linkTexts).toEqual(['https://example.com/ok']);
  });

  it('leaves everyday text that only looks list-like alone', () => {
    const view = renderText('It was -5 today\n*so* cold');
    expect(renderedText(view.toJSON())).not.toContain('•');
  });

  it('shows one visible URL for a pasted Markdown payment link', () => {
    const url = 'https://buy.stripe.com/6oU7sLbcMfr46meffk8AE0l';
    const view = renderText(
      `Here’s the payment link for December’s class credits:\\\n&#x20;[${url}](${url})`,
    );
    const links = view.UNSAFE_root.findAll(
      (node) => node.props?.accessibilityRole === 'link' && typeof node.type === 'string',
    );

    expect(links).toHaveLength(1);
    expect(renderedText(links[0]!.props.children).join('')).toBe(url);
    expect(renderedText(view.toJSON()).join('')).not.toContain('&#x20;');
  });
});

it('renders both schedule messages together in one classroom feed post', () => {
  renderFeed([
    textMessage('m1', SCHEDULE_PROPOSAL, '2026-01-01T10:00:00Z'),
    textMessage('m2', SCHEDULE_QUESTION, '2026-01-01T10:01:00Z'),
  ]);
  expect(screen.getByText('Ok, how’s this:')).toBeTruthy();
  expect(screen.getByText('Would this schedule work? Let me know!')).toBeTruthy();
  expect(screen.getAllByText('•')).toHaveLength(9);
});

describe.each([
  [
    'classic (DMs)',
    (message: MessageVM) =>
      render(
        <QueryClientProvider client={new QueryClient()}>
          <MessageItem
            message={message}
            channelId="channel-1"
            isOwn={false}
            colors={lightColors}
            currentProfileId="parent-1"
          />
        </QueryClientProvider>,
      ),
  ],
  ['feed (classrooms)', (message: MessageVM) => renderFeed([message])],
])('link previews in the %s layout', (_layout, renderMessage) => {
  it('keeps the destination URL visible inline above the preview card', () => {
    const url = 'https://buy.stripe.com/6oU7sLbcMfr46meffk8AE0l';
    const view = renderMessage(linkPreviewMessage('link-1', url));
    const visibleLinks = view.UNSAFE_root.findAll(
      (node) =>
        node.props?.accessibilityRole === 'link' &&
        renderedText(node.props.children).join('') === url,
    );

    // React Native exposes both nested Text test instances; at least one must
    // carry the visible, tappable destination above the preview card.
    expect(visibleLinks.length).toBeGreaterThan(0);
  });
});
