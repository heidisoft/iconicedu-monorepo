import { AdminPageLoading } from '@iconicedu/web/components/admin/admin-page-loading';

export default function Loading() {
  return (
    <AdminPageLoading
      title="Billing"
      area="billing"
      variant="filters"
      columns={5}
      label="Loading booking…"
    />
  );
}
