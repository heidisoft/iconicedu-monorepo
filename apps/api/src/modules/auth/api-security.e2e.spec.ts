/**
 * HTTP-level security coverage. A real Nest server runs the real AuthGuard and
 * AuthService (token verification), PresenceService, and the assessment access
 * checks; only Supabase is replaced by an in-memory database. Requests carry
 * real HS256 JWTs (valid, forged, expired, unsigned), so this exercises the
 * whole path a client request takes.
 */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { AuthService } from '@iconicedu/api/modules/auth/auth.service';
import { PresenceController } from '@iconicedu/api/modules/presence/presence.controller';
import { PresenceService } from '@iconicedu/api/modules/presence/presence.service';
import { AssessmentResultsController } from '@iconicedu/api/modules/assessment-results/assessment-results.controller';
import { AssessmentResultsService } from '@iconicedu/api/modules/assessment-results/assessment-results.service';
import { AssessmentSessionsController } from '@iconicedu/api/modules/assessment-sessions/assessment-sessions.controller';
import { AssessmentSessionsService } from '@iconicedu/api/modules/assessment-sessions/assessment-sessions.service';

// ─── In-memory Supabase ──────────────────────────────────────────────────────

type Row = Record<string, unknown>;

const mockDb: {
  tables: Record<string, Row[]>;
  upserts: Array<{ table: string; payload: Row }>;
  usersByToken: Map<string, string>;
} = { tables: {}, upserts: [], usersByToken: new Map() };

function mockQuery(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  const matching = () =>
    (mockDb.tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
  const query = {
    select: () => query,
    eq(column: string, value: unknown) {
      filters.push((row) => row[column] === value);
      return query;
    },
    is(column: string, value: unknown) {
      filters.push((row) => (row[column] ?? null) === value);
      return query;
    },
    in(column: string, values: unknown[]) {
      filters.push((row) => values.includes(row[column]));
      return query;
    },
    order: () => query,
    limit: () => query,
    returns: () => query,
    async upsert(payload: Row) {
      mockDb.upserts.push({ table, payload });
      return { data: null, error: null };
    },
    async maybeSingle() {
      return { data: matching()[0] ?? null, error: null };
    },
    async single() {
      return { data: matching()[0] ?? null, error: null };
    },
    then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
      return Promise.resolve({ data: matching(), error: null }).then(resolve, reject);
    },
  };
  return query;
}

// ADR-040 §8: every add-on on, unless a test switches one off.
jest.mock('@iconicedu/api/lib/org/add-ons', () =>
  jest.requireActual('../../../test/add-ons-mock').addOnsModule(),
);
jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: () => ({ from: (table: string) => mockQuery(table) }),
}));

jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: (token: string) => ({
    from: (table: string) => mockQuery(table),
    auth: {
      getUser: async () => {
        const id = mockDb.usersByToken.get(token);
        return id
          ? { data: { user: { id } }, error: null }
          : { data: { user: null }, error: { message: 'invalid JWT' } };
      },
    },
  }),
}));

// ─── Fixtures ────────────────────────────────────────────────────────────────

const SECRET = 'e2e-project-jwt-secret-with-enough-length';
const ORG = 'org-1';

/** A Supabase-style access token that Supabase Auth also recognises. */
function token(sub: string) {
  const value = jwt.sign({ sub, role: 'authenticated' }, SECRET, {
    algorithm: 'HS256',
    expiresIn: '1h',
  });
  mockDb.usersByToken.set(value, sub);
  return value;
}

function seed() {
  mockDb.upserts = [];
  const account = (id: string, auth: string, extra: Row = {}) => ({
    id,
    auth_user_id: auth,
    org_id: ORG,
    primary_role: null,
    active_profile_id: null,
    ...extra,
  });
  mockDb.tables = {
    accounts: [
      account('acc-learner', 'auth-learner'),
      account('acc-guardian', 'auth-guardian'),
      account('acc-staff', 'auth-staff'),
      account('acc-stranger', 'auth-stranger'),
    ],
    // Assessments need the assessments permission: admins have it, built-in staff do not.
    user_roles: [{ account_id: 'acc-staff', org_id: ORG, role_key: 'admin' }],
    profiles: [
      { id: 'prof-learner', account_id: 'acc-learner', org_id: ORG },
      { id: 'prof-guardian', account_id: 'acc-guardian', org_id: ORG },
      { id: 'prof-stranger', account_id: 'acc-stranger', org_id: ORG },
    ],
    family_links: [
      {
        id: 'link-1',
        org_id: ORG,
        guardian_account_id: 'acc-guardian',
        child_account_id: 'acc-learner',
      },
    ],
    assessment_sessions: [
      {
        id: 'sess-profile',
        profile_id: 'prof-learner',
        assessment_deliveries: { org_id: ORG },
      },
      { id: 'sess-anon', profile_id: null, assessment_deliveries: { org_id: ORG } },
    ],
  };
}

// ─── Server ──────────────────────────────────────────────────────────────────

describe('API security (HTTP e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;
  const previousSecret = process.env.SUPABASE_JWT_SECRET;
  const results = {
    getResult: jest.fn(async () => ({ result: 'ok' })),
    getReport: jest.fn(async () => ({ report: 'ok' })),
    computeResult: jest.fn(async () => ({ result: 'computed' })),
    gradeItem: jest.fn(async () => undefined),
  };
  const sessions = {
    startSession: jest.fn(async () => ({ id: 'new' })),
    getSession: jest.fn(async () => ({ id: 'sess' })),
    saveResponse: jest.fn(async () => ({ next: null })),
    submitSession: jest.fn(async () => ({ submitted: true })),
    getMySessions: jest.fn(async () => []),
  };

  beforeAll(async () => {
    process.env.SUPABASE_JWT_SECRET = SECRET;
    // jest transpiles without emitDecoratorMetadata; declare what tsc would emit.
    Reflect.defineMetadata('design:paramtypes', [AuthService], AuthGuard);
    Reflect.defineMetadata('design:paramtypes', [PresenceService], PresenceController);
    Reflect.defineMetadata(
      'design:paramtypes',
      [AssessmentResultsService, AuthService],
      AssessmentResultsController,
    );
    Reflect.defineMetadata(
      'design:paramtypes',
      [AssessmentSessionsService, AuthService],
      AssessmentSessionsController,
    );

    const moduleRef = await Test.createTestingModule({
      controllers: [
        PresenceController,
        AssessmentResultsController,
        AssessmentSessionsController,
      ],
      providers: [
        AuthService,
        AuthGuard,
        PresenceService,
        { provide: AssessmentResultsService, useValue: results },
        { provide: AssessmentSessionsService, useValue: sessions },
      ],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.listen(0, '127.0.0.1');
    baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');
  });

  afterAll(async () => {
    process.env.SUPABASE_JWT_SECRET = previousSecret;
    await app?.close();
  });

  beforeEach(() => {
    seed();
    jest.clearAllMocks();
  });

  async function call(
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    { auth, body }: { auth?: string; body?: unknown } = {},
  ) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return response.status;
  }

  const presence = (profileId: string, status = 'online') => ({
    orgId: ORG,
    profileId,
    status,
  });

  describe('token verification (AuthGuard)', () => {
    it.each([
      ['no token', undefined],
      [
        'a token signed with another secret',
        jwt.sign({ sub: 'auth-learner' }, 'attacker-secret'),
      ],
      [
        'an expired token',
        jwt.sign(
          { sub: 'auth-learner', exp: Math.floor(Date.now() / 1000) - 60 },
          SECRET,
        ),
      ],
      [
        'an unsigned (alg: none) token',
        jwt.sign({ sub: 'auth-learner' }, '', { algorithm: 'none' }),
      ],
      [
        'a token without a user (anon key)',
        jwt.sign({ role: 'anon' }, SECRET, { expiresIn: '1h' }),
      ],
      ['garbage', 'not-a-jwt'],
    ])('rejects %s with 401', async (_case, auth) => {
      expect(
        await call('POST', '/presence', { auth, body: presence('prof-learner') }),
      ).toBe(401);
      expect(mockDb.upserts).toEqual([]);
    });

    it('accepts a valid token', async () => {
      expect(
        await call('POST', '/presence', {
          auth: token('auth-learner'),
          body: presence('prof-learner'),
        }),
      ).toBe(201);
    });
  });

  describe('presence', () => {
    it('records presence for the caller’s own profile', async () => {
      await call('POST', '/presence', {
        auth: token('auth-learner'),
        body: presence('prof-learner'),
      });
      expect(mockDb.upserts).toEqual([
        expect.objectContaining({
          table: 'profile_presence',
          payload: expect.objectContaining({
            profile_id: 'prof-learner',
            display_status: 'online',
          }),
        }),
      ]);
    });

    it('lets a guardian report presence for a linked child', async () => {
      expect(
        await call('POST', '/presence', {
          auth: token('auth-guardian'),
          body: presence('prof-learner'),
        }),
      ).toBe(201);
    });

    it('refuses to set another user’s presence', async () => {
      expect(
        await call('POST', '/presence', {
          auth: token('auth-stranger'),
          body: presence('prof-learner'),
        }),
      ).toBe(403);
      expect(mockDb.upserts).toEqual([]);
    });

    it('rejects unknown statuses', async () => {
      expect(
        await call('POST', '/presence', {
          auth: token('auth-learner'),
          body: presence('prof-learner', 'in_class'),
        }),
      ).toBe(400);
    });
  });

  describe('assessment results', () => {
    const resultPath = (id: string) => `/assessment-results/session/${id}`;

    it('keeps anonymous public-link results reachable without signing in', async () => {
      expect(await call('GET', resultPath('sess-anon'))).toBe(200);
      expect(results.getResult).toHaveBeenCalledWith('sess-anon');
    });

    it.each([
      ['signed-out callers', undefined],
      ['an unrelated member', 'auth-stranger'],
      ['a forged learner token', 'forged'],
    ])('hides a learner’s results from %s', async (_who, user) => {
      const auth =
        user === 'forged'
          ? jwt.sign({ sub: 'auth-learner' }, 'attacker-secret')
          : user && token(user);
      expect(await call('GET', resultPath('sess-profile'), { auth })).toBe(403);
      expect(
        await call('GET', `${resultPath('sess-profile')}/reports/tutor`, { auth }),
      ).toBe(403);
      expect(await call('POST', `${resultPath('sess-profile')}/compute`, { auth })).toBe(
        403,
      );
      expect(results.getResult).not.toHaveBeenCalled();
      expect(results.getReport).not.toHaveBeenCalled();
      expect(results.computeResult).not.toHaveBeenCalled();
    });

    it.each([
      ['the learner', 'auth-learner'],
      ['a linked guardian', 'auth-guardian'],
      ['an assessment manager', 'auth-staff'],
    ])('shows a learner’s results to %s', async (_who, user) => {
      expect(await call('GET', resultPath('sess-profile'), { auth: token(user) })).toBe(
        200,
      );
      expect(
        await call('GET', `${resultPath('sess-profile')}/reports/parent`, {
          auth: token(user),
        }),
      ).toBe(200);
    });

    it('404s for unknown sessions', async () => {
      expect(
        await call('GET', resultPath('missing'), { auth: token('auth-staff') }),
      ).toBe(404);
    });

    describe('grading', () => {
      const grade = (auth?: string) =>
        call('PUT', `${resultPath('sess-profile')}/grade/item-1`, {
          auth,
          body: { score: 2 },
        });

      it('requires a signed-in caller', async () => {
        expect(await grade()).toBe(401);
      });

      it.each([
        ['the learner', 'auth-learner'],
        ['a guardian', 'auth-guardian'],
        ['an unrelated member', 'auth-stranger'],
      ])('refuses %s', async (_who, user) => {
        expect(await grade(token(user))).toBe(403);
        expect(results.gradeItem).not.toHaveBeenCalled();
      });

      it('allows an assessment manager', async () => {
        expect(await grade(token('auth-staff'))).toBe(200);
        expect(results.gradeItem).toHaveBeenCalledWith('sess-profile', 'item-1', 2);
      });
    });
  });

  describe('assessment sessions', () => {
    it('keeps the anonymous public flow working without signing in', async () => {
      expect(await call('GET', '/assessment-sessions/sess-anon')).toBe(200);
      expect(
        await call('PUT', '/assessment-sessions/sess-anon/response', {
          body: { itemId: 'i1', responseData: 'a' },
        }),
      ).toBe(200);
      expect(await call('POST', '/assessment-sessions/sess-anon/submit')).toBe(201);
    });

    it('protects a learner’s in-progress session', async () => {
      const stranger = token('auth-stranger');
      expect(await call('GET', '/assessment-sessions/sess-profile')).toBe(403);
      expect(
        await call('PUT', '/assessment-sessions/sess-profile/response', {
          auth: stranger,
          body: { itemId: 'i1', responseData: 'a' },
        }),
      ).toBe(403);
      expect(
        await call('POST', '/assessment-sessions/sess-profile/submit', {
          auth: stranger,
        }),
      ).toBe(403);
      expect(sessions.saveResponse).not.toHaveBeenCalled();
      expect(sessions.submitSession).not.toHaveBeenCalled();
    });

    it('lets the learner continue their own session', async () => {
      const learner = token('auth-learner');
      expect(
        await call('GET', '/assessment-sessions/sess-profile', { auth: learner }),
      ).toBe(200);
      expect(
        await call('PUT', '/assessment-sessions/sess-profile/response', {
          auth: learner,
          body: { itemId: 'i1', responseData: 'a' },
        }),
      ).toBe(200);
    });

    it('links a started session only to a verified user', async () => {
      await call('POST', '/assessment-sessions', {
        auth: jwt.sign({ sub: 'auth-learner' }, 'attacker-secret'),
        body: { deliveryId: 'd1', accessToken: 't' },
      });
      expect(sessions.startSession).toHaveBeenCalledWith(
        expect.objectContaining({ actorAuthUserId: undefined }),
      );

      await call('POST', '/assessment-sessions', {
        auth: token('auth-learner'),
        body: { deliveryId: 'd1' },
      });
      expect(sessions.startSession).toHaveBeenLastCalledWith(
        expect.objectContaining({ actorAuthUserId: 'auth-learner' }),
      );
    });

    it('requires sign-in for "my sessions" and uses the verified user', async () => {
      expect(await call('GET', '/assessment-sessions/my')).toBe(401);
      expect(
        await call('GET', '/assessment-sessions/my', { auth: token('auth-learner') }),
      ).toBe(200);
      expect(sessions.getMySessions).toHaveBeenCalledWith('auth-learner');
    });
  });
});
