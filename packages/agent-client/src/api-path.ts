/**
 * Where a Switchboard serves this package's HTTP routes: `/api/<package>`,
 * by the `name` in the root `package.json` (Powerhouse docs,
 * 06-subgraphs/06-add-http-routes-and-webhooks.md). `tests/api/api-path.test.ts` fails
 * when the two differ.
 */
export const PACKAGE_API = "/api/@powerhousedao/issueyard";
