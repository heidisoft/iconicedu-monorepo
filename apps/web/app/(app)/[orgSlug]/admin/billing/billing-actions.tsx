'use client';

import { createContext, useContext } from 'react';
import {
  ALL_ADMIN_ACTIONS,
  type BillingActionPermissions,
} from '@iconicedu/web/lib/admin/admin-permissions';

/**
 * The billing actions the signed-in person may take (ADR-014), for hiding buttons
 * inside a section they can open. The API refuses anything not allowed either way.
 * Without a provider everything shows, as before.
 */
const BillingActionsContext = createContext<BillingActionPermissions>(
  ALL_ADMIN_ACTIONS.billing,
);

export const BillingActionsProvider = BillingActionsContext.Provider;

export function useBillingActions(): BillingActionPermissions {
  return useContext(BillingActionsContext);
}
