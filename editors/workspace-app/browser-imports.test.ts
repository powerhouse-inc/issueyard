// The app brings parts of the Switchboard's subgraph into the browser. An
// import of a module of Node in any of them keeps the whole app from loading
// there, and no other test sees it: they all run in Node.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");
/** The modules that a file imports, or exports from, but for their types. */
const IMPORTS =
  /^(?:import|export)(?!\s+type\b)(?:[^"';]*?\bfrom)?\s*["']([^"']+)["']/gm;

function fileOf(from: string, specifier: string): string | undefined {
  const path = join(dirname(from), specifier);
  return [
    path.replace(/\.js$/, ".ts"),
    path.replace(/\.js$/, ".tsx"),
    path,
  ].find((file) => /\.tsx?$/.test(file) && existsSync(file));
}

it("imports no module of Node, however far down", () => {
  const seen = new Set([join(import.meta.dirname, "editor.tsx")]);
  const ofNode: string[] = [];
  for (const file of seen) {
    for (const [, specifier] of readFileSync(file, "utf8").matchAll(IMPORTS)) {
      if (specifier.startsWith("node:"))
        ofNode.push(`${relative(root, file)}: ${specifier}`);
      const next = specifier.startsWith(".") && fileOf(file, specifier);
      if (next) seen.add(next);
    }
  }
  expect([...seen].map((file) => relative(root, file))).toContain(
    "subgraphs/issueyard/admin.ts",
  );
  expect(seen.has(join(root, "subgraphs/issueyard/closed-browsers.ts"))).toBe(
    false,
  );
  expect(ofNode).toEqual([]);
});
