// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { noteAskedPage } from "./asked-page.js";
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

  it("opens the page a link asked for when the drive was opened again without it", () => {
    window.history.replaceState(
      null,
      "",
      "/d/web-team?a=1#/web-team/issue/WEB-1",
    );
    noteAskedPage();
    window.history.replaceState(null, "", "/d/web-team?a=1");
    open = hashHistory();
    expect(open.location.pathname).toBe("/web-team/issue/WEB-1");
    expect(window.location.search).toBe("?a=1");
    // Once: whoever comes back to the drive later starts at its start.
    open.destroy();
    window.history.replaceState(null, "", "/d/web-team");
    open = hashHistory();
    expect(open.location.pathname).toBe("/");
  });

  it("leaves another drive and a page chosen since alone", () => {
    window.history.replaceState(null, "", "/d/web-team#/web-team/issue/WEB-1");
    noteAskedPage();
    window.history.replaceState(null, "", "/d/sales");
    open = hashHistory();
    expect(open.location.pathname).toBe("/");
    open.destroy();
    window.history.replaceState(null, "", "/d/web-team#/web-team/issue/WEB-1");
    noteAskedPage();
    window.history.replaceState(null, "", "/d/web-team#/web-team/inbox");
    open = hashHistory();
    expect(open.location.pathname).toBe("/web-team/inbox");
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
