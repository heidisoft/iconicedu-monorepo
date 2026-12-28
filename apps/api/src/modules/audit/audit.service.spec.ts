import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { OrgPermissionKey } from '@iconicedu/shared-types';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { runWithRequestContext } from '@iconicedu/api/observability/request-context';
import {
  AUDIT_PAGE_SIZE,
  AuditService,
  historyCategories,
  orgLogCategories,
  parseAuditCursor,
  scrubAuditValues,
  toSignInActivity,
} from './audit.service';

const mockLoadAccess = jest.fn();
jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  loadOrgAccess: (...args: unknown[]) => mockLoadAccess(...args),
}));

const ID_A = '00000000-0000-4000-8000-00000000000a';
const ID_B = '00000000-0000-4000-8000-00000000000b';
const ORG = '00000000-0000-4000-8000-0000000000aa';

function grant(...permissions: OrgPermissionKey[]) {
  mockLoadAccess.mockResolvedValue({ accountId: ID_A, permissions });
}

/** Each raw query answers with the next queued result. */
function fakePrisma(results: unknown[][] = []) {
  const queryRaw = jest.fn(() => Promise.resolve(results.shift() ?? []));
  const create = jest.fn((args: { data: Record<string, unknown> }) =>
    Promise.resolve({ id: 'evt', ...args.data }),
  );
  return {
    prisma: { $queryRaw: queryRaw, auditEvent: { create } } as unknown as PrismaService,
    queryRaw,
    create,
  };
}

function eventRow(id: string, occurredAt: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    occurred_at: new Date(occurredAt),
    actor_kind: 'account',
    actor_account_id: ID_A,
    actor_label: 'Ada Admin',
    action: 'role.assigned',
    category: 'access',
    target_type: 'account',
    target_id: ID_B,
    reason: null,
    before_values: null,
    after_values: null,
    details: { roleKey: 'staff' },
    ...extra,
  };
}

/** The SQL text of a Prisma tagged-template call, joined. */
function sqlOf(call: unknown[]): string {
  const [strings, ...values] = call as [TemplateStringsArray, ...unknown[]];
  return [...strings, ...values.map((value) => JSON.stringify(value))].join(' ');
}

beforeEach(() => jest.clearAllMocks());

describe('scrubAuditValues', () => {
  it('drops secret-looking keys at any depth', () => {
    expect(
      scrubAuditValues({
        label: 'Gold',
        apiKey: 'sk_test_x',
        nested: { Password: 'x', keep: 1, list: [{ token: 't', ok: true }] },
      }),
    ).toEqual({ label: 'Gold', nested: { keep: 1, list: [{ ok: true }] } });
  });
});

describe('who sees which categories', () => {
  it('shows billing in the organization log only with billing.view', () => {
    expect(orgLogCategories(['audit.view'])).not.toContain('billing');
    expect(orgLogCategories(['audit.view', 'billing.view'])).toContain('billing');
  });

  it('keeps safeguarding in the organization log for audit.view', () => {
    expect(orgLogCategories(['audit.view'])).toContain('safeguarding');
  });

  it('never shows safeguarding in a record history', () => {
    expect(historyCategories(['audit.view', 'messages.audit'])).not.toContain(
      'safeguarding',
    );
  });

  it('shows role changes in a history only to those who manage roles or read the log', () => {
    expect(historyCategories(['users.view'])).not.toContain('access');
    expect(historyCategories(['users.view', 'roles.manage'])).toContain('access');
  });
});

describe('AuditService.record', () => {
  it('fills in the request id, the actor kind and scrubs the values', async () => {
    const { prisma, create } = fakePrisma();
    const service = new AuditService(prisma);
    await runWithRequestContext({ requestId: 'req-1' }, () =>
      service.record({
        orgId: ORG,
        action: 'role.assigned',
        actorAccountId: ID_A,
        targetType: 'account',
        targetId: ID_B,
        reason: '  promoted  ',
        details: { roleKey: 'staff', secret: 'nope' },
      }),
    );
    expect(create.mock.calls[0][0].data).toMatchObject({
      orgId: ORG,
      actorKind: 'account',
      action: 'role.assigned',
      reason: 'promoted',
      details: { roleKey: 'staff' },
      source: 'api',
      requestId: 'req-1',
    });
  });

  it('writes inside the transaction it is given', async () => {
    const { prisma, create } = fakePrisma();
    const tx = {
      auditEvent: { create: jest.fn(() => Promise.resolve({ id: 'tx-evt' })) },
    };
    const id = await new AuditService(prisma).record(
      { orgId: ORG, action: 'member_policies.updated', actorAccountId: null },
      tx as never,
    );
    expect(id).toBe('tx-evt');
    expect(create).not.toHaveBeenCalled();
    expect(tx.auditEvent.create.mock.calls[0]).toMatchObject([
      { data: { actorKind: 'system', source: 'job' } },
    ]);
  });
});

describe('AuditService.listOrg', () => {
  it('needs audit.view', async () => {
    grant('roles.manage');
    const { prisma } = fakePrisma();
    await expect(
      new AuditService(prisma).listOrg('auth', ORG, {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a category the reader may not see', async () => {
    grant('audit.view');
    const { prisma } = fakePrisma();
    await expect(
      new AuditService(prisma).listOrg('auth', ORG, { category: 'billing' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('names the people involved and pages by time and id', async () => {
    grant('audit.view');
    const rows = Array.from({ length: AUDIT_PAGE_SIZE + 1 }, (_, i) =>
      eventRow(
        i === AUDIT_PAGE_SIZE - 1
          ? ID_B
          : `${ID_A.slice(0, -2)}${String(i).padStart(2, '0')}`,
        `2026-12-12T10:00:${String(59 - i).padStart(2, '0')}.000Z`,
      ),
    );
    const { prisma, queryRaw } = fakePrisma([
      rows,
      [{ account_id: ID_B, display_name: 'Tom Tutor' }],
    ]);
    const page = await new AuditService(prisma).listOrg('auth', ORG, {
      before: `2026-12-12T11:00:00Z|${ID_A}`,
    });
    expect(sqlOf(queryRaw.mock.calls[0])).toContain('(e.occurred_at, e.id) <');
    expect(page.events).toHaveLength(AUDIT_PAGE_SIZE);
    expect(page.events[0]).toMatchObject({
      summary: 'Made Tom Tutor Staff',
      actorName: 'Ada Admin',
      category: 'access',
    });
    expect(page.nextCursor).toBe(`2026-12-12T10:00:10.000Z|${ID_B}`);
    expect(page.categories).not.toContain('billing');
  });

  it('has no next page when the last one is short', async () => {
    grant('audit.view');
    const { prisma } = fakePrisma([[]]);
    await expect(
      new AuditService(prisma).listOrg('auth', ORG, {}),
    ).resolves.toMatchObject({
      events: [],
      nextCursor: null,
    });
  });
});

describe('AuditService.listMine', () => {
  it('calls the reader You and shows what was done to them', async () => {
    grant();
    const { prisma, queryRaw } = fakePrisma([
      [
        eventRow(ID_A, '2026-12-12T10:00:00.000Z', {
          action: 'billing.payment_method_removed',
          category: 'billing',
          actor_account_id: ID_B,
          actor_label: 'Sid Staff',
          target_type: 'billing_record',
          before_values: { brand: 'visa' },
          after_values: {},
          reason: 'Card expired',
        }),
        eventRow(ID_B, '2026-12-11T10:00:00.000Z'),
      ],
      [{ account_id: ID_B, display_name: 'Tom' }],
    ]);
    const page = await new AuditService(prisma).listMine('auth', ORG, {});
    expect(sqlOf(queryRaw.mock.calls[0])).toContain('visible_to_subjects');
    expect(page.events[0]).toMatchObject({
      summary: 'Payment method removed',
      actorName: 'Sid Staff',
      reason: 'Card expired',
      changes: [{ field: 'brand', before: 'visa', after: null }],
    });
    expect(page.events[1].actorName).toBe('You');
    expect(page.categories).not.toContain('safeguarding');
  });
});

describe('AuditService.listHistory', () => {
  it('needs the permission that opens the record', async () => {
    grant('classrooms.view');
    const { prisma } = fakePrisma();
    await expect(
      new AuditService(prisma).listHistory('auth', ORG, 'account', ID_B, {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a record from another organization', async () => {
    grant('users.view');
    const { prisma } = fakePrisma([[]]);
    await expect(
      new AuditService(prisma).listHistory('auth', ORG, 'account', ID_B, {}),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lists events about the record that keep a history', async () => {
    grant('classrooms.view');
    const { prisma, queryRaw } = fakePrisma([[{ '?column?': 1 }], []]);
    await new AuditService(prisma).listHistory('auth', ORG, 'classroom', ID_B, {});
    const sql = sqlOf(queryRaw.mock.calls[1]);
    expect(sql).toContain('a.record_history');
    expect(sql).toContain('e.target_id =');
  });

  it('lists a family’s own events and changes to its people’s profiles', async () => {
    grant('users.view');
    const { prisma, queryRaw } = fakePrisma([[{ '?column?': 1 }], []]);
    await new AuditService(prisma).listHistory('auth', ORG, 'family', ID_B, {});
    const sql = sqlOf(queryRaw.mock.calls[1]);
    expect(sql).toContain('e.family_id =');
    expect(sql).toContain('public.family_links');
    // Contact details and addresses stay out: a team may read this without seeing them.
    expect(sql).toContain("('profiles', 'child_profiles', 'child_profile_grade_level')");
  });
});

describe('parseAuditCursor', () => {
  it('refuses anything but a timestamp and a uuid', () => {
    expect(() => parseAuditCursor('nope')).toThrow(BadRequestException);
    expect(() => parseAuditCursor(`2026-12-12T00:00:00Z|${ID_A}),id.gt.0`)).toThrow(
      BadRequestException,
    );
    expect(() => parseAuditCursor('2026-12-12T00:00:00Z|not-a-uuid')).toThrow(
      BadRequestException,
    );
  });
});

describe('toSignInActivity', () => {
  const row = (action: string, extra: object = {}) => ({
    id: 'entry-1',
    created_at: new Date('2026-12-20T09:00:00Z'),
    ip_address: '',
    payload: { action, ...extra },
  });

  it('says how someone signed in', () => {
    expect(toSignInActivity(row('login', { traits: { provider: 'google' } }))).toEqual({
      id: 'entry-1',
      kind: 'signed_in',
      summary: 'Signed in with google',
      method: 'google',
      ipAddress: null,
      occurredAt: '2026-12-20T09:00:00.000Z',
    });
  });

  it('names password and session changes plainly', () => {
    expect(toSignInActivity(row('user_updated_password')).summary).toBe(
      'Changed the password',
    );
    expect(toSignInActivity(row('token_revoked')).kind).toBe('sessions_revoked');
    expect(toSignInActivity(row('something_new')).kind).toBe('account_changed');
  });
});
