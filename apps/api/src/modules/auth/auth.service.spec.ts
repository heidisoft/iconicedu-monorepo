import { generateKeyPairSync } from 'node:crypto';
import * as jwt from 'jsonwebtoken';
import { AuthService } from './auth.service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';

jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));

const SECRET = 'test-project-jwt-secret-with-enough-length';
const getUser = jest.fn();
const originalEnv = { ...process.env };
const originalFetch = global.fetch;

function hs256(payload: object, secret = SECRET, options: jwt.SignOptions = {}) {
  return jwt.sign(payload, secret, { algorithm: 'HS256', expiresIn: '1h', ...options });
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...originalEnv, SUPABASE_URL: 'https://project.example.invalid' };
  delete process.env.SUPABASE_JWT_SECRET;
  getUser.mockResolvedValue({ data: { user: null }, error: { message: 'invalid JWT' } });
  jest.mocked(createSupabaseSessionClient).mockReturnValue({
    auth: { getUser },
  } as unknown as ReturnType<typeof createSupabaseSessionClient>);
  global.fetch = jest.fn() as unknown as typeof fetch;
});

afterAll(() => {
  process.env = originalEnv;
  global.fetch = originalFetch;
});

describe('HS256 with SUPABASE_JWT_SECRET', () => {
  beforeEach(() => {
    process.env.SUPABASE_JWT_SECRET = SECRET;
  });

  it('accepts a correctly signed token without calling Supabase', async () => {
    const token = hs256({ sub: 'user-1', user_metadata: { app_role: 'staff' } });
    await expect(new AuthService().verifyToken(token)).resolves.toEqual({
      id: 'user-1',
      role: 'staff',
    });
    expect(getUser).not.toHaveBeenCalled();
  });

  it('passes on the verified sign-in email, and none for a phone-only account', async () => {
    const service = new AuthService();
    await expect(
      service.verifyToken(hs256({ sub: 'user-1', email: 'parent@example.invalid' })),
    ).resolves.toMatchObject({ email: 'parent@example.invalid' });
    // Supabase sends an empty email when the account has only a phone number.
    const phoneOnly = await service.verifyToken(hs256({ sub: 'user-2', email: '' }));
    expect(phoneOnly).not.toHaveProperty('email');

    process.env.SUPABASE_JWT_SECRET = 'stale-secret';
    getUser.mockResolvedValue({
      data: { user: { id: 'user-3', email: 'other@example.invalid' } },
      error: null,
    });
    await expect(
      new AuthService().verifyToken(hs256({ sub: 'user-3' })),
    ).resolves.toMatchObject({ email: 'other@example.invalid' });
  });

  it('rejects a forged token (wrong secret) once Supabase also rejects it', async () => {
    const forged = hs256({ sub: 'victim' }, 'attacker-secret');
    await expect(new AuthService().verifyToken(forged)).resolves.toBeNull();
    expect(getUser).toHaveBeenCalledTimes(1);
  });

  it('rejects expired tokens outright', async () => {
    const expired = jwt.sign(
      { sub: 'user-1', exp: Math.floor(Date.now() / 1000) - 60 },
      SECRET,
      { algorithm: 'HS256' },
    );
    await expect(new AuthService().verifyToken(expired)).resolves.toBeNull();
    expect(getUser).not.toHaveBeenCalled();
  });

  it('still accepts real tokens when the configured secret is wrong (Supabase decides)', async () => {
    process.env.SUPABASE_JWT_SECRET = 'stale-secret';
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
    const token = hs256({ sub: 'user-1' });
    await expect(new AuthService().verifyToken(token)).resolves.toMatchObject({
      id: 'user-1',
    });
  });

  it('rejects tokens without a subject (anon / service keys)', async () => {
    const anon = hs256({ role: 'anon' });
    await expect(new AuthService().verifyToken(anon)).resolves.toBeNull();
  });
});

describe('without a local key', () => {
  it('rejects alg "none" tokens', async () => {
    const unsigned = jwt.sign({ sub: 'victim' }, '', { algorithm: 'none' });
    await expect(new AuthService().verifyToken(unsigned)).resolves.toBeNull();
  });

  it('verifies with Supabase, caches the result, and requires a matching subject', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
    const service = new AuthService();
    const token = hs256({ sub: 'user-1' });
    await expect(service.verifyToken(token)).resolves.toMatchObject({ id: 'user-1' });
    await expect(service.verifyToken(token)).resolves.toMatchObject({ id: 'user-1' });
    expect(getUser).toHaveBeenCalledTimes(1);
    expect(createSupabaseSessionClient).toHaveBeenCalledWith(token);

    const mismatched = hs256({ sub: 'someone-else' });
    await expect(service.verifyToken(mismatched)).resolves.toBeNull();
  });

  it('rejects garbage', async () => {
    await expect(new AuthService().verifyToken('not-a-jwt')).resolves.toBeNull();
    await expect(new AuthService().verifyToken('')).resolves.toBeNull();
    expect(getUser).not.toHaveBeenCalled();
  });
});

describe('asymmetric signing keys (JWKS)', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const attacker = generateKeyPairSync('ec', { namedCurve: 'P-256' });

  beforeEach(() => {
    jest.mocked(global.fetch).mockResolvedValue({
      ok: true,
      json: async () => ({
        keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'key-1', alg: 'ES256' }],
      }),
    } as Response);
  });

  it('accepts tokens signed by the project key, fetching JWKS once', async () => {
    const service = new AuthService();
    const sign = (sub: string) =>
      jwt.sign({ sub }, privateKey, {
        algorithm: 'ES256',
        keyid: 'key-1',
        expiresIn: '1h',
      });
    await expect(service.verifyToken(sign('user-1'))).resolves.toMatchObject({
      id: 'user-1',
    });
    await expect(service.verifyToken(sign('user-2'))).resolves.toMatchObject({
      id: 'user-2',
    });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(jest.mocked(global.fetch).mock.calls[0]?.[0]).toBe(
      'https://project.example.invalid/auth/v1/.well-known/jwks.json',
    );
    expect(getUser).not.toHaveBeenCalled();
  });

  it('rejects a token signed by another key claiming the same kid', async () => {
    const forged = jwt.sign({ sub: 'victim' }, attacker.privateKey, {
      algorithm: 'ES256',
      keyid: 'key-1',
      expiresIn: '1h',
    });
    await expect(new AuthService().verifyToken(forged)).resolves.toBeNull();
  });

  it('falls back to Supabase Auth when JWKS is unreachable', async () => {
    jest.mocked(global.fetch).mockRejectedValue(new Error('network down'));
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
    const token = jwt.sign({ sub: 'user-1' }, privateKey, {
      algorithm: 'ES256',
      keyid: 'key-1',
      expiresIn: '1h',
    });
    await expect(new AuthService().verifyToken(token)).resolves.toMatchObject({
      id: 'user-1',
    });
    expect(getUser).toHaveBeenCalledTimes(1);
  });

  it('defers tokens with an unknown kid to Supabase Auth (key rotation)', async () => {
    const token = jwt.sign({ sub: 'user-1' }, attacker.privateKey, {
      algorithm: 'ES256',
      keyid: 'key-unknown',
      expiresIn: '1h',
    });
    await expect(new AuthService().verifyToken(token)).resolves.toBeNull();
    expect(getUser).toHaveBeenCalledTimes(1);
  });
});

describe('Supabase Auth fallback caching', () => {
  it('does not cache rejections', async () => {
    const service = new AuthService();
    const token = hs256({ sub: 'user-1' });
    await expect(service.verifyToken(token)).resolves.toBeNull();
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
    await expect(service.verifyToken(token)).resolves.toMatchObject({ id: 'user-1' });
    expect(getUser).toHaveBeenCalledTimes(2);
  });

  it('re-verifies once the cache entry expires', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-29T12:00:00.000Z') });
    try {
      getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
      const service = new AuthService();
      const token = hs256({ sub: 'user-1' });
      await service.verifyToken(token);
      jest.setSystemTime(new Date('2026-11-29T12:01:01.000Z'));
      await service.verifyToken(token);
      expect(getUser).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('treats a Supabase outage as unverified', async () => {
    getUser.mockRejectedValue(new Error('timeout'));
    await expect(
      new AuthService().verifyToken(hs256({ sub: 'user-1' })),
    ).resolves.toBeNull();
  });

  it('keeps the role from verified user metadata', async () => {
    getUser.mockResolvedValue({
      data: { user: { id: 'user-1', user_metadata: { app_role: 'educator' } } },
      error: null,
    });
    await expect(
      new AuthService().verifyToken(hs256({ sub: 'user-1' })),
    ).resolves.toEqual({
      id: 'user-1',
      role: 'educator',
    });
  });
});

describe('verifyAuthorizationHeader', () => {
  beforeEach(() => {
    process.env.SUPABASE_JWT_SECRET = SECRET;
  });

  it('verifies a bearer header (any case) and ignores other schemes', async () => {
    const service = new AuthService();
    const token = hs256({ sub: 'user-1' });
    await expect(
      service.verifyAuthorizationHeader(`Bearer ${token}`),
    ).resolves.toMatchObject({
      id: 'user-1',
    });
    await expect(
      service.verifyAuthorizationHeader(`bearer ${token}`),
    ).resolves.toMatchObject({
      id: 'user-1',
    });
    await expect(service.verifyAuthorizationHeader(`Basic ${token}`)).resolves.toBeNull();
    await expect(service.verifyAuthorizationHeader(undefined)).resolves.toBeNull();
    await expect(
      service.verifyAuthorizationHeader(`Bearer ${hs256({ sub: 'x' }, 'attacker')}`),
    ).resolves.toBeNull();
  });
});
