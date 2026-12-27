/** What opening Issueyard loads: not its pictures, which are text in the package's bundle. */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { expect, it } from "vitest";

/** The packages and files that `file` imports before anything is clicked. */
function loadedWith(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  const source = readFileSync(file, "utf8");
  for (const [, from] of source.matchAll(
    /^(?:import|export)\s+(?!type\b)(?:[^"';]*?from\s+)?"([^"]+)"/gm,
  )) {
    if (!from.startsWith(".") || from.endsWith(".webp")) {
      seen.add(from);
      continue;
    }
    const base = resolve(dirname(file), from.replace(/\.js$/, ""));
    const found = [".tsx", ".ts"].map((end) => base + end).find(existsSync);
    if (found) loadedWith(found, seen);
  }
  return seen;
}

it("opening Issueyard doesn't load the artwork", () => {
  const loaded = [
    ...loadedWith(
      resolve(import.meta.dirname, "../../editors/workspace-app/editor.tsx"),
    ),
  ];
  expect(loaded).toContain(resolve(import.meta.dirname, "art.tsx"));
  expect(loaded.filter((each) => each.includes("assets/art/"))).toEqual([]);
});
