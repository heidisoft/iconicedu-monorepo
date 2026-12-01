import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { MessageTextContent } from './message-text-content';

describe('MessageTextContent', () => {
  it('uses mobile-sized readable text and wraps long unbroken content', () => {
    const text = 'A'.repeat(200);
    const { container } = render(<MessageTextContent text={text} />);

    expect(container.querySelector('p')).toHaveClass(
      'text-[15px]',
      'leading-5',
      'whitespace-pre-wrap',
      '[overflow-wrap:anywhere]',
    );
    expect(container.textContent).toBe(text);
  });

  it('keeps emoji-only messages large', () => {
    const { container } = render(<MessageTextContent text="😀" />);

    expect(container.querySelector('p')).toHaveClass('text-4xl', 'leading-tight');
    expect(container.querySelector('p')).not.toHaveClass('text-[15px]', 'leading-5');
  });

  it('renders mentions as a single styled token', async () => {
    const { container } = render(
      <MessageTextContent
        text="Hello @Taylor Reed there"
        mentions={[
          { profileId: 'profile-1', displayName: 'Taylor Reed', start: 6, end: 18 },
        ]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('@Taylor Reed')).toBeInTheDocument();
    });

    const mention = screen.getByText('@Taylor Reed');
    expect(mention.tagName).toBe('SPAN');
    expect(mention.className).toContain('bg-action-subtle');
    expect(mention.className).toContain('text-action');
    expect(mention.className).toContain('ring-action/25');
    expect(container.textContent).toBe('Hello @Taylor Reed there');
  });

  it('renders bold and italic text markers as formatted content', async () => {
    render(<MessageTextContent text="This is **bold** and *italic* text" />);

    await waitFor(() => {
      expect(screen.getByText('bold').closest('strong')).toBeInTheDocument();
      expect(screen.getByText('italic').closest('em')).toBeInTheDocument();
    });
  });

  it('renders URLs as clickable links', async () => {
    render(<MessageTextContent text="Open https://example.com/docs." />);

    const link = await screen.findByRole('link', {
      name: 'https://example.com/docs',
    });
    expect(link).toHaveAttribute('href', 'https://example.com/docs');
    expect(link).toHaveAttribute('target', '_blank');
    expect(screen.getByText('.')).toBeInTheDocument();
  });

  describe('list formatting (enableMessageListFormatting)', () => {
    const listText = 'Shopping list:\n- milk\n- eggs\n- bread';

    it('renders bullet-prefixed lines as a plain paragraph when the flag is off', () => {
      const { container } = render(
        <MessageTextContent text={listText} enableListFormatting={false} />,
      );

      expect(container.querySelector('ul')).not.toBeInTheDocument();
      expect(container.querySelector('p')).toBeInTheDocument();
      expect(container.textContent).toBe(listText);
    });

    it('renders consecutive bullet lines as a <ul> when the flag is on', () => {
      const { container } = render(
        <MessageTextContent text={listText} enableListFormatting />,
      );

      const list = container.querySelector('ul');
      expect(list).toBeInTheDocument();
      expect(list).toHaveClass('list-disc');
      const items = container.querySelectorAll('li');
      expect(items).toHaveLength(3);
      expect(items[0]).toHaveTextContent('milk');
      expect(items[1]).toHaveTextContent('eggs');
      expect(items[2]).toHaveTextContent('bread');
      expect(container.textContent).toContain('Shopping list:');
    });

    it('renders consecutive numbered lines as an <ol> when the flag is on', () => {
      const { container } = render(
        <MessageTextContent
          text={'1. First\n2. Second\n3. Third'}
          enableListFormatting
        />,
      );

      const list = container.querySelector('ol');
      expect(list).toBeInTheDocument();
      expect(list).toHaveClass('list-decimal');
      expect(container.querySelectorAll('li')).toHaveLength(3);
    });

    it('still renders plain paragraphs when the flag is on but there are no list markers', () => {
      const { container } = render(
        <MessageTextContent text="Just a normal message" enableListFormatting />,
      );

      expect(container.querySelector('ul')).not.toBeInTheDocument();
      expect(container.querySelector('ol')).not.toBeInTheDocument();
      expect(container.querySelector('p')).toBeInTheDocument();
    });

    it('formats mentions inside list items using offsets relative to the item', async () => {
      const text = '- @Taylor Reed please review\n- ok';
      const { container } = render(
        <MessageTextContent
          text={text}
          enableListFormatting
          mentions={[
            { profileId: 'profile-1', displayName: 'Taylor Reed', start: 2, end: 14 },
          ]}
        />,
      );

      await waitFor(() => {
        expect(screen.getByText('@Taylor Reed')).toBeInTheDocument();
      });
      expect(container.querySelectorAll('li')).toHaveLength(2);
    });
  });
});

// Real messages as stored (names illustrative): a list after a blank line, and a
// list straight after a sentence followed by more paragraphs.
const SCHEDULE_PROPOSAL =
  'Ok, how’s this:\n\n- No classes today (if you want to squeeze one in last minute, I’m free)\n- Wednesday: Nailah 3:30-4:30\n- Thursday: Elias and Zayne 3:30-5:30\n- Friday: Nailah 3:30-4:30\n- Next Monday: Elias and Zayne 3:30-5:30';
const SCHEDULE_QUESTION =
  'Hi, I teach a new student from 5-6 tomorrow. Would you like to do (for example):\n- no classes today\n- Elias and Nailah Wednesday from 3-5\n- Zayne and Nailah Thursday 3:30-5:30\n- Elias and Zayne Friday 3:30-5:30\n\nIt doesn’t have to be those specific children, I was just using names as an example to show how each kid will still have two lessons total this school week- but the organization of who goes when is up to you. \n\nWould this schedule work? Let me know!';

describe('MessageTextContent with typed lists', () => {
  it('renders the schedule proposal as an intro and a five-item list', () => {
    const { container } = render(
      <MessageTextContent text={SCHEDULE_PROPOSAL} enableListFormatting />,
    );
    const items = Array.from(container.querySelectorAll('ul > li')).map((li) =>
      li.textContent?.trim(),
    );
    expect(items).toEqual([
      'No classes today (if you want to squeeze one in last minute, I’m free)',
      'Wednesday: Nailah 3:30-4:30',
      'Thursday: Elias and Zayne 3:30-5:30',
      'Friday: Nailah 3:30-4:30',
      'Next Monday: Elias and Zayne 3:30-5:30',
    ]);
    expect(container.textContent).toContain('Ok, how’s this:');
  });

  it('keeps the paragraphs around a list that follows a sentence directly', () => {
    const { container } = render(
      <MessageTextContent text={SCHEDULE_QUESTION} enableListFormatting />,
    );
    expect(container.querySelectorAll('ul > li')).toHaveLength(4);
    expect(container.textContent).toContain('Would you like to do (for example):');
    expect(container.textContent).toContain('Would this schedule work? Let me know!');
    expect(container.textContent).not.toContain('- no classes today');
  });

  it('shows the text as typed, line breaks intact, while list formatting is off', () => {
    const { container } = render(
      <MessageTextContent text={SCHEDULE_QUESTION} enableListFormatting={false} />,
    );
    expect(container.querySelector('ul')).toBeNull();
    expect(container.querySelector('p')).toHaveClass('whitespace-pre-wrap');
    expect(container.textContent).toBe(SCHEDULE_QUESTION);
  });

  it.each([
    ['• ', 'bullet'],
    ['* ', 'bullet'],
    ['  - ', 'bullet'],
    ['- ', 'bullet'],
    ['1) ', 'numbered'],
  ])('reads lines typed as %j as a list', (marker, kind) => {
    const text = `Plan:\r\n${marker}one\r\n${marker}two`;
    const { container } = render(<MessageTextContent text={text} enableListFormatting />);
    const selector = kind === 'bullet' ? 'ul > li' : 'ol > li';
    expect(
      Array.from(container.querySelectorAll(selector)).map((li) =>
        li.textContent?.trim(),
      ),
    ).toEqual(['one', 'two']);
  });

  it('does not mistake everyday text for a list', () => {
    const text = 'It was -5 today\n*so* cold\n2024. What a year';
    const { container } = render(<MessageTextContent text={text} enableListFormatting />);
    expect(container.querySelector('ul, ol')).toBeNull();
  });
});
