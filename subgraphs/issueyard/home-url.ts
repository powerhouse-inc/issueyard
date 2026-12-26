/**
 * The address this Switchboard is reached at, which a workspace names as its
 * owner: `ISSUEYARD_HOME_URL`, else the environment's `PUBLIC_URL`. A server
 * behind a proxy that ends TLS sees plain HTTP, and a browser refuses to call
 * an `http:` owner from an `https:` page, so the request's own host is only
 * the fallback of a desktop or a development server.
 */
export function homeUrl(host: string | null | undefined): string {
  const named =
    process.env.ISSUEYARD_HOME_URL?.trim() || process.env.PUBLIC_URL?.trim();
  if (named) return named.replace(/\/+$/, "");
  return host ? `http://${host}` : "";
}
