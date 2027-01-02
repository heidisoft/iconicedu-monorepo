/**
 * Helpers for an admin list's preset views (`?view=`) and for editors that
 * return to the list they were opened from (`?from=`).
 */

/** The value a `?view=` or `?from=` param names, when it is one of `views`. */
export function resolveListView<View extends string>(
  views: Record<View, unknown>,
  value: string | string[] | undefined,
  fallback: View,
): View {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(views, value)
    ? (value as View)
    : fallback;
}

/**
 * An editor link that remembers the list it came from. The view is always
 * written, even `all`, so "opened from All" differs from "opened by a direct link".
 */
export function editorHref(editorPath: string, from: string): string {
  return `${editorPath}?from=${encodeURIComponent(from)}`;
}
