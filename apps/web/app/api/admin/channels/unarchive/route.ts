import { NextResponse } from 'next/server';

import { adminErrorStatus } from '@iconicedu/web/lib/admin/org-permission.server';
import { restoreAdminChannel } from '@iconicedu/web/lib/admin/channel-writes';

type UnarchiveChannelRequest = {
  channelId?: string;
};

export async function POST(request: Request) {
  const { channelId } = (await request.json()) as UnarchiveChannelRequest;

  if (!channelId) {
    return NextResponse.json(
      { success: false, message: 'channelId is required' },
      { status: 400 },
    );
  }

  try {
    await restoreAdminChannel(channelId);
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        message: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: adminErrorStatus(error) },
    );
  }
}
