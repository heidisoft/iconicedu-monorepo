/**
 * Shared look for admin list tables (Users, Families, Classrooms, Channels): small,
 * muted, uppercase column headings, and a quiet hover on rows.
 */
export const ADMIN_TABLE_HEAD_CLASS =
  'h-10 text-xs font-medium uppercase tracking-wide text-muted-foreground';

/** The header row: a bottom border and no hover highlight. */
export const ADMIN_TABLE_HEADER_CLASS = '[&_tr]:border-b [&_tr]:hover:bg-transparent';

export const ADMIN_TABLE_ROW_CLASS = 'hover:bg-muted/30';
