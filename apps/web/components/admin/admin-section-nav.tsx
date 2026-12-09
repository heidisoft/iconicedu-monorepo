import Link from 'next/link';
import { buttonVariants } from '@iconicedu/ui-web';

export function AdminSectionNav({
  label,
  sections,
  activeSection,
  basePath,
}: {
  label: string;
  sections: readonly { id: string; label: string }[];
  activeSection: string;
  basePath: string;
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-2 border-b pb-3">
      {sections.map(({ id, label }, index) => (
        <Link
          key={id}
          href={index === 0 ? basePath : `${basePath}?section=${id}`}
          aria-current={activeSection === id ? 'page' : undefined}
          className={buttonVariants({
            size: 'sm',
            variant: activeSection === id ? 'secondary' : 'ghost',
          })}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
