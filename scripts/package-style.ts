// Compiles the package's stylesheet again after `ph build`, so that its
// classes win inside the app and do nothing outside it.
//
// `ph build` puts every class in the `external-packages` layer. Connect ranks
// its own `utilities` layer above that one, and has a class like `.hidden`
// without the variants we pair it with, so in a stock Connect `hidden md:flex`
// stayed hidden: the sidebar was gone. Classes of the same name from other
// packages compete in our own layer too, by load order.
//
// Here the same entry compiles with every class `!important`, which beats a
// layer above, and nested in `.iy-app`, the box around the app and around
// its menus and dialogs (editors/workspace-app/editor.tsx, ui/lib/portal.ts),
// so that Connect and the other packages keep their own look.
// `node scripts/package-style.ts`
import {
  localPackageNames,
  packageStyleEntry,
  packageStylesheet,
} from "@powerhousedao/shared/clis/package-style";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BROWSER_BUILD = "./dist/browser";
const UTILITIES = '@import "tailwindcss/utilities.css" source(none);';

/** `ph build`'s Tailwind entry, with the classes important and in `.iy-app`. */
export function appStyleEntry(style: string, localPackages: string[]): string {
  const entry = packageStyleEntry(style, {
    browserDir: BROWSER_BUILD,
    localPackages,
  });
  if (!entry.includes(UTILITIES))
    throw new Error(
      `ph build's stylesheet entry no longer has ${UTILITIES} Compare packageStyleEntry in @powerhousedao/shared/clis/package-style.`,
    );
  // `@media important` is what Tailwind makes of an import's `important`.
  return entry.replace(
    UTILITIES,
    ".iy-app { @media important { @tailwind utilities source(none); } }",
  );
}

export function buildAppStyle(): void {
  if (!existsSync(path.join(root, BROWSER_BUILD)))
    throw new Error("dist/browser is missing. Run `ph-cli build` first.");
  const tailwind = spawnSync(
    path.join(root, "node_modules", ".bin", "tailwindcss"),
    ["--input", "-", "--minify"],
    {
      cwd: root,
      input: appStyleEntry(
        readFileSync(path.join(root, "style.css"), "utf8"),
        localPackageNames(root),
      ),
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      // The command is a .cmd file on Windows.
      shell: process.platform === "win32",
    },
  );
  if (tailwind.status !== 0)
    throw new Error(
      `tailwindcss exited ${tailwind.status ?? tailwind.error}:\n${tailwind.stderr}`,
    );
  writeFileSync(
    path.join(root, "dist", "style.css"),
    packageStylesheet(tailwind.stdout),
  );
}

if (import.meta.main) buildAppStyle();
