import { describe, expect, it } from "vitest";
import { showsView } from "./command-palette.js";

describe("the layout commands", () => {
  it.each(["/acme/my", "/acme/all", "/acme/IY", "/acme/IY/view/v1"])(
    "are offered on %s, a list of issues",
    (path) => expect(showsView(path)).toBe(true),
  );

  it.each([
    "/",
    "/acme/inbox",
    "/acme/settings/general",
    "/acme/IY/settings/labels",
    "/acme/IY/cycles/c1",
    "/acme/issue/IY-1",
    "/acme/dashboards/overview",
  ])("aren't on %s, which has no layouts", (path) =>
    expect(showsView(path)).toBe(false),
  );
});
