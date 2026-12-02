/**
 * Does the address `href` show the page that `link` points to? A page may add to its address once it has opened,
 * such as a query parameter for its paging, so it counts when it keeps the link's origin and path, every query
 * parameter of the link and the link's hash, if the link has one.
 */
export function showsLink(href: string, link: string): boolean {
  let at: URL, to: URL;
  try {
    at = new URL(href);
    to = new URL(link);
  } catch {
    return href === link;
  }
  if (at.origin !== to.origin || at.pathname !== to.pathname) return false;
  if (to.hash && at.hash !== to.hash) return false;
  return [...to.searchParams].every(([key, value]) => at.searchParams.getAll(key).includes(value));
}
