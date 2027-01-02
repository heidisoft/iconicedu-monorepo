import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import type { StripeApiKeySource } from './stripe-connect.gateway';

type Tx = Prisma.TransactionClient;

/**
 * Organizations' own Stripe keys and webhook signing secrets (ADR-011), kept in
 * Supabase Vault so they are encrypted at rest. `org_payment_providers` holds
 * only the Vault ids. Nothing here logs or returns a secret except to the
 * gateway that uses it.
 */
@Injectable()
export class StripeApiKeyStore implements StripeApiKeySource {
  constructor(private readonly prisma: PrismaService) {}

  /** The key for an own-key account, or null for a Connect account or a removed key. */
  async apiKeyForAccount(accountId: string): Promise<string | null> {
    const [row] = await this.prisma.$queryRaw<Array<{ secret: string }>>`
      select secret.decrypted_secret as secret
        from public.org_payment_providers provider
        join vault.decrypted_secrets secret on secret.id = provider.api_key_secret_id
       where provider.provider = 'stripe' and provider.connection_method = 'api_key'
         and provider.external_account_id = ${accountId}
         and provider.status <> 'disconnected'
    `;
    return row?.secret ?? null;
  }

  /** The account and signing secret for an organization's own webhook endpoint. */
  async webhookForOrg(
    orgId: string,
  ): Promise<{ accountId: string; webhookSecret: string } | null> {
    const [row] = await this.prisma.$queryRaw<
      Array<{ accountId: string; webhookSecret: string }>
    >`
      select provider.external_account_id as "accountId",
             secret.decrypted_secret as "webhookSecret"
        from public.org_payment_providers provider
        join vault.decrypted_secrets secret on secret.id = provider.webhook_secret_id
       where provider.org_id = ${orgId}::uuid and provider.provider = 'stripe'
         and provider.connection_method = 'api_key'
         and provider.external_account_id is not null
         and provider.status <> 'disconnected'
    `;
    return row ?? null;
  }

  /** The key for an organization's own-key provider, to clean up its webhook. */
  async apiKeyForOrg(orgId: string): Promise<string | null> {
    const [row] = await this.prisma.$queryRaw<Array<{ secret: string }>>`
      select secret.decrypted_secret as secret
        from public.org_payment_providers provider
        join vault.decrypted_secrets secret on secret.id = provider.api_key_secret_id
       where provider.org_id = ${orgId}::uuid and provider.provider = 'stripe'
         and provider.connection_method = 'api_key'
    `;
    return row?.secret ?? null;
  }

  /** Stores a secret in Vault and returns its id. */
  async put(tx: Tx, secret: string, label: string): Promise<string> {
    const [row] = await tx.$queryRaw<Array<{ id: string }>>`
      select vault.create_secret(${secret}, ${`${label}:${crypto.randomUUID()}`}, ${label}) as id
    `;
    return row!.id;
  }

  /** Deletes secrets that are no longer used. */
  async remove(tx: Tx, ids: Array<string | null | undefined>) {
    const present = ids.filter((id): id is string => Boolean(id));
    if (!present.length) return;
    await tx.$executeRaw`delete from vault.secrets where id = any(${present}::uuid[])`;
  }
}

/** A key's prefix and last four characters, e.g. `rk_live_…a1b2`. */
export function maskApiKey(apiKey: string) {
  const prefix = /^(sk|rk)_(live|test)_/.exec(apiKey)?.[0] ?? '';
  return `${prefix}…${apiKey.slice(-4)}`;
}
