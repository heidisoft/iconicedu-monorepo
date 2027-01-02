import { Injectable, InternalServerErrorException } from '@nestjs/common';
import type { LiveSessionQualityEventVM } from '@iconicedu/shared-types';
import { loadSessionForAttendance } from './live-session-attendance.service';

@Injectable()
export class LiveSessionQualityService {
  async list(
    accessToken: string,
    orgId: string,
    sessionId: string,
  ): Promise<LiveSessionQualityEventVM[]> {
    const { db } = await loadSessionForAttendance(accessToken, orgId, sessionId);
    const result = await db
      .from('channel_live_session_quality_events')
      .select('id, display_name, metric, level, occurred_at')
      .eq('org_id', orgId)
      .eq('live_session_id', sessionId)
      .is('deleted_at', null)
      .order('occurred_at', { ascending: false })
      .returns<LiveSessionQualityEventVM[]>();
    if (result.error)
      throw new InternalServerErrorException('Unable to load meeting quality events');
    return result.data ?? [];
  }
}
