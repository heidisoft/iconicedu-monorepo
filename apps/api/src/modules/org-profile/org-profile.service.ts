import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { OrgProfileInput, OrgProfileVM } from '@iconicedu/shared-types';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

type OrgRow = {
  id: string;
  name: string;
  slug: string;
  contact_email: string | null;
  contact_phone: string | null;
  website_url: string | null;
  address: string | null;
  timezone: string | null;
};

const COLUMNS =
  'id, name, slug, contact_email, contact_phone, website_url, address, timezone';

function toVM(row: OrgRow): OrgProfileVM {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    contactEmail: row.contact_email,
    contactPhone: row.contact_phone,
    websiteUrl: row.website_url,
    address: row.address,
    timezone: row.timezone,
  };
}

/** The organization's own details (name, contact, timezone); settings.general only. */
@Injectable()
export class OrgProfileService {
  async get(authUserId: string, orgId: string): Promise<OrgProfileVM> {
    await requireOrgPermission(authUserId, orgId, 'settings.general');
    const { data, error } = await createSupabaseServiceClient()
      .from('orgs')
      .select(COLUMNS)
      .eq('id', orgId)
      .is('deleted_at', null)
      .maybeSingle<OrgRow>();
    if (error) throw new InternalServerErrorException('Could not load the organization');
    if (!data) throw new NotFoundException('Organization not found');
    return toVM(data);
  }

  async update(
    authUserId: string,
    orgId: string,
    input: OrgProfileInput,
  ): Promise<OrgProfileVM> {
    await requireOrgPermission(authUserId, orgId, 'settings.general');
    const { data, error } = await createSupabaseServiceClient()
      .from('orgs')
      .update({
        name: input.name,
        contact_email: input.contactEmail,
        contact_phone: input.contactPhone,
        website_url: input.websiteUrl,
        address: input.address,
        timezone: input.timezone,
        updated_at: new Date().toISOString(),
        updated_by: authUserId,
      })
      .eq('id', orgId)
      .is('deleted_at', null)
      .select(COLUMNS)
      .maybeSingle<OrgRow>();
    if (error) throw new InternalServerErrorException('Could not save the organization');
    if (!data) throw new NotFoundException('Organization not found');
    return toVM(data);
  }
}
