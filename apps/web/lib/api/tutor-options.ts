import type {
  SetTutorOptionRulePayload,
  TutorOptionsOrgVM,
  TutorOptionsTutorVM,
} from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

type ApiClient = ReturnType<typeof createApiClient>;

/** What tutors may do themselves (apps/api `tutor-options`, ADR-032). */
export const tutorOptionsApi = {
  org: (api: ApiClient, orgId: string) =>
    api.get<TutorOptionsOrgVM>('/tutor-options', { orgId }, { cache: 'no-store' }),
  tutor: (api: ApiClient, orgId: string, tutorProfileId: string) =>
    api.get<TutorOptionsTutorVM>(
      `/tutor-options/tutors/${encodeURIComponent(tutorProfileId)}`,
      { orgId },
      { cache: 'no-store' },
    ),
  setRule: (api: ApiClient, payload: SetTutorOptionRulePayload) =>
    api.post<{ ruleId: string }>('/tutor-options/rules', payload),
};
