import { useAdminMenuOptions } from '@iconicedu/web/components/admin/admin-area-menu';
import { adminPermissionCheck } from '@iconicedu/web/lib/admin/admin-permissions';

/**
 * Whether to show a subject's pricing and class offering: tutoring billing is on and
 * the person may change billing settings, the same as the Payments pages. The API
 * checks the permission again.
 */
export function useCanPriceSubjects() {
  const menu = useAdminMenuOptions();
  return (
    !!menu?.payments &&
    menu.billingOperations &&
    adminPermissionCheck(menu.permissions)('billing.settings')
  );
}
