import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isOrgAddOnKey, type OrgAddOnKey } from '@iconicedu/shared-types';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** ADR-040 §8: the add-ons an organization has switched on. A missing row is off. */
export async function loadEnabledAddOns(
  supabase: ServiceClient,
  orgId: string,
): Promise<OrgAddOnKey[]> {
  const { data, error } = await supabase
    .from('org_add_ons')
    .select('add_on')
    .eq('org_id', orgId)
    .eq('enabled', true)
    .returns<Array<{ add_on: string }>>();
  if (error) throw new InternalServerErrorException('Could not load add-ons');
  return (data ?? []).map((row) => row.add_on).filter(isOrgAddOnKey);
}

/** Whether the organization has the add-on on. */
export async function addOnEnabled(
  orgId: string,
  addOn: OrgAddOnKey,
  supabase: ServiceClient = createSupabaseServiceClient(),
): Promise<boolean> {
  return (await loadEnabledAddOns(supabase, orgId)).includes(addOn);
}

/** PostgREST filter that leaves out community channels (`purpose` may be null). */
export const NOT_COMMUNITY = 'purpose.is.null,purpose.neq.community';

/**
 * Refuses with 404 when the organization has the add-on off, so its endpoints look
 * like they don't exist (ADR-040 §8). Use it with the endpoint's permission check.
 */
export async function requireAddOn(
  orgId: string,
  addOn: OrgAddOnKey,
  supabase: ServiceClient = createSupabaseServiceClient(),
): Promise<void> {
  if (!(await loadEnabledAddOns(supabase, orgId)).includes(addOn))
    throw new NotFoundException('Not found');
}

const ADD_ON_METADATA = 'org-add-on';

/** Marks a controller or route as owned by an add-on; `AddOnGuard` checks it. */
export const RequiresAddOn = (addOn: OrgAddOnKey) => SetMetadata(ADD_ON_METADATA, addOn);

type OrgRequest = {
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
  body?: unknown;
};

/** The organization a request names: its `:orgId`, else `?orgId=`, else `orgId` in the body. */
function requestOrgId(request: OrgRequest): unknown {
  const body =
    request.body && typeof request.body === 'object'
      ? (request.body as Record<string, unknown>)
      : undefined;
  return request.params?.orgId ?? request.query?.orgId ?? body?.orgId;
}

/**
 * Answers 404 for a route `@RequiresAddOn` marks when the organization it names (path,
 * then query, then body) has the add-on off, or when it names none. Put it after
 * `AuthGuard`.
 */
@Injectable()
export class AddOnGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const addOn = this.reflector.getAllAndOverride<OrgAddOnKey | undefined>(
      ADD_ON_METADATA,
      [context.getHandler(), context.getClass()],
    );
    if (!addOn) return true;
    const orgId = requestOrgId(context.switchToHttp().getRequest<OrgRequest>());
    if (typeof orgId !== 'string' || !UUID.test(orgId))
      throw new NotFoundException('Not found');
    await requireAddOn(orgId, addOn);
    return true;
  }
}
