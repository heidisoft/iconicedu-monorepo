import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ThreadVM } from '@iconicedu/shared-types';
import { ThreadIndicator } from './thread-indicator';

function createThread(): ThreadVM {
  return {
    ids: { id: 'thread-1', orgId: 'org-1' },
    parent: { messageId: 'message-1' },
    stats: {
      messageCount: 2,
      lastReplyAt: '2026-01-01T10:00:00.000Z',
    },
    participants: [],
  };
}

describe('ThreadIndicator', () => {
  it('shows NEW indicator when unread replies exist', () => {
    render(<ThreadIndicator thread={createThread()} unreadCount={2} onClick={vi.fn()} />);

    expect(screen.getByText('New')).toBeInTheDocument();
    expect(screen.getAllByText('2').length).toBeGreaterThan(0);
    expect(screen.getByRole('button')).toHaveClass('h-7', 'self-center', 'px-2');
  });

  it('does not show NEW indicator when there are no unread replies', () => {
    render(<ThreadIndicator thread={createThread()} unreadCount={0} onClick={vi.fn()} />);

    expect(screen.queryByText('New')).not.toBeInTheDocument();
  });

  it('shows as active while its thread is open', () => {
    const { rerender } = render(
      <ThreadIndicator thread={createThread()} onClick={vi.fn()} expanded />,
    );
    const pill = screen.getByRole('button', { name: 'Hide 2 replies' });
    expect(pill).toHaveAttribute('aria-expanded', 'true');
    expect(pill).toHaveClass('border-primary', 'bg-primary/10');

    rerender(<ThreadIndicator thread={createThread()} onClick={vi.fn()} />);
    const closed = screen.getByRole('button', { name: 'Show 2 replies' });
    expect(closed).toHaveAttribute('aria-expanded', 'false');
    expect(closed).not.toHaveClass('border-primary');
  });
});
