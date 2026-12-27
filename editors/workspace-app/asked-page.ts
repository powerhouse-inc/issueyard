/**
 * The page of the app that this tab was opened with, as in a link to an issue.
 *
 * Connect opens a link as soon as it knows the drive. While somebody's session
 * is still being restored it doesn't, and what then opens the drive a second
 * time (Knowledge Vault's boot does, for every drive) keeps the path and the
 * query, but not what follows the `#`. So it is noted when the package loads.
 */
let asked: { path: string; hash: string } | null = null;

export function noteAskedPage(): void {
  if (typeof window === "undefined") return;
  const { pathname, hash } = window.location;
  if (hash.startsWith("#/")) asked = { path: pathname, hash };
}

/** Puts the page back into the address, once and only for the drive it is in. */
export function restoreAskedPage(): void {
  const page = asked;
  asked = null;
  const { pathname, search, hash } = window.location;
  if (!page || hash || page.path !== pathname) return;
  window.history.replaceState(
    window.history.state,
    "",
    `${pathname}${search}${page.hash}`,
  );
}
