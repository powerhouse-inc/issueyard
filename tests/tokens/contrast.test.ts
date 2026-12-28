// AC 12-3: the token pairs of 12 §8 criterion 3 meet the APCA targets of
// 12 §1 in both themes.
import type { Declarations } from "./css.js";
import { declarationsOf, read } from "./css.js";
import type { Rgb } from "./color.js";
import { apca, toSrgb } from "./color.js";

function theme(dark: boolean): Declarations {
  const tokens: Declarations = new Map();
  for (const file of ["style.css", "ui/style.css"]) {
    const css = read(file);
    for (const [k, v] of declarationsOf(css, ":root")) tokens.set(k, v);
    if (dark)
      for (const [k, v] of declarationsOf(css, ":root.dark")) tokens.set(k, v);
  }
  return tokens;
}

/** The token behind a Tailwind color name: ours are --iy-*, Connect's aren't. */
const token = (name: string, tokens: Declarations) =>
  tokens.has(`--iy-${name}`) ? `--iy-${name}` : `--${name}`;

// Body text 75, small state text 60, non-text UI 30 (12 §1).
const pairs: [string[], string[], number][] = [
  [
    ["foreground", "muted-foreground"],
    ["background", "card", "popover", "sidebar", "kanban-card"],
    75,
  ],
  [["primary-foreground"], ["primary"], 75],
  [["destructive-text"], ["background", "card", "kanban-card", "overdue"], 60],
  [["warning"], ["background"], 60],
  [["ring"], ["background", "card"], 30],
  [
    ["health-on-track", "health-at-risk", "health-off-track"],
    ["background", "card"],
    30,
  ],
];

const cases = (["light", "dark"] as const).flatMap((name) => {
  const tokens = theme(name === "dark");
  const rgb = (color: string): Rgb =>
    toSrgb(`var(${token(color, tokens)})`, tokens);
  return pairs.flatMap(([texts, backgrounds, target]) =>
    texts.flatMap((text) =>
      backgrounds.map((background) => ({
        name: `${name}: ${text} on ${background}`,
        lc: Math.abs(apca(rgb(text), rgb(background))),
        target,
      })),
    ),
  );
});

describe("APCA (12 §1)", () => {
  it("matches the reference values of the APCA formula", () => {
    expect(apca([0, 0, 0], [1, 1, 1])).toBeCloseTo(106.04, 1);
    expect(apca([0x88 / 255, 0x88 / 255, 0x88 / 255], [1, 1, 1])).toBeCloseTo(
      63.06,
      1,
    );
    expect(apca([1, 1, 1], [0, 0, 0])).toBeCloseTo(-107.88, 1);
  });

  it.each(cases)("$name reaches Lc $target", ({ lc, target }) => {
    expect(lc).toBeGreaterThanOrEqual(target);
  });
});

function contrast(a: Rgb, b: Rgb) {
  const luminance = (rgb: Rgb) => {
    const [r, g, b] = rgb.map((c) =>
      c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const x = luminance(a) + 0.05;
  const y = luminance(b) + 0.05;
  return Math.max(x / y, y / x);
}

const css = read("style.css");
const stock = read("node_modules/@powerhousedao/design-system/theme.css");

describe.each(["light", "dark"])("drive in %s Connect", (name) => {
  const dark = name === "dark";
  const tokens = new Map([
    ...declarationsOf(stock, "@theme"),
    ...declarationsOf(stock, ":root"),
    ...(dark ? declarationsOf(stock, ".dark") : []),
    ...declarationsOf(css, ":root"),
    ...(dark ? declarationsOf(css, ":root.dark") : []),
    ...declarationsOf(css, ".iy-app"),
    ...declarationsOf(
      css,
      dark ? ":root.dark .iy-app" : ":root:not(.dark) .iy-app",
    ),
  ]);
  const rgb = (color: string) => toSrgb(`var(${token(color, tokens)})`, tokens);
  const surfaces = [
    "background",
    "card",
    "field",
    "popover",
    "sidebar",
    "rail",
    "muted",
    "accent",
    "secondary",
    "kanban-column",
    "kanban-column-raised",
    "kanban-card",
    "kanban-card-hover",
    "kanban-card-blocked",
    "kanban-card-blocked-hover",
    "kanban-card-selected",
    "row-blocked",
    "row-blocked-hover",
  ];

  it.each(surfaces)("keeps text and control marks legible on %s", (surface) => {
    const background = rgb(surface);
    for (const text of [
      "foreground",
      "muted-foreground",
      "warning",
      "destructive-text",
    ]) {
      expect(contrast(rgb(text), background), text).toBeGreaterThanOrEqual(4.5);
    }
    for (const mark of [
      "input",
      "ring",
      "priority-none",
      "priority-low",
      "priority-medium",
      "priority-high",
      "priority-urgent",
      "health-on-track",
      "health-at-risk",
      "health-off-track",
    ]) {
      expect(contrast(rgb(mark), background), mark).toBeGreaterThanOrEqual(3);
    }
    // Status hues come from documents. Sample the full circle at the chroma cap and at gray.
    const lightness = tokens.get("--iy-mark-lightness");
    for (let h = 0; h < 360; h += 10) {
      for (const c of [0, 0.15]) {
        const color = toSrgb(`oklch(${lightness} ${c} ${h})`, tokens);
        expect(contrast(color, background)).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it.each([
    ["primary-foreground", "primary"],
    ["primary-foreground", "destructive"],
    ["secondary-foreground", "secondary"],
    ["accent-foreground", "accent"],
    ["sidebar-foreground", "sidebar"],
    ["popover-foreground", "popover"],
    ["card-foreground", "card"],
    ["destructive-text", "overdue"],
  ])("keeps %s readable on %s", (text, fill) => {
    expect(contrast(rgb(text), rgb(fill))).toBeGreaterThanOrEqual(4.5);
  });

  it("separates the board layers and interaction states", () => {
    const card = rgb("kanban-card");
    const column = rgb("kanban-column");
    expect(contrast(card, column)).toBeGreaterThan(1.1);
    expect(contrast(column, rgb("background"))).toBeGreaterThan(1.07);
    expect(contrast(card, rgb("kanban-card-hover"))).toBeGreaterThan(1.1);
    expect(contrast(card, rgb("kanban-card-selected"))).toBeGreaterThan(1.1);
    expect(contrast(rgb("foreground"), rgb("input"))).toBeGreaterThan(1.5);
  });
});

it("applies the drive's field states in both the editor and its portals", () => {
  expect(read("ui/lib/portal.ts")).toContain('box.className = "iy-app"');
  expect(declarationsOf(css, ".iy-app").get("--input")).toBe(
    "var(--iy-field-edge)",
  );
  const fields = css.slice(
    css.indexOf("input:not("),
    css.indexOf('& [data-slot="command-input"]'),
  );
  expect(fields).toContain("textarea");
  expect(fields).toContain('[contenteditable="true"]');
  expect(fields).toContain("border: 1px solid var(--input)");
  expect(fields).toContain("background-color: var(--iy-field)");
  expect(fields).toContain("&:enabled:hover");
  expect(fields).toContain("&::placeholder");
  expect(css).toMatch(
    /:focus-visible[^{]*\{\s*outline: 2px solid var\(--ring\)/,
  );
  expect(css).not.toContain("outline: 1px dashed var(--input)");
  expect(css).toContain("background-color: var(--primary) !important;");
  expect(css).toContain('[data-slot="button"][data-variant="outline"]:enabled');
  expect(css).toContain("@media (forced-colors: active)");
  for (const file of [
    "ui/components/priority-icon.tsx",
    "ui/screens/views/marks.tsx",
  ]) {
    const icon = read(file);
    expect(icon).toContain('fill="none"');
    expect(icon).toContain('stroke="currentColor"');
  }
  expect(read("ui/screens/issue/properties.tsx")).not.toContain(
    'layout === "rows" && !wrap',
  );
  expect(read("ui/screens/issue/comments.tsx")).not.toContain(
    'variant="secondary"',
  );
});
