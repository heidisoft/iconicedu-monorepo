import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

export type OrgDirectoryEntry = { id: string; name: string; slug: string };

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A workspace's id, name and address, which the sign-in and marketing pages show
 * before anyone signs in (ADR-038 phase 4d). Only members can read `orgs` under
 * row-level security, so this reads with the service role and returns nothing more.
 */
@Injectable()
export class OrgDirectoryService {
  async bySlug(slug: string): Promise<OrgDirectoryEntry | null> {
    if (!SLUG.test(slug ?? '')) return null;
    return this.one((query) => query.eq('slug', slug));
  }

  async byId(id: string): Promise<OrgDirectoryEntry | null> {
    if (!UUID.test(id ?? '')) return null;
    return this.one((query) => query.eq('id', id));
  }

  /** The oldest workspace: where a visit to the bare site goes. */
  async defaultOrg(): Promise<OrgDirectoryEntry | null> {
    return this.one((query) => query.order('created_at', { ascending: true }).limit(1));
  }

  private async one(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    narrow: (query: any) => any,
  ): Promise<OrgDirectoryEntry | null> {
    const query = createSupabaseServiceClient()
      .from('orgs')
      .select('id, name, slug')
      .is('deleted_at', null);
    const { data, error } = await narrow(query).maybeSingle();
    if (error) throw new InternalServerErrorException('Unable to look up the workspace');
    return data ? { id: data.id, name: data.name, slug: data.slug } : null;
  }
}
