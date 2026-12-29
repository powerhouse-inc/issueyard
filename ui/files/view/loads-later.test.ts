// What shows files is large, so none of it may come with the app itself: it
// loads with the first file that someone opens.
import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

/** What a module loads at once. */
function loads(start: string) {
  const files = new Set<string>();
  const packages = new Set<string>();
  const visit = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    const code = readFileSync(file, "utf-8");
    for (const [, name] of code.matchAll(
      /^(?:import|export)\s(?!type\b)(?:[^;]*?from\s*)?"([^"]+)"/gm,
    )) {
      if (!name.startsWith(".")) {
        packages.add(name);
        continue;
      }
      const base = new URL(name.replace(/\.js$/, ""), `file://${file}`)
        .pathname;
      const path = [`${base}.ts`, `${base}.tsx`, base].find((each) =>
        existsSync(each),
      );
      if (path) visit(path);
    }
  };
  visit(new URL(start, import.meta.url).pathname);
  return { files: [...files], packages: [...packages] };
}

const HEAVY =
  /files\/(readers|smaller)\/|files\/(file-worker|file-reader|pdf|video-frame)\.ts|files\/view\/(stage|drawn|pdf|word|slides|table|archive|text|picture)\.tsx/;

it("comes only when a file is opened", () => {
  const app = loads("../../../editors/workspace-app/editor.tsx");
  const cards = loads("../../screens/issue/attachments.tsx");
  expect(cards.files.length).toBeGreaterThan(20);
  for (const { files, packages } of [app, cards]) {
    expect(files.filter((file) => HEAVY.test(file))).toEqual([]);
    expect(
      packages.filter((name) => /pdfjs|mediabunny|highlight\.js/.test(name)),
    ).toEqual([]);
  }
  // The check itself sees them where they are.
  const { files } = loads("./stage.tsx");
  expect(files.filter((file) => HEAVY.test(file)).length).toBeGreaterThan(5);
});
