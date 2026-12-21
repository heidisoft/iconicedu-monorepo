import { BadRequestException } from '@nestjs/common';
import {
  canHandleCategory,
  compareQueueRows,
  parseSupportNote,
  parseSupportUpdate,
  supportQueueViewsOf,
  type SupportRequestRow,
} from './support.service';

const row = (over: Partial<SupportRequestRow>): SupportRequestRow => ({
  id: 'r',
  org_id: 'o',
  channel_id: 'c',
  root_message_id: 'm',
  requester_profile_id: 'parent',
  status: 'new',
  category: 'general',
  priority: 'normal',
  assignee_profile_id: null,
  continued_from_request_id: null,
  first_response_at: null,
  last_requester_message_at: null,
  last_staff_message_at: null,
  resolved_at: null,
  created_at: '2026-12-01T00:00:00Z',
  ...over,
});

describe('support queue rules', () => {
  it('lets only those who answer support handle requests, and confidential ones need more', () => {
    expect(canHandleCategory('billing', ['support.answer'])).toBe(true);
    expect(canHandleCategory('billing', ['messages.view'])).toBe(false);
    expect(canHandleCategory('confidential', ['support.answer'])).toBe(false);
    expect(canHandleCategory('confidential', ['support.confidential'])).toBe(false);
    expect(
      canHandleCategory('confidential', ['support.answer', 'support.confidential']),
    ).toBe(true);
  });

  it('puts each request in the views it belongs to', () => {
    expect(supportQueueViewsOf(row({}), 'me')).toEqual(['open', 'unassigned']);
    expect(supportQueueViewsOf(row({ assignee_profile_id: 'me' }), 'me')).toEqual([
      'open',
      'mine',
    ]);
    expect(
      supportQueueViewsOf(row({ assignee_profile_id: 'other', status: 'waiting' }), 'me'),
    ).toEqual(['open', 'waiting']);
    expect(supportQueueViewsOf(row({ status: 'resolved' }), 'me')).toEqual(['resolved']);
    const mine = new Set(['asker']);
    expect(
      supportQueueViewsOf(row({ requester_profile_id: 'asker' }), 'me', mine),
    ).toEqual(['open', 'unassigned', 'families']);
    expect(
      supportQueueViewsOf(
        row({ requester_profile_id: 'asker', status: 'resolved' }),
        'me',
        mine,
      ),
    ).toEqual(['resolved']);
  });

  it('orders by priority, then new before answered, then oldest first', () => {
    const rows = [
      row({ id: 'old-waiting', status: 'waiting', created_at: '2026-11-01T00:00:00Z' }),
      row({ id: 'new', created_at: '2026-12-02T00:00:00Z' }),
      row({ id: 'older-new', created_at: '2026-12-01T00:00:00Z' }),
      row({ id: 'urgent', priority: 'urgent', created_at: '2026-12-05T00:00:00Z' }),
    ];
    expect(rows.sort(compareQueueRows).map((r) => r.id)).toEqual([
      'urgent',
      'older-new',
      'new',
      'old-waiting',
    ]);
    const resolved = [
      row({ id: 'a', status: 'resolved', resolved_at: '2026-12-01T00:00:00Z' }),
      row({ id: 'b', status: 'resolved', resolved_at: '2026-12-03T00:00:00Z' }),
    ];
    expect(resolved.sort(compareQueueRows).map((r) => r.id)).toEqual(['b', 'a']);
  });

  it('accepts only the changes staff may make', () => {
    expect(parseSupportUpdate({ assigneeProfileId: null, priority: 'high' })).toEqual({
      assigneeProfileId: null,
      priority: 'high',
    });
    expect(parseSupportUpdate({ status: 'resolved', category: 'billing' })).toEqual({
      status: 'resolved',
      category: 'billing',
    });
    expect(() => parseSupportUpdate({})).toThrow(BadRequestException);
    expect(() => parseSupportUpdate({ status: 'waiting' })).toThrow(/resolved or opened/);
    expect(() => parseSupportUpdate({ category: 'gossip' })).toThrow(/Unknown category/);
    expect(() => parseSupportUpdate({ priority: 'meh' })).toThrow(/Unknown priority/);
    expect(() => parseSupportUpdate({ assigneeProfileId: '' })).toThrow(/profile id/);
  });

  it('keeps notes to a sensible length', () => {
    expect(parseSupportNote('  Called them  ')).toBe('Called them');
    expect(() => parseSupportNote('   ')).toThrow(BadRequestException);
    expect(() => parseSupportNote('x'.repeat(4001))).toThrow(BadRequestException);
  });
});
