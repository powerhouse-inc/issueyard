// @vitest-environment happy-dom
// The drive app lists its pages by hand (router.tsx), so a new one in
// ui/routes/ is easily left out there.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { RouterProvider } from "@tanstack/react-router";
import { createElement, type ReactNode } from "react";
import { render, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { t } from "../../ui/strings/index.js";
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
  router.history.destroy();
  expect(missing).toEqual([]);
});

vi.mock("../../ui/shell/shell.js", () => ({
  Shell: ({ children }: { children: ReactNode }) =>
    createElement("main", null, children),
}));
vi.mock("../../ui/screens/file/open-file.js", () => ({
  OpenFileRoute: ({ fileId }: { fileId: string }) => {
    if (fileId === "broken") throw new Error("x is not a function");
    return fileId;
  },
}));

it("scrolls the page inside the drive and starts the next page at the top", async () => {
  window.history.replaceState(null, "", "/d/web-team#/file/first");
  const router = createWorkspaceRouter("d1", "web-team");
  const view = render(createElement(RouterProvider, { router }));
  try {
    const page = await view.findByText("first");
    expect(page.closest("main > .h-full.overflow-auto")).toBe(page);
    page.scrollTop = 500;
    await router.navigate({ href: "/file/second" });
    const next = await view.findByText("second");
    await waitFor(() => expect(next.scrollTop).toBe(0));
  } finally {
    view.unmount();
    router.history.destroy();
  }
});

it("says in plain words that a page broke, never the error itself", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  window.history.replaceState(null, "", "/d/web-team#/file/broken");
  const router = createWorkspaceRouter("d1", "web-team");
  const view = render(createElement(RouterProvider, { router }));
  try {
    expect(await view.findByText(t("pageFailed.title"))).toBeTruthy();
    expect(view.container.textContent).not.toContain("is not a function");
  } finally {
    view.unmount();
    router.history.destroy();
    vi.restoreAllMocks();
  }
});
