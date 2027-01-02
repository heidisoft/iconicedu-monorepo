import { InternalServerErrorException } from '@nestjs/common';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

type Client = ReturnType<typeof createSupabaseServiceClient>;

/**
 * ADR-043 §2: whether a tutor has said what they'd like to be paid, or staff have set a
 * rate for them. Sign-up asks until one is true. Clients can't read either table, so this
 * needs the service client; call it only for the signed-in tutor's own profile.
 */
export async function readPayAsked(
  service: Client,
  orgId: string,
  tutorProfileId: string,
): Promise<boolean> {
  const [requests, rates] = await Promise.all([
    service
      .from('tutor_pay_requests')
      .select('id')
      .eq('org_id', orgId)
      .eq('tutor_profile_id', tutorProfileId)
      .limit(1),
    service
      .from('tutoring_pricing_settings')
      .select('id')
      .eq('org_id', orgId)
      .eq('tutor_profile_id', tutorProfileId)
      .eq('kind', 'tutor_rate')
      .limit(1),
  ]);
  if (requests.error || rates.error)
    throw new InternalServerErrorException('Unable to load your pay request');
  return Boolean(requests.data?.length || rates.data?.length);
}
