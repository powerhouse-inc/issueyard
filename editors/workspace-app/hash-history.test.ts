// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { hashHistory } from "./hash-history.js";

let open: ReturnType<typeof hashHistory> | undefined;
afterEach(() => open?.destroy());

describe("the app's place after the #", () => {
  it("follows the # of its drive", () => {
    window.history.replaceState(null, "", "/d/web-team#/web-team/WEB");
    open = hashHistory();
    expect(open.location.pathname).toBe("/web-team/WEB");
    open.push("/web-team/inbox");
    open.flush();
    expect(open.location.pathname).toBe("/web-team/inbox");
    expect(window.location.href).toContain("/d/web-team#/web-team/inbox");
  });

  it("stays where it is when Connect moves to another drive", () => {
    window.history.replaceState(null, "", "/d/web-team");
    open = hashHistory();
    expect(open.location.pathname).toBe("/");
    open.push("/web-team/inbox");
    open.flush();
    const seen: string[] = [];
    open.subscribe(({ location }) => seen.push(location.pathname));
    window.history.pushState(null, "", "/d/calendar");
    window.history.pushState(null, "", "/d/sales#overview");
    expect(open.location.pathname).toBe("/web-team/inbox");
    expect(seen.every((path) => path === "/web-team/inbox")).toBe(true);
  });
});
