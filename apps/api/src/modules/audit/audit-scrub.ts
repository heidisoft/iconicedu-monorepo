import { SENSITIVE_FIELD_NAMES } from '@iconicedu/api/observability/logger';

// Kept free of Prisma so writers that use the Supabase client can import it without a generated client.
const SENSITIVE = new Set<string>(
  SENSITIVE_FIELD_NAMES.map((name) => name.toLowerCase()),
);

/** Drops secret-looking keys at any depth before anything is recorded. */
export function scrubAuditValues<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => scrubAuditValues(item)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !SENSITIVE.has(key.toLowerCase()))
        .map(([key, item]) => [key, scrubAuditValues(item)]),
    ) as T;
  }
  return value;
}
