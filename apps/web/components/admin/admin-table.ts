/**
 * Shared look for admin list tables (Users, Families, Classrooms, Channels): small,
 * muted, uppercase column headings, and a quiet hover on rows.
 */
export const ADMIN_TABLE_HEAD_CLASS =
  'h-10 text-xs font-medium uppercase tracking-wide text-muted-foreground';

/** The header row: a bottom border and no hover highlight. */
export const ADMIN_TABLE_HEADER_CLASS = '[&_tr]:border-b [&_tr]:hover:bg-transparent';

export const ADMIN_TABLE_ROW_CLASS = 'hover:bg-muted/30';

/**
 * Put on every admin `<Table>` so it fits its card without a horizontal scroll.
 * Cells wrap instead of the shared table's `whitespace-nowrap`, long words (emails,
 * ids) may break, and a `truncate` inside a cell becomes a one-line clamp: unlike
 * `truncate`, a clamp does not make the column as wide as the whole text.
 */
export const ADMIN_TABLE_CLASS =
  '[&_td]:whitespace-normal [&_td]:[overflow-wrap:anywhere] [&_td_.truncate]:line-clamp-1 [&_td_.truncate]:whitespace-normal';

/**
 * Rows that need inline actions or forms (approve a refund, void a bill): one card
 * with divided rows, so they read like an admin table. Pair with
 * `ADMIN_LIST_ITEM_CLASS` on each `<li>`. Empty lists render nothing.
 */
export const ADMIN_LIST_CLASS = 'divide-y overflow-hidden rounded-xl border bg-card';
export const ADMIN_LIST_ITEM_CLASS = 'px-5 py-4';

/** A card around a group of fields or a preview, as on the user editor. */
export const ADMIN_SURFACE_CLASS =
  'rounded-2xl border border-border/60 bg-card/70 p-4 sm:p-5 dark:border-white/10';
