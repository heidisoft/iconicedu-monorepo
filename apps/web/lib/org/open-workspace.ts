/** Opens a workspace with a full load: everything in memory belongs to the current one. */
export function openWorkspace(slug: string) {
  window.location.assign(`/${slug}`);
}
