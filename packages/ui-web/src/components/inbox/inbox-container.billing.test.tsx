/* @vitest-environment jsdom */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { ActivityFeedItemVM } from '@iconicedu/shared-types';
import { InboxContainer } from './inbox-container';

const item = (id: string, verb: string, label: string, href: string) =>
  ({
    kind: 'leaf',
    ids: { id, orgId: 'org-1' },
    timestamps: {
      occurredAt: '2026-12-13T12:00:00.000Z',
      createdAt: '2026-12-13T12:00:00.000Z',
    },
    tabKey: 'payment',
    audience: { scope: { kind: 'global' }, visibility: 'public' },
    verb,
    refs: { actor: null },
    content: {
      headline: { primary: `Notice ${id}` },
      summary: 'What happened',
      actionButton: { label, variant: 'default', href },
    },
    state: { isRead: true },
  }) as unknown as ActivityFeedItemVM;

describe('InboxContainer billing notices', () => {
  it('links a billing notice to its screen, and leaves other notices as they were', () => {
    render(
      <InboxContainer
        feed={{
          activeTab: 'all',
          tabs: [{ key: 'all', label: 'All' }],
          sections: [
            {
              label: 'Today',
              items: [
                item(
                  '1',
                  'billing.cancellation_terms.submitted',
                  'Review terms',
                  '/i/admin/billing/tutor-rates',
                ),
                item('2', 'message.posted', 'Open message', '/i/messages'),
              ],
            },
          ],
          unreadCount: 0,
          nextCursor: null,
        }}
      />,
    );
    expect(screen.getByRole('link', { name: 'Review terms' })).toHaveAttribute(
      'href',
      '/i/admin/billing/tutor-rates',
    );
    expect(screen.queryByRole('link', { name: 'Open message' })).toBeNull();
  });
});
