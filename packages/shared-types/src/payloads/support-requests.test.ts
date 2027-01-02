import { describe, expect, it } from 'vitest';
import {
  SUPPORT_REQUESTER_CATEGORIES,
  SUPPORT_ROUTABLE_CATEGORIES,
  supportTopicsFor,
  isSupportRequestOverdue,
  isSupportQueueView,
  shownSupportQueueViews,
} from './support-requests';

describe('support requests', () => {
  it('lets requesters choose confidential, but not class requests', () => {
    expect(SUPPORT_REQUESTER_CATEGORIES).toContain('confidential');
    expect(SUPPORT_REQUESTER_CATEGORIES).not.toContain('class_request');
  });

  it('routes every category to a team but Confidential, which keeps its own handlers', () => {
    expect(SUPPORT_ROUTABLE_CATEGORIES).not.toContain('confidential');
    expect(SUPPORT_ROUTABLE_CATEGORIES).toContain('tutor_pay');
    expect(SUPPORT_REQUESTER_CATEGORIES).toContain('tutor_pay');
  });

  it('offers Tutor pay to tutors only', () => {
    expect(supportTopicsFor('educator')).toContain('tutor_pay');
    for (const kind of ['guardian', 'child', null]) {
      expect(supportTopicsFor(kind)).not.toContain('tutor_pay');
      expect(supportTopicsFor(kind)).toContain('billing');
    }
  });

  it('marks a request overdue only while nobody has answered past the target', () => {
    const now = new Date('2026-12-20T12:00:00Z');
    const old = {
      status: 'new' as const,
      createdAt: '2026-12-19T10:00:00Z',
      firstResponseAt: null,
    };
    expect(isSupportRequestOverdue(old, now)).toBe(true);
    expect(
      isSupportRequestOverdue({ ...old, firstResponseAt: '2026-12-19T11:00:00Z' }, now),
    ).toBe(false);
    expect(isSupportRequestOverdue({ ...old, status: 'resolved' }, now)).toBe(false);
    expect(
      isSupportRequestOverdue({ ...old, createdAt: '2026-12-20T10:00:00Z' }, now),
    ).toBe(false);
  });

  it('knows the queue views', () => {
    expect(isSupportQueueView('mine')).toBe(true);
    expect(isSupportQueueView('everything')).toBe(false);
    // An older API doesn't say, and nobody without families is offered the view.
    expect(shownSupportQueueViews(null, 'mine')).not.toContain('families');
    expect(shownSupportQueueViews({ hasFamilies: false }, 'mine')).not.toContain(
      'families',
    );
    expect(shownSupportQueueViews({ hasFamilies: true }, 'mine')).toContain('families');
    expect(shownSupportQueueViews({ hasFamilies: false }, 'families')).toContain(
      'families',
    );
  });
});
