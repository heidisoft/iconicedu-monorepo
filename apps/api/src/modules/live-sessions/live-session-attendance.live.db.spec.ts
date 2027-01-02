import { randomUUID } from 'node:crypto';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { LiveSessionAttendanceService } from './live-session-attendance.service';

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * A live session's attendance for the admin page (ADR-038 phase 5c), against the local
 * database: who may read it is decided by `classrooms.attendance`.
 */
describeLive('live session attendance (live)', () => {
  let world: LiveConversations;
  let admin: Person, tutor: Person, parent: Person;
  let sessionId: string;
  const attendance = new LiveSessionAttendanceService();

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    [admin, tutor, parent] = await Promise.all([
      world.person('staff', { role: 'admin', name: 'Attendance Admin' }),
      world.person('educator', { name: 'Attendance Tutor' }),
      world.person('guardian', { name: 'Attendance Parent' }),
    ]);
    const { channelId } = await world.classroom([tutor, parent]);
    sessionId = randomUUID();
    const insert = async (table: string, values: Record<string, unknown>) => {
      const { error } = await world.service.from(table).insert(values);
      if (error) throw new Error(`${table}: ${error.message}`);
    };
    await insert('channel_live_sessions', {
      id: sessionId,
      org_id: world.orgId,
      channel_id: channelId,
      provider: 'zoom',
      session_scope_key: `scope-${sessionId}`,
      status: 'ended',
      started_by_profile_id: tutor.profileId,
      join_path: `/join/${sessionId}`,
      started_at: '2026-12-20T10:00:00Z',
      ended_at: '2026-12-20T11:00:00Z',
    });
    await insert('channel_live_session_participants', {
      org_id: world.orgId,
      live_session_id: sessionId,
      channel_id: channelId,
      profile_id: parent.profileId,
      first_joined_at: '2026-12-20T10:05:00Z',
    });
    await insert('channel_live_session_participant_events', {
      org_id: world.orgId,
      live_session_id: sessionId,
      channel_id: channelId,
      profile_id: parent.profileId,
      provider: 'zoom',
      event_type: 'participant_joined',
      occurred_at: '2026-12-20T10:05:00Z',
      source: 'app',
    });
  }, 60_000);
  afterAll(async () => {
    await world?.stop();
  }, 60_000);

  it('gives an admin the session, its classroom, its people and its timeline', async () => {
    const detail = await attendance.detail(admin.token, world.orgId, sessionId);

    expect(detail.session.learningSpaceTitle).toBe('Class');
    expect(detail.session.startedBy?.profile.displayName).toBe('Attendance Tutor');
    expect(
      detail.participants.map((row) => row.participant?.profile.displayName),
    ).toEqual(['Attendance Parent']);
    expect(detail.timeline.map((event) => event.eventType)).toEqual([
      'participant_joined',
    ]);
  });

  it('refuses a member of the class without the attendance permission', async () => {
    await expect(attendance.detail(parent.token, world.orgId, sessionId)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('says there is no such session in this organization', async () => {
    await expect(
      attendance.detail(admin.token, world.orgId, randomUUID()),
    ).rejects.toThrow(NotFoundException);
  });
});
