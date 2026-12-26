import type { CommunitySettingsVM } from './community';
import type { ChannelMembershipVM } from './conversation-access';
import type {
  ChannelCapabilityVM,
  ChannelBasicsVM,
  ChannelLifecycleVM,
  ChannelLiveSessionConfigVM,
  ChannelPostingPolicyVM,
  ChannelUiDefaultsVM,
} from '@iconicedu/shared-types/vm/channel';

export type ChannelParticipantPayload = {
  profileId: string;
  roleInChannel?: string | null;
};

export type ChannelCreatePayload = {
  basics: ChannelBasicsVM;
  ui?: ChannelUiDefaultsVM | null;
  liveSession?: ChannelLiveSessionConfigVM | null;
  postingPolicy: ChannelPostingPolicyVM;
  lifecycle?: Pick<ChannelLifecycleVM, 'status'> | null;
  participants: ChannelParticipantPayload[];
  capabilities?: ChannelCapabilityVM[] | null;
  /** How people come to be in it. Left out, a channel keeps what it has. */
  membership?: ChannelMembershipVM | null;
  /** Only for a community. Left out, it keeps what it has. */
  community?: CommunitySettingsVM | null;
};
