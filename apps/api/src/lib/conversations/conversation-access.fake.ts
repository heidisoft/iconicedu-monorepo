import {
  NO_CONVERSATION_ACCESS,
  type ConversationAccessVM,
} from '@iconicedu/shared-types';

/** A member who may do everything a parent can. */
export const MEMBER_ACCESS: ConversationAccessVM = {
  ...NO_CONVERSATION_ACCESS,
  mode: 'member',
  reason: null,
  isMember: true,
  canRead: true,
  canPost: true,
  canReply: true,
  canReact: true,
  canUpload: true,
};

/** What a member gets once a conversation is archived. */
export const ARCHIVED_ACCESS: ConversationAccessVM = {
  ...NO_CONVERSATION_ACCESS,
  mode: 'member',
  reason: 'archived',
  isMember: true,
  canRead: true,
};

/** A client `rpc` that answers resolve_conversation_access. */
export function accessRpc(access: Partial<ConversationAccessVM> = {}) {
  return async () => ({ data: { ...MEMBER_ACCESS, ...access }, error: null });
}
