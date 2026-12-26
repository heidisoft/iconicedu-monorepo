import type { OrgAddOnKey, OrgAddOnsVM } from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

type ApiClient = ReturnType<typeof createApiClient>;

/** The organization's add-ons (apps/api `org-add-ons`, ADR-040 §8). */
export const orgAddOnsApi = {
  list: (api: ApiClient, orgId: string) =>
    api.get<OrgAddOnsVM>(`/org-add-ons/${encodeURIComponent(orgId)}`, undefined, {
      cache: 'no-store',
    }),
  set: (api: ApiClient, orgId: string, addOn: OrgAddOnKey, enabled: boolean) =>
    api.put<OrgAddOnsVM>(
      `/org-add-ons/${encodeURIComponent(orgId)}/${encodeURIComponent(addOn)}`,
      { enabled },
    ),
};
