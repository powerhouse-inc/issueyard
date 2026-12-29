import { existsSync, readFileSync } from "node:fs";

/** What the module at `start` loads: at once, or also what it may load later. */
export function reached(
  start: string,
  later: boolean,
): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const visit = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    const code = readFileSync(file, "utf-8");
    const names = [
      ...code.matchAll(
        /^(?:import|export)\s(?!type\b)[^;]*?from\s*"([^"]+)"/gm,
      ),
      ...(later ? code.matchAll(/(?<!`)\bimport\("([^"]+)"\)/g) : []),
    ].map(([, name]) => name);
    for (const name of names) {
      if (!name.startsWith(".")) {
        packages.add(name);
        continue;
      }
      const base = new URL(name.replace(/\.js$/, ""), `file://${file}`)
        .pathname;
      const path = [`${base}.ts`, `${base}.tsx`].find((each) =>
        existsSync(each),
      );
      if (path) visit(path);
    }
  };
  visit(start);
  return { files, packages };
}
