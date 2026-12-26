import { PageLoading } from '@iconicedu/web/components/page-loading';
import { LEARNING_SPACE_MESSAGES_SECTION_TITLE } from '@iconicedu/web/app/(app)/[orgSlug]/s/[channelId]/page.constants';

export default function Loading() {
  return <PageLoading variant="chat" title={LEARNING_SPACE_MESSAGES_SECTION_TITLE} />;
}
