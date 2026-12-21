import { AdminPageLoading } from '@iconicedu/web/components/admin/admin-page-loading';

export default function Loading() {
  return (
    <AdminPageLoading
      title="Audit direct messages"
      area="system"
      variant="filters"
      columns={3}
    />
  );
}
