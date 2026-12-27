import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { makeRepo } from "./fixture.ts";

type Runtime = { name: string; version: string; onFail: string };
type Manifest = {
  packageManager: string;
  engines: { node: string };
  devEngines: { runtime: Runtime };
  scripts: { prepare: string };
};

const manifest = JSON.parse(readFileSync("package.json", "utf8")) as Manifest;
const { runtime } = manifest.devEngines;
const bun = execFileSync("bun", ["--version"], { encoding: "utf8" }).trim();

let cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups) cleanup();
  cleanups = [];
});

/** `bun install` in a project with this one's `prepare` script and these pins. */
function install(pins: { node?: string; bun?: string }): {
  status: number | null;
  output: string;
} {
  const made = makeRepo({
    "package.json": JSON.stringify({
      name: "toolchain-probe",
      version: "0.0.0",
      private: true,
      packageManager: `bun@${pins.bun ?? bun}`,
      devEngines: {
        runtime: { ...runtime, version: pins.node ?? runtime.version },
      },
      scripts: { prepare: manifest.scripts.prepare },
    }),
    "scripts/check-toolchain.mjs": readFileSync(
      "scripts/check-toolchain.mjs",
      "utf8",
    ),
  });
  cleanups.push(made.cleanup);
  const run = spawnSync("bun", ["install"], {
    cwd: made.root,
    encoding: "utf8",
  });
  return { status: run.status, output: run.stdout + run.stderr };
}

describe("toolchain pins", () => {
  // AC 17-1
  it("fails bun install on a Node major the runtime range leaves out", () => {
    expect(runtime).toEqual({ name: "node", version: ">=24", onFail: "error" });
    expect(manifest.engines.node).toBe(runtime.version);
    expect(readFileSync(".node-version", "utf8").trim()).toBe("24");

    const nextMajor = Number(process.versions.node.split(".")[0]) + 1;
    const refused = install({ node: `>=${nextMajor}` });
    expect(refused.status).not.toBe(0);
    expect(refused.output).toContain(`requires Node.js >=${nextMajor}`);

    expect(install({}).status).toBe(0);
  });

  // AC 17-1
  it("fails bun install on a Bun older than packageManager names", () => {
    expect(manifest.packageManager).toMatch(/^bun@\d+\.\d+\.\d+$/);
    const [major, minor, patch] = bun.split(".").map(Number);
    const next = `${major}.${minor}.${patch + 1}`;
    const refused = install({ bun: next });
    expect(refused.status).not.toBe(0);
    expect(refused.output).toContain(`requires Bun ${next} or later`);

    const pinned = manifest.packageManager.replace("bun@", "");
    expect(install({ bun: pinned }).status).toBe(0);
  });
});
