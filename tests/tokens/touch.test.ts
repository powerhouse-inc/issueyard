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
