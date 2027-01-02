import type { MessagesHeaderMenuLink } from '@iconicedu/ui-web';

/**
 * The classroom's ⋯ menu links for staff: edit it with `classrooms.update`, and
 * open its Billing tab with `billing.view` as well. The admin pages and the API
 * check these permissions again.
 */
export function classroomMenuLinks(
  orgSlug: string,
  classroomId: string,
  permissions: readonly string[],
): MessagesHeaderMenuLink[] {
  if (!permissions.includes('classrooms.update')) return [];
  const href = `/${orgSlug}/admin/classrooms/${encodeURIComponent(classroomId)}`;
  const links: MessagesHeaderMenuLink[] = [
    { key: 'edit-classroom', label: 'Edit classroom', href, icon: 'edit' },
  ];
  if (permissions.includes('billing.view')) {
    links.push({
      key: 'classroom-billing',
      label: 'Billing',
      href: `${href}?tab=billing`,
      icon: 'billing',
    });
  }
  return links;
}
