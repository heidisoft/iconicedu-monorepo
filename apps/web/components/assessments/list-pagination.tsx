'use client';

import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { useTransition } from 'react';
import { AdminListPagination } from '@iconicedu/web/components/admin/admin-list-pagination';

interface Props {
  total: number;
  pageSize?: number;
}

/** The shared admin pagination, driven by the `page` search param. */
export function ListPagination({ total, pageSize = 20 }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [, startTransition] = useTransition();

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(
    totalPages,
    Math.max(1, Number(searchParams.get('page') ?? 1) || 1),
  );

  if (totalPages <= 1) return null;

  function goTo(page: number) {
    const params = new URLSearchParams(searchParams.toString());
    if (page === 1) params.delete('page');
    else params.set('page', String(page));
    startTransition(() => router.replace(`${pathname}?${params.toString()}`));
  }

  return (
    <AdminListPagination
      pageIndex={currentPage}
      pageCount={totalPages}
      total={total}
      pageSize={pageSize}
      onPageChange={goTo}
      className="border-t-0 px-1 sm:px-1"
    />
  );
}
