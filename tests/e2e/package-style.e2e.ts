// The package's stylesheet as a stock Connect loads it: Connect's own sheet,
// ours in its `external-packages` layer (scripts/package-style.ts). The other
// tests run our own Connect, which compiles its page from source and never
// loads `dist/style.css`.
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

const read = (file: string) =>
  readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");

test("in a stock Connect our classes win in the app and stop at its edge", async ({
  page,
}) => {
  const connect = read("node_modules/@powerhousedao/connect/dist/style.css");
  const ours = read("dist/style.css");
  // The sidebar's own classes: Connect has `.hidden`, but no `md:flex`.
  const sidebar = '<div class="hidden md:flex w-8">sidebar</div>';
  await page.setContent(
    `<style>${connect}</style>
     <style>@layer external-packages { ${ours} }</style>
     <div class="iy-app" data-testid="app">${sidebar}</div>
     <div data-testid="outside">${sidebar}</div>`,
  );
  const app = page.getByTestId("app").locator("div");
  await expect(app).toHaveCSS("display", "flex");
  await expect(page.getByTestId("outside").locator("div")).toHaveCSS(
    "display",
    "none",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(app).toHaveCSS("display", "none");
});
