import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import {
  createFakeSupabase,
  type FakeTables,
} from '@iconicedu/api/modules/org-roles/org-roles.fake-supabase';
import {
  auditText,
  ConversationAuditService,
  parseAuditReason,
} from './conversation-audit.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

const ORG = 'org-1';
const REASON = 'A parent reported this conversation';

function setup(role: string | null, channel: Record<string, unknown> = {}) {
  const row = { org_id: ORG, deleted_at: null };
  const tables: FakeTables = {
    orgs: [{ id: ORG, primary_owner_account_id: 'someone' }],
    accounts: [{ ...row, id: 'acct-1', auth_user_id: 'auth-1', status: 'active' }],
    user_roles: role ? [{ ...row, account_id: 'acct-1', role_key: role }] : [],
    channels: [{ ...row, id: 'dm-1', kind: 'dm', status: 'active', ...channel }],
    org_audit_events: [],
  };
  (createSupabaseServiceClient as jest.Mock).mockReturnValue(createFakeSupabase(tables));
  return tables;
}

describe('ConversationAuditService', () => {
  const service = new ConversationAuditService();
  const read = (reason: string = REASON) =>
    service.read('auth-1', ORG, 'dm-1', { reason });

  it.each([null, 'admin'])('refuses %s, who may not audit', async (role) => {
    const tables = setup(role);
    await expect(read()).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.find('auth-1', ORG, 'Mia')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(tables.org_audit_events).toEqual([]);
  });

  it('refuses suspended staff', async () => {
    const tables = setup('staff');
    tables.accounts![0]!.status = 'suspended';
    await expect(read()).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('needs a reason, and only opens direct and group messages of this organization', async () => {
    let tables = setup('staff');
    await expect(read('because')).rejects.toBeInstanceOf(BadRequestException);
    tables = setup('staff', { kind: 'channel' });
    await expect(read()).rejects.toBeInstanceOf(NotFoundException);
    expect(tables.org_audit_events).toEqual([]);
    setup('staff', { org_id: 'org-2' });
    await expect(read()).rejects.toBeInstanceOf(NotFoundException);
  });
});

it('reads a reason and a message’s words from what was sent', () => {
  expect(parseAuditReason('  Safeguarding \n concern ')).toBe('Safeguarding concern');
  expect(() => parseAuditReason('x'.repeat(501))).toThrow(BadRequestException);
  expect(() => parseAuditReason(null)).toThrow(BadRequestException);
  expect(auditText({ text: '', title: 'Homework 3' })).toBe('Homework 3');
  expect(auditText(null)).toBeNull();
});
