import { expect, it } from "vitest";
// @ts-expect-error a plain JavaScript host plugin, with no declarations
import { SERVED_PATHS } from "../../hosts/desktop/plugins/tailnet.js";
import manifest from "../../powerhouse.manifest.json" with { type: "json" };
import pkg from "../../package.json" with { type: "json" };
import { PACKAGE_API } from "../../packages/agent-client/src/api-path.js";

it("names the path Switchboard serves this package's routes under", () => {
  expect(PACKAGE_API).toBe(`/api/${pkg.name}`);
  expect(manifest.name).toBe(pkg.name);
  expect(SERVED_PATHS).toContain(PACKAGE_API);
});
