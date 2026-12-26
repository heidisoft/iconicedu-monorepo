import { NotFoundException } from '@nestjs/common';
import { ORG_ADD_ON_KEYS, type OrgAddOnKey } from '@iconicedu/shared-types';

/**
 * For specs that mock Supabase: every add-on is on unless a test switches one off
 * (ADR-040 §8). Use it as the factory of
 * `jest.mock('@iconicedu/api/lib/org/add-ons', () => jest.requireActual('<path>/test/add-ons-mock').addOnsModule())`.
 */
export const addOnsOff = new Set<OrgAddOnKey>();

export function addOnsModule() {
  const actual = jest.requireActual('@iconicedu/api/lib/org/add-ons');
  const on = () => ORG_ADD_ON_KEYS.filter((key) => !addOnsOff.has(key));
  return {
    ...actual,
    loadEnabledAddOns: async () => on(),
    addOnEnabled: async (_orgId: string, addOn: OrgAddOnKey) => !addOnsOff.has(addOn),
    requireAddOn: async (_orgId: string, addOn: OrgAddOnKey) => {
      if (addOnsOff.has(addOn)) throw new NotFoundException('Not found');
    },
  };
}
