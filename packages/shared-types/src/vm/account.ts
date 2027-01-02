import type { AccountRow } from '@iconicedu/shared-types/rows/account';
import type { ProfileRow } from '@iconicedu/shared-types/rows/profile';
import type { UserRoleRow } from '@iconicedu/shared-types/rows/roles';
import type { AccountRoleContextVM, UserRoleVM } from '@iconicedu/shared-types/vm/roles';
import type {
  AccountStatus,
  ISODateTime,
  IdsBaseVM,
} from '@iconicedu/shared-types/shared/shared';

export type ContactChannelVM = 'email' | 'sms' | 'whatsapp';

export interface UserContactVM {
  email?: string | null;
  phoneE164?: string | null;
  whatsappE164?: string | null;

  emailVerified?: boolean;
  emailVerifiedAt?: ISODateTime | null;
  phoneVerified?: boolean;
  phoneVerifiedAt?: ISODateTime | null;
  whatsappVerified?: boolean;
  whatsappVerifiedAt?: ISODateTime | null;

  preferredContactChannels?: ContactChannelVM[] | null;
}

export interface AccountAccessVM {
  userRoles?: UserRoleVM[] | null;
  activeContext?: AccountRoleContextVM | null;
}

export interface AccountLifecycleVM {
  status: AccountStatus;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  archivedAt?: ISODateTime | null;
}

export interface UserAccountVM {
  ids: IdsBaseVM;

  contacts: UserContactVM;

  access?: AccountAccessVM;

  lifecycle: AccountLifecycleVM;
}

/** `GET /accounts/mine` on apps/api (ADR-038 phase 4d): one of the person's accounts. */
export interface MyAccountVM {
  account: AccountRow;
  org: { id: string; name: string; slug: string } | null;
  roles: UserRoleRow[];
}

/**
 * `POST /accounts/:id/family-view` on apps/api (ADR-038 phase 4d): who the person
 * can be in the account's workspace. The active profile is repaired when the stored
 * one is gone, and `account` carries the repaired value.
 */
export interface MyFamilyViewVM {
  account: AccountRow;
  activeProfile: ProfileRow;
  accountProfiles: ProfileRow[];
  guardianProfile: ProfileRow | null;
  linkedChildProfiles: ProfileRow[];
}

/** `POST /accounts/sign-in` on apps/api (ADR-038 phase 4e). */
export type SignInResultVM =
  | { status: 'invalid_org' }
  | { status: 'needs_org_setup'; org: { id: string; slug: string } | null }
  | {
      status: 'active';
      account: AccountRow;
      roles: UserRoleRow[];
      org: { id: string; slug: string } | null;
    };

/** `POST /accounts/login-eligibility` on apps/api (ADR-038 phase 4e). */
export type LoginEligibilityVM =
  | { eligible: true }
  | {
      eligible: false;
      reason: 'missing_account' | 'signup_required' | 'suspended';
      message: string;
    };
