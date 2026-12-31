/**
 * Which page an address belongs to.
 *
 * A fragment has no `<head>`: opened on its own it is a page with no htmx, where
 * no button answers. These two functions keep its address out of the address bar.
 */

/** A path of this site. `//other.example` is another website. */
export function localPath(value: string | undefined): string {
  return value?.startsWith("/") && !/^\/[/\\]/.test(value) ? value : "/";
}

/**
 * The page a fragment belongs to, or `null` when the path is not a fragment's.
 *
 * The object's id goes too: `/moviments/2315/fragment/traspas` lives in
 * `/moviments`. A name stays, because a tag has a page of its own. Cerca is the
 * one fragment without `/fragment/` in its address: it lies over any page of
 * the espai.
 */
export function pageOfFragment(pathname: string): string | null {
  const search = /^(\/e\/[^/]+)\/cerca\/?$/.exec(pathname);
  if (search) return search[1] ?? "/";
  const at = pathname.indexOf("/fragment/");
  if (at === -1) return null;
  return localPath(pathname.slice(0, at).replace(/\/\d+$/, "") || "/");
}
