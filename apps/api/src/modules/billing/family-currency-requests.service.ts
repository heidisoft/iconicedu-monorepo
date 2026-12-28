import { Injectable, Logger } from '@nestjs/common';
import type { UnavailableFamilyCurrencyVM } from '@iconicedu/shared-types';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { SupportCasesService } from '@iconicedu/api/modules/support/support-cases.service';
import { enqueueProfileBillingNotice } from './billing-notice-event';
import {
  academyCurrencyOf,
  familyWaitingFor,
  readFamilyCurrencySettings,
  unavailableCurrencyOf,
} from './family-currency';
import { readBillingStaffProfileIds } from './tutor-rate-notices';

/**
 * ADR-043 §3 and §4: a parent asked to pay in a currency they can't be booked in yet. Staff
 * who set prices get a notice, and a billing case opens. It never fails the save it follows.
 */
@Injectable()
export class FamilyCurrencyRequestsService {
  private readonly logger = new Logger(FamilyCurrencyRequestsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cases: SupportCasesService,
  ) {}

  /** What to tell the parent about the currency they just saved, or null when it works. */
  async chosen(input: {
    authUserId: string;
    accessToken: string;
    profileId: string;
    currency: string | null;
  }): Promise<UnavailableFamilyCurrencyVM | null> {
    if (!input.currency) return null;
    try {
      return await this.review({ ...input, currency: input.currency }, new Date());
    } catch (error) {
      this.logger.error('A parent’s currency could not be checked', {
        profileId: input.profileId,
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  private async review(
    input: {
      authUserId: string;
      accessToken: string;
      profileId: string;
      currency: string;
    },
    now: Date,
  ) {
    const { profileId, currency } = input;
    // Only a parent choosing for themselves; staff editing a profile already know.
    const [guardian] = await this.prisma.$queryRaw<
      Array<{ orgId: string; name: string | null; familyIds: string[] }>
    >`
      select profile.org_id as "orgId", profile.display_name as name,
             array(select distinct link.family_id::text from public.family_links link
                    where link.org_id = account.org_id
                      and link.guardian_account_id = account.id
                      and link.child_account_id <> account.id
                      and link.deleted_at is null) as "familyIds"
        from public.profiles profile
        join public.accounts account
          on account.org_id = profile.org_id and account.id = profile.account_id
         and account.deleted_at is null
       where profile.id = ${profileId}::uuid and profile.kind = 'guardian'
         and profile.deleted_at is null and account.auth_user_id = ${input.authUserId}::uuid
    `;
    if (!guardian) return null;
    const { orgId, familyIds } = guardian;
    const academyCurrency = await academyCurrencyOf(this.prisma, orgId, now);
    if (!academyCurrency) return null;
    const settings = await readFamilyCurrencySettings(
      this.prisma,
      orgId,
      academyCurrency,
    );
    const unavailable = unavailableCurrencyOf(settings, currency);
    if (!unavailable) return null;
    // A family that already books, or has a matching card, keeps what it has.
    const waiting = await Promise.all(
      familyIds.map((familyId) =>
        familyWaitingFor(this.prisma, { orgId, familyId, academyCurrency }),
      ),
    );
    if (waiting.length && !waiting.some((item) => item?.currency === currency))
      return null;

    const dedupeKey = `family_currency:${profileId}:${currency}:${now.toISOString().slice(0, 10)}`;
    const [told] = await this.prisma.$queryRaw<Array<{ id: string }>>`
      select id from public.event_outbox
       where org_id = ${orgId}::uuid and dedupe_key = ${dedupeKey} limit 1
    `;
    if (told) return unavailable;
    await enqueueProfileBillingNotice(this.prisma, {
      orgId,
      dedupeKey,
      source: { table: 'profiles', id: profileId },
      notice: {
        verb: 'billing.family_currency.unavailable',
        recipientProfileIds: await readBillingStaffProfileIds(
          this.prisma,
          orgId,
          'billing.settings',
        ),
        amountMinor: null,
        currency,
        fromName: guardian.name,
      },
    });
    await this.cases.open({
      authUserId: input.authUserId,
      accessToken: input.accessToken,
      orgId,
      profileId,
      category: 'billing',
      content: unavailable.regional
        ? `I’d like to pay in ${currency}. I don’t have a card saved from a country that uses it yet. Please help me set this up.`
        : `I’d like to pay in ${currency}. The academy doesn’t take it yet, so please let me know how I can pay.`,
    });
    return unavailable;
  }
}
