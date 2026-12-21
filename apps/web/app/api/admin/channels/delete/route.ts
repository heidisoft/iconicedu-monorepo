import { NextResponse } from 'next/server';

import { adminErrorStatus } from '@iconicedu/web/lib/admin/org-permission.server';
import { deleteAdminChannel } from '@iconicedu/web/lib/admin/channel-writes';

type DeleteChannelRequest = {
  channelId?: string;
};

export async function POST(request: Request) {
  const { channelId } = (await request.json()) as DeleteChannelRequest;

  if (!channelId) {
    return NextResponse.json(
      { success: false, message: 'channelId is required' },
      { status: 400 },
    );
  }

  try {
    await deleteAdminChannel(channelId);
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
