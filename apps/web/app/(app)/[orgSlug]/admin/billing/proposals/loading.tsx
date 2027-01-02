import { AdminPageLoading } from '@iconicedu/web/components/admin/admin-page-loading';

export default function Loading() {
  return (
    <AdminPageLoading
      title="Billing"
      area="billing"
      variant="table"
      columns={4}
      label="Loading extra lesson proposals…"
    />
  );
}
