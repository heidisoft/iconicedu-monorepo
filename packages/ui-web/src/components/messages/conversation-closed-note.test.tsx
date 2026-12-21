/* @vitest-environment jsdom */
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { COMMUNITY_RULES, type ConversationAccessVM } from '@iconicedu/shared-types';

import { ConversationClosedNote } from './conversation-closed-note';

const access = (extra: Partial<ConversationAccessVM>) =>
  ({ canJoin: true, isMember: false, ...extra }) as ConversationAccessVM;

describe('ConversationClosedNote', () => {
  it('joins an ordinary channel straight away', async () => {
    const onJoin = vi.fn().mockResolvedValue(null);
    render(
      <ConversationClosedNote
        access={access({ reason: 'join_first' })}
        onJoin={onJoin}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Join channel' }));
    expect(onJoin).toHaveBeenCalledWith(undefined);
  });

  it('shows a community’s rules first, and joins only after agreeing', async () => {
    const onJoin = vi.fn().mockResolvedValue(null);
    render(
      <ConversationClosedNote
        access={access({ reason: 'agree_first', needsAgreement: true })}
        onJoin={onJoin}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Join channel' }));
    expect(screen.getByText(COMMUNITY_RULES[0]!)).toBeTruthy();
    expect(onJoin).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'I agree' }));
    expect(onJoin).toHaveBeenCalledWith({ agreedToRules: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('asks a member again after the rules change', () => {
    render(
      <ConversationClosedNote
        access={access({
          canJoin: false,
          isMember: true,
          reason: 'agree_first',
          needsAgreement: true,
        })}
        onJoin={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Read the rules' })).toBeTruthy();
  });

  it('says why joining was refused', async () => {
    const onJoin = vi
      .fn()
      .mockResolvedValue({ reason: 'verify_first', message: 'Confirm your email.' });
    render(<ConversationClosedNote access={access({})} onJoin={onJoin} />);
    await userEvent.click(screen.getByRole('button', { name: 'Join channel' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Confirm your email.');
  });
});
