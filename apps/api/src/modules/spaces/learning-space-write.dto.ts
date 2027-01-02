import { BadRequestException } from '@nestjs/common';
import {
  parseParticipant,
  parseRemovedScheduleIds,
  parseScheduleRow,
  type ParticipantRowInput,
  type ScheduleRowInput,
} from '@iconicedu/api/modules/schedules/dto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type LearningSpaceParticipantInput = {
  profileId: string;
  kind: string;
};

/** A parsed admin classroom create or update (`LearningSpaceWriteRequest`). */
export type LearningSpaceWriteInput = {
  orgId: string;
  basics: {
    title: string;
    kind: string;
    iconKey: string | null;
    subject: string | null;
    description: string | null;
  };
  channel: {
    themeKey: string | null;
    uiDefaults: Record<string, unknown>;
    liveSessionConfig: Record<string, unknown> | null;
  };
  /** Everyone in the classroom, system members included. */
  participants: LearningSpaceParticipantInput[];
  /** People on the schedule: everyone but system members. */
  scheduleParticipants: ParticipantRowInput[];
  schedules: { rows: ScheduleRowInput[]; removedScheduleIds: string[] } | null;
};

function record(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException(`${name} is invalid`);
  }
  return value as Record<string, unknown>;
}

function requiredString(body: Record<string, unknown>, key: string, max = 500) {
  const value = body[key];
  if (typeof value !== 'string' || !value.trim()) {
    throw new BadRequestException(`${key} is required`);
  }
  if (value.length > max) throw new BadRequestException(`${key} is too long`);
  return value.trim();
}

function optionalString(body: Record<string, unknown>, key: string, max = 5000) {
  const value = body[key];
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new BadRequestException(`${key} must be text`);
  if (value.length > max) throw new BadRequestException(`${key} is too long`);
  return value;
}

function uuid(body: Record<string, unknown>, key: string) {
  const value = requiredString(body, key, 36);
  if (!UUID.test(value)) throw new BadRequestException(`${key} must be a valid UUID`);
  return value;
}

/**
 * Parses a classroom write. `requireSchedules` is true for create, where the
 * schedule list (possibly empty) is always sent.
 */
export function parseLearningSpaceWriteInput(
  input: unknown,
  options: { requireSchedules: boolean },
): LearningSpaceWriteInput {
  const body = record(input, 'Request body');
  const basics = record(body.basics, 'basics');
  const channel = record(body.channel, 'channel');

  if (!Array.isArray(body.participants) || body.participants.length === 0) {
    throw new BadRequestException('A classroom needs at least one participant');
  }
  const seen = new Set<string>();
  const participants = body.participants.map((item, index) => {
    const participant = record(item, `participants[${index}]`);
    const profileId = uuid(participant, 'profileId');
    if (seen.has(profileId)) {
      throw new BadRequestException(`participants[${index}] is listed twice`);
    }
    seen.add(profileId);
    return { profileId, kind: requiredString(participant, 'kind', 40), raw: item };
  });

  const liveSession = channel.liveSessionConfig;
  if (liveSession !== null && liveSession !== undefined) {
    record(liveSession, 'channel.liveSessionConfig');
  }

  let schedules: LearningSpaceWriteInput['schedules'] = null;
  if (body.schedules !== null && body.schedules !== undefined) {
    const value = record(body.schedules, 'schedules');
    if (!Array.isArray(value.rows)) {
      throw new BadRequestException('schedules.rows must be an array');
    }
    schedules = {
      rows: value.rows.map((row, index) => parseScheduleRow(row, index)),
      removedScheduleIds: parseRemovedScheduleIds(value),
    };
  } else if (options.requireSchedules) {
    throw new BadRequestException('schedules is required');
  }

  return {
    orgId: uuid(body, 'orgId'),
    basics: {
      title: requiredString(basics, 'title', 200),
      kind: requiredString(basics, 'kind', 40),
      iconKey: optionalString(basics, 'iconKey', 80),
      subject: optionalString(basics, 'subject', 200),
      description: optionalString(basics, 'description'),
    },
    channel: {
      themeKey: optionalString(channel, 'themeKey', 80),
      uiDefaults:
        channel.uiDefaults == null
          ? {}
          : record(channel.uiDefaults, 'channel.uiDefaults'),
      liveSessionConfig: (liveSession ?? null) as Record<string, unknown> | null,
    },
    participants: participants.map(({ profileId, kind }) => ({ profileId, kind })),
    scheduleParticipants: participants
      .filter(({ kind }) => kind !== 'system')
      .map(({ raw }, index) => parseParticipant(raw, index)),
    schedules,
  };
}
