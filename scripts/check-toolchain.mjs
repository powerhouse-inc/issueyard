// The `prepare` script: every `bun install` in a checkout runs it, and fails
// when it fails. Bun reads neither `devEngines` nor `packageManager`
// (docs/specs/17-engineering-conventions.md, "Toolchain"), so this holds
// Node.js to the one and Bun to the other. Plain JavaScript: the Node.js it
// refuses is too old for anything else.
import { readFileSync } from "node:fs";

const manifest = JSON.parse(readFileSync("package.json", "utf8"));

/** Whether version `a` is `b` or later. A missing part of `b` counts as 0. */
function atLeast(a, b) {
  const [left, right] = [a, b].map((v) =>
    v.split("-")[0].split(".").map(Number),
  );
  for (let i = 0; i < 3; i++) {
    const difference = (left[i] || 0) - (right[i] || 0);
    if (difference !== 0) return difference > 0;
  }
  return true;
}

const problems = [];
const node = manifest.devEngines.runtime.version;
if (!atLeast(process.versions.node, node.replace(/^>=/, "")))
  problems.push(
    `This project requires Node.js ${node}, and this is ${process.versions.node}.`,
  );

// Only when Bun runs this: `npm publish` runs `prepare` as well.
const bun = /^bun\/(\S+)/.exec(process.env.npm_config_user_agent || "");
const wanted = manifest.packageManager.replace(/^bun@/, "");
if (bun && !atLeast(bun[1], wanted))
  problems.push(
    `This project requires Bun ${wanted} or later, and this is ${bun[1]}. Run \`bun upgrade\`.`,
  );

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
