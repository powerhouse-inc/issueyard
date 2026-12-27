// @vitest-environment happy-dom
// The drive app lists its pages by hand (router.tsx), so a new one in
// ui/routes/ is easily left out there.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createWorkspaceRouter } from "./router.js";

const PAGES = join(import.meta.dirname, "../../ui/routes/_app/$workspace");

const pagesIn = (folder: string, path: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory())
      return pagesIn(join(folder, entry.name), `${path}/${entry.name}`);
    const page = entry.name.match(/^(.+)\.tsx$/)?.[1];
    if (!page || page.includes(".")) return [];
    return [page === "index" ? path : `${path}/${page}`];
  });

it("has every page of the workspace", () => {
  const router = createWorkspaceRouter("d1", "web-team");
  const paths = Object.values(router.routesByPath as object).map(
    (route: { fullPath: string }) => route.fullPath.replace(/\/$/, ""),
  );
  const missing = pagesIn(PAGES, "/$workspace").filter(
    (page) => !paths.includes(page),
  );
  expect(missing).toEqual([]);
});
