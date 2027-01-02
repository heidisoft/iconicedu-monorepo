import { Injectable, Logger } from '@nestjs/common';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { MessagesService } from '@iconicedu/api/modules/messages/messages.service';

/**
 * ADR-043 §4: a case the app opens for someone, as a question from them in the support
 * channel. The category's team or the person's own staff member gets it, and one still open
 * in that category gets the new message instead of a second case.
 */
@Injectable()
export class SupportCasesService {
  private readonly logger = new Logger(SupportCasesService.name);

  constructor(private readonly messages: MessagesService) {}

  /** Never blocks what the person was doing: staff also get a notice of their own. */
  async open(input: {
    authUserId: string;
    accessToken: string;
    orgId: string;
    /** Who it is for; the question is sent as them. */
    profileId: string;
    category: 'tutor_pay' | 'billing';
    content: string;
  }): Promise<boolean> {
    const { orgId, category, profileId } = input;
    try {
      const { data: channel, error } = await createSupabaseServiceClient()
        .from('channels')
        .select('id')
        .eq('org_id', orgId)
        .eq('purpose', 'support')
        .neq('status', 'archived')
        .is('deleted_at', null)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle<{ id: string }>();
      if (error) throw new Error(error.message);
      if (!channel) throw new Error('The organization has no support channel');
      await this.messages.sendTextMessage(
        input.authUserId,
        input.accessToken,
        {
          orgId,
          channelId: channel.id,
          senderProfileId: profileId,
          content: input.content,
        },
        category,
      );
      return true;
    } catch (error) {
      this.logger.error('A support case could not be opened', {
        orgId,
        category,
        profileId,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }
}
