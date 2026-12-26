// hosts/connect/routes/ holds the routes `ph build` offers a stock Connect.
// scripts/offered-routes.ts writes them from ui/routes/, so a route added or
// changed there must be generated again (`pnpm routes`).
import {
  offered,
  offeredFiles,
  outOfDate,
  targetOf,
} from "../../scripts/offered-routes.ts";

describe("the routes offered to a stock Connect", () => {
  it("are up to date with ui/routes/", () => {
    expect(outOfDate()).toEqual([]);
  });

  it("leave out our own Connect's shell and its overrides of Connect's routes", () => {
    const files = [...offeredFiles().keys()];
    expect(files).toContain("_app/issueyard/$workspace.tsx");
    expect(files).toContain("issueyard/onboarding.tsx");
    for (const file of files)
      expect(file).toMatch(/^(_app\/issueyard|issueyard)\//);
    expect(files).not.toContain(targetOf("_app.tsx"));
    expect(files).not.toContain(targetOf("_app/index.tsx"));
    expect(files).not.toContain(targetOf("_app/d/$driveSlug.tsx"));
    expect(files).not.toContain(targetOf("_app/settings.tsx"));
  });

  it("moves the route id, the typed links and the imports, and sets the mount point first", () => {
    const text = offered(
      "_app/$workspace/settings.tsx",
      [
        'import { createFileRoute, redirect } from "@tanstack/react-router";',
        'import { thing } from "../../../lib/thing.js";',
        "",
        "sideEffect();",
        'export const Route = createFileRoute("/_app/$workspace/settings")({',
        "  beforeLoad: ({ params }) => {",
        '    throw redirect({ to: "/$workspace/settings/general", params });',
        "  },",
        "});",
        "",
      ].join("\n"),
    );
    expect(text).toContain(
      'createFileRoute("/_app/issueyard/$workspace/settings")',
    );
    expect(text).toContain('to: "/issueyard/$workspace/settings/general"');
    expect(text).toContain('from "../../../../../../ui/lib/thing.js"');
    expect(text.indexOf("mountAt(PACKAGE_MOUNT);")).toBeGreaterThan(0);
    expect(text.indexOf("mountAt(PACKAGE_MOUNT);")).toBeLessThan(
      text.indexOf("sideEffect();"),
    );
  });

  it("puts a page outside Connect's layout under the mount point too", () => {
    const text = offered(
      "onboarding.tsx",
      [
        'import { createFileRoute } from "@tanstack/react-router";',
        'export const Route = createFileRoute("/onboarding")({});',
        "",
      ].join("\n"),
    );
    expect(text).toContain('createFileRoute("/issueyard/onboarding")');
  });
});
