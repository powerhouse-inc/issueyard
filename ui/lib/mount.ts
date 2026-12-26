// Where our routes sit in the Connect that renders them. In our own Connect
// (`ui/routes/`) a workspace is at the root, `/<slug>`. A stock Connect that
// loads the package gets the routes `ph build` offers from
// `hosts/connect/routes/`, under `/issueyard`, so that a root-level
// `$workspace` doesn't catch every single-segment path of that Connect
// (12 §6.2, check 6). Every offered route file calls `mountAt` before its
// own code runs; nothing in our own Connect does.

/** The first URL segment of the offered routes, and the folder that holds them. */
export const PACKAGE_MOUNT = "/issueyard";

let base = "";

/** Sets the mount point: `""` for our own Connect, else a path such as `/issueyard`. */
export function mountAt(prefix: string): void {
  base = prefix === "/" ? "" : prefix.replace(/\/+$/, "");
}

/** The mount point, without a trailing slash: `""` at the root. */
export const mountPath = (): string => base;

/** True in a Connect that isn't ours, which keeps its own layout, home, settings and sign-in. */
export const isEmbedded = (): boolean => base !== "";

/** The id of the `$workspace` layout route in the Connect that renders us. */
export const workspaceRouteId = (): string => `/_app${base}/$workspace`;

/**
 * `pathname` as our own Connect would have it: `/acme/IY` whether the routes
 * are served at the root or under the mount point. A path outside the mount
 * point comes back as `/`, where no workspace is.
 */
export function appPath(pathname: string): string {
  if (!base) return pathname;
  if (pathname === base) return "/";
  return pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : "/";
}

/** The URL path of one of our own paths: `/acme/IY` is `/issueyard/acme/IY` under the mount point. */
export function mounted(path: string): string {
  if (!base) return path;
  return path === "/" ? base : `${base}${path}`;
}
