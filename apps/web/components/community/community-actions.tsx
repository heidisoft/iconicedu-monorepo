'use client';

import * as React from 'react';
import type { MessageVM } from '@iconicedu/shared-types';
import {
  CommunityMessageProvider,
  type BlockMemberHandler,
} from '@iconicedu/ui-web/components/messages/community-message-provider';
import { blockMemberAction } from '@iconicedu/web/app/actions/messages';

const blockAndReload: BlockMemberHandler = async (input) => {
  const result = await blockMemberAction(input);
  // The database no longer returns their posts; reading again takes them off the page.
  if (!result.error) window.location.reload();
  return result;
};

/** Adds Block, and for moderators Publish as a page, to every message menu inside it. */
export function CommunityActions({
  basePath,
  canBlock,
  canPublish,
  children,
}: {
  basePath: string;
  canBlock: boolean;
  canPublish: boolean;
  children: React.ReactNode;
}) {
  const publishHref = React.useCallback(
    (message: MessageVM) =>
      `${basePath}/admin/community?publish=${encodeURIComponent(message.ids.id)}`,
    [basePath],
  );
  return (
    <CommunityMessageProvider
      blockMember={canBlock ? blockAndReload : undefined}
      publishHref={canPublish ? publishHref : null}
    >
      {children}
    </CommunityMessageProvider>
  );
}
