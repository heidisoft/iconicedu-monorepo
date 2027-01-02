import { BadRequestException } from '@nestjs/common';

/** What a cancellation covers. The series-wide ones need a weekly, one-day series. */
export const CANCEL_SESSION_SCOPES = ['occurrence', 'thisAndFollowing', 'all'] as const;
export type CancelSessionScope = (typeof CANCEL_SESSION_SCOPES)[number];

export type CancelSessionDto = {
  orgId: string;
  scheduleId: string;
  occurrenceKey: string | null;
  reason: string | null;
  suppressNotifications: boolean;
  /** Omitted means just the one session. */
  scope?: CancelSessionScope;
};

export function parseCancelSessionDto(input: unknown): CancelSessionDto {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new BadRequestException('Invalid request body');
  }
  const body = input as Record<string, unknown>;

  const orgId = body['orgId'];
  if (typeof orgId !== 'string' || !orgId.trim()) {
    throw new BadRequestException('orgId is required');
  }

  const scheduleId = body['scheduleId'];
  if (typeof scheduleId !== 'string' || !scheduleId.trim()) {
    throw new BadRequestException('scheduleId is required');
  }

  const occurrenceKey = body['occurrenceKey'];
  const reason = body['reason'];
  const suppressNotifications = body['suppressNotifications'];
  if (suppressNotifications !== undefined && typeof suppressNotifications !== 'boolean') {
    throw new BadRequestException('suppressNotifications must be a boolean');
  }

  const scope = (body['scope'] ?? 'occurrence') as CancelSessionScope;
  if (!CANCEL_SESSION_SCOPES.includes(scope)) {
    throw new BadRequestException(
      "scope must be 'occurrence', 'thisAndFollowing' or 'all'",
    );
  }

  return {
    orgId: orgId.trim(),
    scheduleId: scheduleId.trim(),
    occurrenceKey:
      typeof occurrenceKey === 'string' && occurrenceKey.trim()
        ? occurrenceKey.trim()
        : null,
    reason: typeof reason === 'string' && reason.trim() ? reason.trim() : null,
    suppressNotifications: suppressNotifications === true,
    scope,
  };
}
