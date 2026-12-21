import { BadRequestException } from '@nestjs/common';
import {
  ADMIN_CHANNEL_KIND_FILTERS,
  ADMIN_CHANNEL_PURPOSE_FILTERS,
  ADMIN_CHANNEL_STATUS_FILTERS,
  CHANNEL_AUDIENCE_KINDS,
  CHANNEL_JOIN_MODES,
  type AdminChannelListQuery,
  type ChannelCreatePayload,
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

const CHANNEL_KINDS = ['channel', 'dm', 'group_dm'] as const;
const CHANNEL_PURPOSES = [
  'learning-space',
  'general',
  'support',
  'announcements',
  'chass-requests',
  'community',
] as const;
const CHANNEL_VISIBILITIES = ['private', 'public'] as const;
const CHANNEL_STATUSES = ['active', 'archived'] as const;
const POSTING_POLICIES = [
  'everyone',
  'members-only',
  'staff-only',
  'read-only',
  'owners_only',
] as const;
const CHANNEL_CAPABILITIES = ['has_schedule', 'has_homework', 'has_summaries'] as const;
/** How a member is marked in a channel; a manager may post where only staff can. */
export const CHANNEL_MEMBER_ROLES = ['manager', 'member'] as const;
const MAX_TOPIC = 200;
const MAX_DESCRIPTION = 2000;

function record(value: unknown, key: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new BadRequestException(`${key} is required`);
  return value as Record<string, unknown>;
}

function required<T extends string>(
  value: unknown,
  key: string,
  allowed: readonly T[],
): T {
  const picked = oneOf(value, key, allowed);
  if (picked === undefined) throw new BadRequestException(`${key} is required`);
  return picked;
}

function optionalText(value: unknown, key: string, max: number): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.length > max)
    throw new BadRequestException(`Invalid ${key}`);
  return value;
}

function list(value: unknown, key: string): unknown[] {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value)) throw new BadRequestException(`Invalid ${key}`);
  return value;
}

/** Validates a channel sent by the admin form, for both creating and changing one. */
export function parseChannelPayload(body: unknown): ChannelCreatePayload {
  const input = record(body, 'A channel');
  const basics = record(input.basics, 'basics');
  const posting = record(input.postingPolicy, 'postingPolicy');
  const topic = optionalText(basics.topic, 'topic', MAX_TOPIC)?.trim();
  if (!topic) throw new BadRequestException('A name is required');

  const participants = new Map<string, ChannelCreatePayload['participants'][number]>();
  for (const item of list(input.participants, 'participants')) {
    const participant = record(item, 'participant');
    const profileId = participant.profileId;
    if (typeof profileId !== 'string' || !UUID_PATTERN.test(profileId))
      throw new BadRequestException('Invalid participant');
    participants.set(profileId, {
      profileId,
      roleInChannel:
        oneOf(participant.roleInChannel ?? undefined, 'role', CHANNEL_MEMBER_ROLES) ??
        null,
    });
  }

  const flag = (value: unknown, key: string) => {
    if (value === undefined || value === null) return true;
    if (typeof value !== 'boolean') throw new BadRequestException(`Invalid ${key}`);
    return value;
  };
  return {
    basics: {
      topic,
      description:
        optionalText(basics.description, 'description', MAX_DESCRIPTION)?.trim() || null,
      iconKey: optionalText(basics.iconKey, 'icon', 100),
      kind: required(basics.kind, 'kind', CHANNEL_KINDS),
      purpose: required(basics.purpose, 'purpose', CHANNEL_PURPOSES),
      visibility: required(basics.visibility, 'visibility', CHANNEL_VISIBILITIES),
    },
    ui: input.ui ? (record(input.ui, 'ui') as ChannelCreatePayload['ui']) : null,
    liveSession: input.liveSession
      ? (record(
          input.liveSession,
          'liveSession',
        ) as unknown as ChannelCreatePayload['liveSession'])
      : null,
    postingPolicy: {
      kind: required(posting.kind, 'posting policy', POSTING_POLICIES),
      allowThreads: flag(posting.allowThreads, 'allowThreads'),
      allowReactions: flag(posting.allowReactions, 'allowReactions'),
    },
    lifecycle: {
      status:
        oneOf(
          input.lifecycle ? record(input.lifecycle, 'lifecycle').status : undefined,
          'status',
          CHANNEL_STATUSES,
        ) ?? 'active',
    },
    participants: [...participants.values()],
    capabilities: list(input.capabilities, 'capabilities').map((capability) =>
      required(capability, 'capability', CHANNEL_CAPABILITIES),
    ),
    membership: parseMembership(input.membership),
    community: parseCommunity(input.community),
  };
}

function parseCommunity(value: unknown): ChannelCreatePayload['community'] {
  if (value === undefined || value === null) return null;
  const { slowModeSeconds, approvalPosts } = record(value, 'community');
  const within = (number: unknown, max: number): number => {
    if (!Number.isInteger(number) || (number as number) < 0 || (number as number) > max) {
      throw new BadRequestException('Invalid community settings');
    }
    return number as number;
  };
  return {
    slowModeSeconds: within(slowModeSeconds, 86_400),
    approvalPosts: within(approvalPosts, 50),
  };
}

/** Left out, it keeps what the channel has (or its type's default when created). */
function parseMembership(value: unknown): ChannelCreatePayload['membership'] {
  if (value === undefined || value === null) return null;
  const membership = record(value, 'membership');
  const audience = membership.audienceKinds;
  return {
    joinMode: required(membership.joinMode, 'join mode', CHANNEL_JOIN_MODES),
    audienceKinds:
      audience === null || audience === undefined
        ? null
        : [
            ...new Set(
              list(audience, 'audience').map((kind) =>
                required(kind, 'audience', CHANNEL_AUDIENCE_KINDS),
              ),
            ),
          ],
  };
}
