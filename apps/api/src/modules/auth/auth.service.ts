import { Injectable, Logger } from '@nestjs/common';
import {
  createHash,
  createPublicKey,
  type JsonWebKey,
  type KeyObject,
} from 'node:crypto';
import * as jwt from 'jsonwebtoken';
import type { JwtPayload } from 'jsonwebtoken';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';

export type VerifiedAuthUser = {
  id: string;
  role: string;
  /** The sign-in email; absent for phone-only accounts. */
  email?: string;
};

type SupabaseJwtPayload = JwtPayload & {
  user_metadata?: { app_role?: string };
};

const ASYMMETRIC_ALGORITHMS = new Set<jwt.Algorithm>(['ES256', 'RS256']);
const JWKS_TTL_MS = 10 * 60 * 1000;
const JWKS_FETCH_TIMEOUT_MS = 3000;
const REMOTE_CACHE_TTL_MS = 60 * 1000;
const REMOTE_CACHE_MAX_ENTRIES = 5000;

function toVerifiedUser(payload: string | JwtPayload): VerifiedAuthUser | null {
  if (!payload || typeof payload !== 'object') return null;
  const claims = payload as SupabaseJwtPayload;
  if (typeof claims.sub !== 'string' || !claims.sub) return null;
  return {
    id: claims.sub,
    role: claims.user_metadata?.app_role ?? 'guardian',
    ...(typeof claims.email === 'string' && claims.email ? { email: claims.email } : {}),
  };
}

/**
 * Verifies Supabase access tokens. Everything downstream (including service-role
 * lookups keyed by the user id) trusts the result, so a token is only accepted
 * once its signature and expiry are verified — locally against the project's
 * JWT secret / JWKS when possible, otherwise by Supabase Auth itself. Anything
 * that cannot be verified is rejected.
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private jwks: { keys: Map<string, KeyObject>; fetchedAt: number } | null = null;
  private jwksRequest: Promise<void> | null = null;
  private readonly remoteCache = new Map<
    string,
    { user: VerifiedAuthUser; expiresAt: number }
  >();

  /**
   * For endpoints where signing in is optional: the verified user behind an
   * `Authorization: Bearer …` header, or null when absent or unverifiable.
   */
  async verifyAuthorizationHeader(
    authorization: string | null | undefined,
  ): Promise<VerifiedAuthUser | null> {
    const header = authorization?.trim() ?? '';
    if (!/^bearer /i.test(header)) return null;
    return this.verifyToken(header.slice('Bearer '.length));
  }

  async verifyToken(token: string | null | undefined): Promise<VerifiedAuthUser | null> {
    const raw = token?.trim();
    if (!raw) return null;

    const decoded = jwt.decode(raw, { complete: true });
    if (!decoded || typeof decoded.payload !== 'object' || !decoded.payload) return null;
    const alg = decoded.header.alg as jwt.Algorithm;

    const key = await this.resolveLocalKey(alg, decoded.header.kid);
    if (key) {
      try {
        return toVerifiedUser(jwt.verify(raw, key, { algorithms: [alg] }));
      } catch (error) {
        if (
          error instanceof jwt.TokenExpiredError ||
          error instanceof jwt.NotBeforeError
        ) {
          return null;
        }
        // A signature mismatch can mean a forged token *or* a rotated key /
        // misconfigured secret. Supabase Auth is authoritative either way.
        this.logger.warn(
          `Local JWT verification failed (${alg}); deferring to Supabase Auth`,
        );
      }
    }

    return this.verifyWithSupabase(raw, decoded.payload as JwtPayload);
  }

  private async resolveLocalKey(
    alg: jwt.Algorithm,
    kid: string | undefined,
  ): Promise<string | KeyObject | null> {
    if (alg === 'HS256') {
      return process.env.SUPABASE_JWT_SECRET?.trim() || null;
    }
    if (ASYMMETRIC_ALGORITHMS.has(alg) && kid) {
      return (await this.getJwksKey(kid)) ?? null;
    }
    // Includes `none` and anything unexpected: never trusted locally.
    return null;
  }

  private async getJwksKey(kid: string): Promise<KeyObject | undefined> {
    const fresh = this.jwks && Date.now() - this.jwks.fetchedAt < JWKS_TTL_MS;
    if (!fresh || !this.jwks?.keys.has(kid)) {
      this.jwksRequest ??= this.fetchJwks().finally(() => {
        this.jwksRequest = null;
      });
      await this.jwksRequest;
    }
    return this.jwks?.keys.get(kid);
  }

  private async fetchJwks(): Promise<void> {
    const supabaseUrl = process.env.SUPABASE_URL?.trim().replace(/\/$/, '');
    if (!supabaseUrl) return;
    try {
      const response = await fetch(`${supabaseUrl}/auth/v1/.well-known/jwks.json`, {
        signal: AbortSignal.timeout(JWKS_FETCH_TIMEOUT_MS),
      });
      if (!response.ok) return;
      const body = (await response.json()) as {
        keys?: Array<JsonWebKey & { kid?: string }>;
      };
      const keys = new Map<string, KeyObject>();
      for (const jwk of body.keys ?? []) {
        if (!jwk.kid) continue;
        try {
          keys.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' }));
        } catch {
          // Skip keys Node cannot import; Supabase Auth remains the fallback.
        }
      }
      this.jwks = { keys, fetchedAt: Date.now() };
    } catch (error) {
      this.logger.warn(`Unable to load Supabase JWKS: ${(error as Error).message}`);
    }
  }

  private async verifyWithSupabase(
    token: string,
    claims: JwtPayload,
  ): Promise<VerifiedAuthUser | null> {
    const cacheKey = createHash('sha256').update(token).digest('hex');
    const now = Date.now();
    const cached = this.remoteCache.get(cacheKey);
    if (cached && cached.expiresAt > now) return cached.user;
    if (cached) this.remoteCache.delete(cacheKey);

    let user: VerifiedAuthUser | null = null;
    try {
      const { data, error } = await createSupabaseSessionClient(token).auth.getUser();
      if (!error && data.user?.id && data.user.id === claims.sub) {
        user = {
          id: data.user.id,
          role:
            (data.user.user_metadata as { app_role?: string } | undefined)?.app_role ??
            'guardian',
          ...(data.user.email ? { email: data.user.email } : {}),
        };
      }
    } catch (error) {
      this.logger.warn(`Supabase Auth verification failed: ${(error as Error).message}`);
      return null;
    }
    if (!user) return null;

    const expMs = typeof claims.exp === 'number' ? claims.exp * 1000 : now;
    const expiresAt = Math.min(now + REMOTE_CACHE_TTL_MS, expMs);
    if (expiresAt > now) {
      if (this.remoteCache.size >= REMOTE_CACHE_MAX_ENTRIES) {
        const oldest = this.remoteCache.keys().next().value;
        if (oldest) this.remoteCache.delete(oldest);
      }
      this.remoteCache.set(cacheKey, { user, expiresAt });
    }
    return user;
  }
}
