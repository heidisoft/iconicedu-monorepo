/**
 * A light shape check for an email address: one `@`, no spaces, and a dot
 * inside the domain. Written without a regular expression so a long input
 * can't make it backtrack. The mail server is the real check.
 */
export function isEmailShape(value: string): boolean {
  if (value.length > 254 || /\s/.test(value)) return false;
  const at = value.indexOf('@');
  if (at < 1 || at !== value.lastIndexOf('@')) return false;
  const domain = value.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  return dot > 0 && dot < domain.length - 1 && !domain.startsWith('.');
}
