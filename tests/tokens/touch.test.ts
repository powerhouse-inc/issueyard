// @vitest-environment happy-dom
import { read } from "./css.js";

it("gives touch controls a 40px target inside the app only", () => {
  const css = read("style.css").replace(/\s+/g, " ");
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css.slice(css.indexOf("@media (pointer: coarse)")));
  const media = sheet.cssRules[0] as CSSMediaRule;
  expect(media.conditionText).toBe("(pointer: coarse)");
  const rules = Array.from(media.cssRules) as CSSStyleRule[];
  const button = rules.find((rule) =>
    rule.selectorText.includes(".iy-app button"),
  );
  expect(button?.style.minWidth).toBe("40px");
  expect(button?.style.minHeight).toBe("40px");
  const close = rules.find((rule) =>
    rule.selectorText.includes("dialog-close"),
  );
  expect(close?.style.opacity).toBe("1");
  const mark = rules.find((rule) => rule.selectorText.endsWith("::before"));
  expect(mark?.selectorText).toContain(".iy-app");
  expect(mark?.selectorText).toContain("checkbox");
  expect(mark?.selectorText).toContain("switch");
  expect(mark?.style.width).toBe("40px");
  expect(mark?.style.height).toBe("40px");
});

it("keeps iOS fields at 16px in the page and its portals, except larger titles", () => {
  const css = read("style.css").replace(/\s+/g, " ");
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(
    css.slice(css.indexOf("@supports (-webkit-touch-callout: none)")),
  );
  const ios = sheet.cssRules[0] as CSSSupportsRule;
  expect(ios.conditionText).toBe("(-webkit-touch-callout: none)");
  const rules = Array.from(ios.cssRules) as CSSStyleRule[];
  const fields = rules.find((rule) => rule.style.fontSize === "16px");
  expect(fields?.style.getPropertyPriority("font-size")).toBe("important");
  expect(read("index.html")).toContain('<body class="iy-host">');
  for (const scope of ["iy-host", "iy-app"]) {
    const box = document.createElement("div");
    box.className = scope;
    box.innerHTML = `
      <input type="search" class="text-sm"><input data-slot="command-input">
      <textarea></textarea><select></select>
      <div contenteditable="true"></div><div contenteditable="plaintext-only"></div>
      <input class="text-lg"><input class="text-xl"><div contenteditable="false"></div>
      <input type="checkbox"><input type="radio"><input type="range">
      <input type="color"><input type="file"><input type="button">
      <button data-slot="select-trigger"></button>`;
    expect(Array.from(box.querySelectorAll(fields!.selectorText))).toEqual(
      Array.from(box.children).slice(0, 6),
    );
  }
  const header = rules.find((rule) => rule.selectorText === ".iy-page-header");
  expect(header?.style.position).toBe("sticky");
  expect(header?.style.top).toMatch(/^0(px)?$/);
  expect(header?.style.backgroundColor).toBe("var(--background)");
  for (const file of [
    "shell/header",
    "screens/issue/attachment-viewer",
    "screens/issue/new-issue-dialog",
  ]) {
    expect(read(`ui/${file}.tsx`)).toContain("iy-page-header");
  }
});
