import { AdminPageLoading } from '@iconicedu/web/components/admin/admin-page-loading';

export default function Loading() {
  return (
    <AdminPageLoading
      title="Roles & permissions"
      area="settings"
      variant="tabs"
      columns={4}
    />
  );
}
