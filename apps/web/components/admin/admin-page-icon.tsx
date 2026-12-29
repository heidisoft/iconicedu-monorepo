'use client';

import { usePathname } from 'next/navigation';

import {
  findAdminMenuPage,
  useAdminMenuOptions,
  type AdminMenuOptions,
} from './admin-area-menu';
import { PageIcon } from './page-icon';

/** The pastels a page's icon can sit on. */
const ACCENTS = [
  'bg-accent-lime text-accent-lime-foreground',
  'bg-accent-periwinkle text-accent-periwinkle-foreground',
  'bg-accent-peach text-accent-peach-foreground',
  'bg-accent-pink text-accent-pink-foreground',
  'bg-accent-coral text-accent-coral-foreground',
] as const;

/** A page keeps its pastel whoever opens it and whatever else their menu shows. */
function accentFor(key: string) {
  let sum = 0;
  for (const letter of key) sum = (sum * 31 + letter.charCodeAt(0)) % 9973;
  return ACCENTS[sum % ACCENTS.length];
}

/**
 * The icon the side menu gives the open admin page. A detail or "new" page shows its
 * list's icon. Nothing outside the admin area.
 */
export function AdminMenuPageIcon() {
  const options = useAdminMenuOptions();
  return options ? <MenuIcon options={options} /> : null;
}

function MenuIcon({ options }: { options: AdminMenuOptions }) {
  const page = findAdminMenuPage(options, usePathname() ?? '');
  if (!page) return null;
  return (
    <div aria-hidden data-slot="admin-page-icon" data-page={page.key}>
      <PageIcon icon={page.icon} accent={accentFor(page.key)} />
    </div>
  );
}
