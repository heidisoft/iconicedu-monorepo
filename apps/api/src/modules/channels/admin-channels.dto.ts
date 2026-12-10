import { BadRequestException } from '@nestjs/common';
import {
  ADMIN_CHANNEL_KIND_FILTERS,
  ADMIN_CHANNEL_PURPOSE_FILTERS,
  ADMIN_CHANNEL_STATUS_FILTERS,
  type AdminChannelListQuery,
} from '@iconicedu/shared-types';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SEARCH = 100;
const MAX_PAGE = 10_000;

function single(value: unknown, key: string): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') throw new BadRequestException(`Invalid ${key}`);
  return value;
}

function oneOf<T extends string>(
  value: unknown,
  key: string,
  allowed: readonly T[],
): T | undefined {
  const text = single(value, key);
  if (text === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(text))
    throw new BadRequestException(`Invalid ${key}`);
  return text as T;
}

/** Validates the admin channel list's query string; unknown keys are ignored. */
export function parseAdminChannelListQuery(
  query: Record<string, unknown>,
): AdminChannelListQuery {
  const pageText = single(query.page, 'page');
  const page = pageText === undefined ? 1 : Number(pageText);
  if (!Number.isInteger(page) || page < 1 || page > MAX_PAGE)
    throw new BadRequestException('Invalid page');

  const search = single(query.search, 'search')?.trim();
  if (search && search.length > MAX_SEARCH)
    throw new BadRequestException('Invalid search');

  const participantId = single(query.participantId, 'participantId');
  if (participantId && !UUID_PATTERN.test(participantId))
    throw new BadRequestException('Invalid participantId');

  return {
    page,
    search: search || undefined,
    kind: oneOf(query.kind, 'kind', ADMIN_CHANNEL_KIND_FILTERS),
    purpose: oneOf(query.purpose, 'purpose', ADMIN_CHANNEL_PURPOSE_FILTERS),
    status: oneOf(query.status, 'status', ADMIN_CHANNEL_STATUS_FILTERS),
    participantId,
  };
}
