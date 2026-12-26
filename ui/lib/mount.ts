// Whether the app runs in our own Connect (`ui/routes/`), or inside the drive
// editor of a Connect that loads the package (`editors/workspace-app/`). The
// paths are the same in both: in the editor they follow the `#`.

let embedded = false;
let server: string | undefined;

/**
 * The drive editor calls this before it renders the app, with the origin of
 * the Switchboard that holds the drive, or undefined for a drive that exists
 * only in this browser.
 */
export function embedApp(origin: string | undefined): void {
  embedded = true;
  server = origin;
}

/** The Switchboard of the drive the app is shown in. */
export const embeddedServer = (): string | undefined => server;

/** True in a Connect that isn't ours, which keeps its own layout, home, settings and sign-in. */
export const isEmbedded = (): boolean => embedded;

/** True for a drive that exists only in this browser: no other people, agents, devices or GitHub. */
export const isBrowserDrive = (): boolean => embedded && !server;

/** The id of the `$workspace` layout route. */
export const WORKSPACE_ROUTE_ID = "/_app/$workspace";

/** The full address of one of the app's pages, to copy or open elsewhere. */
export function pageUrl(path: string): string {
  const { origin, pathname } = window.location;
  return embedded ? `${origin}${pathname}#${path}` : `${origin}${path}`;
}
