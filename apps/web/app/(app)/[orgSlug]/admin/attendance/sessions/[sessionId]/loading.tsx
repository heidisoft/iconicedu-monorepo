import { AdminPageLoading } from '@iconicedu/web/components/admin/admin-page-loading';

export default function Loading() {
  return (
    <AdminPageLoading
      title="Session attendance detail"
      area="classrooms"
      variant="detail"
      columns={5}
    />
  );
}
