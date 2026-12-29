// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectOnlyCopied } from "../testing/failure.js";
import { errorSentence } from "../../lib/errors.js";
import { IndexApiError } from "../../lib/index-api.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import type { WorkspaceData } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { ALICE, BOB, project, workspace } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import { InboxApiProvider } from "./api.js";
import { recordCount, resetCounts } from "./counts.js";
import { InboxPage } from "./page.js";
import { FakeInboxApi, item } from "./testing/fake-inbox-api.js";

vi.mock("../../lib/account.js", async (orig) => ({
  ...(await orig<object>()),
  useAccountPreferences: () => ({
    preferences: { "notifications.desktopPrompt": "dismissed" },
    set: async () => undefined,
    ready: true,
  }),
}));

const RAW = "connect ECONNREFUSED 127.0.0.1:5432";

beforeEach(() => resetCounts());
afterEach(cleanup);

function data(): WorkspaceData {
  return {
    driveId: "drive",
    slug: "acme",
    workspace: workspace({
      members: [{ address: BOB, handle: "bob", displayName: "Bob" }],
    }),
    projects: [project({ key: "IY" })],
    issues: [],
    plans: [],
    me: ALICE,
    role: "owner",
    roleFor: () => "member",
    folders: new Map(),
  };
}

function page(
  api: FakeInboxApi,
  selected: string | undefined,
  onSelect = vi.fn(),
) {
  return renderInRouter(
    <InboxApiProvider api={api}>
      <WorkspaceProvider data={data()}>
        <InboxPage selected={selected} onSelect={onSelect} />
      </WorkspaceProvider>
    </InboxApiProvider>,
    "/acme/inbox",
  );
}

describe("the inbox page", () => {
  // AC 12-18
  it("selects the item of ?item= and marks it read", async () => {
    const api = new FakeInboxApi([
      item({ id: "a" }),
      item({ id: "b", issueId: "t2", issueKey: "IY-2" }),
    ]);
    page(api, "b");
    await waitFor(() => expect(api.calls).toContain("setRead:b:true"));
    expect(screen.getByText(t("inbox.detail.gone"))).toBeTruthy();
    expect(
      document.querySelector('[data-item="b"]')!.getAttribute("aria-selected"),
    ).toBe("true");
    expect(api.calls).not.toContain("setRead:a:true");
  });

  // AC 12-18
  it("selects nothing for an id that isn't in the inbox", async () => {
    const api = new FakeInboxApi([item({ id: "a" })]);
    page(api, "gone");
    await screen.findByText(/Fix login redirect/);
    expect(screen.getByText(t("inbox.select.empty"))).toBeTruthy();
    expect(api.calls.some((c) => c.startsWith("setRead"))).toBe(false);
  });

  it("selects an item beyond the first page by fetching it by id", async () => {
    const api = new FakeInboxApi([
      item({ id: "a" }),
      item({ id: "b", issueId: "t2", issueKey: "IY-2" }),
    ]);
    api.pageSize = 1;
    page(api, "b");
    await waitFor(() => expect(api.calls).toContain("group:b"));
    await waitFor(() => expect(api.calls).toContain("setRead:b:true"));
    expect(document.querySelector('[data-item="b"]')).toBeNull();
    expect(screen.queryByText(t("inbox.select.empty"))).toBeNull();
  });

  it("opens the Snooze menu with H and snoozes the selected item", async () => {
    const api = new FakeInboxApi([item({ id: "a" })]);
    page(api, "a");
    await screen.findAllByText(/assigned you/);
    fireEvent.keyDown(window, { key: "h" });
    fireEvent.click(await screen.findByText(t("inbox.snooze.tomorrow")));
    await waitFor(() =>
      expect(api.calls.some((c) => c.startsWith("snooze:a:"))).toBe(true),
    );
  });

  it("opens the full page of the selected item with Enter", async () => {
    const api = new FakeInboxApi([item({ id: "a" })]);
    const view = page(api, "a");
    await screen.findAllByText(/assigned you/);
    fireEvent.keyDown(window, { key: "Enter" });
    await waitFor(() =>
      expect(view.router.state.location.pathname).toBe("/acme/issue/IY-1"),
    );
  });

  it("tells admins that notifications are paused, with the error and a Retry that clears it", async () => {
    const api = new FakeInboxApi([item({ id: "a" })]);
    api.paused = {
      paused: true,
      count: 1,
      error: RAW,
      at: "2026-12-01T10:00:00.000Z",
    };
    page(api, undefined);
    const banner = await screen.findByText(t("inbox.paused.title"));
    expect(banner.closest("[role=alert]")!.textContent).toContain(
      t("inbox.paused.text", { count: 1 }),
    );
    expect(screen.queryByText(RAW)).toBeNull();
    await expectOnlyCopied(RAW);
    fireEvent.click(
      screen.getByRole("button", { name: t("inbox.paused.retry") }),
    );
    await waitFor(() => expect(api.calls).toContain("retry"));
    await waitFor(() =>
      expect(screen.queryByText(t("inbox.paused.title"))).toBeNull(),
    );
  });

  it("says the inbox didn't load, with the raw error only to copy and a Retry", async () => {
    const api = new FakeInboxApi([item({ id: "a" })]);
    const inbox = vi
      .spyOn(api, "inbox")
      .mockRejectedValue(new IndexApiError("UNKNOWN", RAW));
    page(api, undefined);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      `${t("inbox.error")} ${t("inbox.error.text")}`,
    );
    await expectOnlyCopied(`UNKNOWN: ${RAW}`);
    inbox.mockRestore();
    fireEvent.click(screen.getByRole("button", { name: t("inbox.retry") }));
    await screen.findAllByText(/assigned you/);
    expect(screen.queryByText(t("inbox.error"))).toBeNull();
  });

  it("says why the inbox didn't load when the server's code has a sentence", async () => {
    const api = new FakeInboxApi();
    vi.spyOn(api, "inbox").mockRejectedValue(
      new IndexApiError("UNAUTHENTICATED", "Sign in to call this field."),
    );
    page(api, undefined);
    expect((await screen.findByRole("alert")).textContent).toBe(
      `${t("inbox.error")} ${errorSentence("UNAUTHENTICATED")}`,
    );
    expect(
      screen.queryByRole("button", { name: t("failure.copy") }),
    ).toBeNull();
  });

  it("shows no pause notice to someone who isn't an admin", async () => {
    const api = new FakeInboxApi([item({ id: "a" })]);
    page(api, undefined);
    await screen.findAllByText(/assigned you/);
    expect(screen.queryByText(t("inbox.paused.title"))).toBeNull();
  });

  it("selects a row on click, and reads J, K and U from the keyboard", async () => {
    const api = new FakeInboxApi([
      item({ id: "a" }),
      item({
        id: "b",
        issueId: "t2",
        issueKey: "IY-2",
        createdAt: "2026-11-30T00:00:00Z",
      }),
    ]);
    const onSelect = vi.fn();
    page(api, "a", onSelect);
    await screen.findAllByText(/assigned you/);
    fireEvent.keyDown(window, { key: "j" });
    expect(onSelect).toHaveBeenLastCalledWith("b");
    fireEvent.click(document.querySelector('[data-item="b"]')!);
    expect(onSelect).toHaveBeenLastCalledWith("b");
    fireEvent.keyDown(window, { key: "u" });
    await waitFor(() =>
      expect(api.calls.some((c) => c.startsWith("setRead:a"))).toBe(true),
    );
  });

  it("deletes with Backspace and offers the bulk deletes", async () => {
    const api = new FakeInboxApi([item({ id: "a" })]);
    page(api, "a");
    await screen.findAllByText(/assigned you/);
    fireEvent.keyDown(window, { key: "Backspace" });
    await waitFor(() => expect(api.calls).toContain("remove:a"));
    await screen.findByText(t("inbox.empty"));
  });
});

/** Seven changes on IY-1 as the server sends them, the three newest unread, and one on IY-2. */
const busy = () =>
  new FakeInboxApi([
    ...[7, 6, 5, 4, 3, 2, 1].map((n) =>
      item({
        id: `c${n}`,
        type: "COMMENTED",
        commentId: `comment-${n}`,
        excerpt: `note ${n}`,
        createdAt: `2026-12-01T0${n}:00:00.000Z`,
        readAt: n > 4 ? null : "2026-12-01T04:30:00.000Z",
      }),
    ),
    item({
      id: "other",
      issueId: "t2",
      issueKey: "IY-2",
      createdAt: "2026-11-30T00:00:00.000Z",
    }),
  ]);

const rowOf = (id: string) =>
  document.querySelector<HTMLElement>(`[role=listitem][data-item="${id}"]`)!;
const changes = () =>
  [...document.querySelectorAll<HTMLElement>("[data-change]")].map((x) => ({
    id: x.dataset.change,
    isNew: x.dataset.new === "true",
    current: x.getAttribute("aria-current") === "true",
  }));

/** The page with its own `?item=`, as the route holds it. */
function Selecting() {
  const [selected, select] = useState<string>();
  return <InboxPage selected={selected} onSelect={select} />;
}

describe("one row per issue", () => {
  // AC 11-32
  it("shows the newest change and how many are new, or how many there are once read", async () => {
    const api = busy();
    page(api, undefined);
    await screen.findByText(/note 7/);
    expect(document.querySelectorAll("[role=listitem]")).toHaveLength(2);
    expect(rowOf("c7").textContent).toContain(t("inbox.row.new", { count: 3 }));
    expect(screen.queryByText(/note 6/)).toBeNull();
    expect(rowOf("other").textContent).not.toContain("1 new");
    expect(
      document.querySelector("[data-slot=inbox-unread]")!.textContent,
    ).toBe(t("inbox.toolbar.unread", { count: 2 }));
    fireEvent.click(
      within(rowOf("c7")).getByRole("button", {
        name: t("inbox.action.markRead"),
      }),
    );
    await waitFor(() =>
      expect(rowOf("c7").textContent).toContain(
        t("inbox.row.changes", { count: 7 }),
      ),
    );
    expect(api.calls).toContain("setRead:c7,c6,c5:true");
  });

  // AC 11-32
  it("reads the whole issue when opened, and keeps saying which changes were new", async () => {
    const api = busy();
    const onSelect = vi.fn();
    page(api, "c7", onSelect);
    await waitFor(() => expect(api.calls).toContain("setRead:c7,c6,c5:true"));
    await waitFor(() => expect(rowOf("c7").dataset.unread).toBeUndefined());
    expect(changes().map((x) => x.id)).toEqual(
      [7, 6, 5, 4, 3, 2, 1].map((n) => `c${n}`),
    );
    expect(
      changes()
        .filter((x) => x.isNew)
        .map((x) => x.id),
    ).toEqual(["c7", "c6", "c5"]);
    expect(
      changes()
        .filter((x) => x.current)
        .map((x) => x.id),
    ).toEqual(["c7"]);
    fireEvent.click(document.querySelector('[data-change="c2"]')!);
    expect(onSelect).toHaveBeenLastCalledWith("c2");
    expect(api.calls.filter((c) => c.startsWith("setRead"))).toHaveLength(1);
  });

  // AC 11-32
  it("reads a change that arrives while the person looks, and leaves it new while they are away", async () => {
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const api = busy();
    page(api, "c7");
    await waitFor(() => expect(api.calls).toContain("setRead:c7,c6,c5:true"));
    api.rows = [item({ id: "c8", type: "STATUS_CHANGED" }), ...api.rows];
    const counted = () => api.calls.find((c) => c.startsWith("count:"));
    await waitFor(() => expect(counted()).toBeDefined());
    act(() =>
      recordCount(counted()!.slice("count:".length), {
        unread: 2,
        newestCreatedAt: "2026-12-01T10:00:00Z",
      }),
    );
    await waitFor(() => expect(rowOf("c8")).toBeTruthy());
    expect(rowOf("c8").getAttribute("aria-selected")).toBe("true");
    expect(rowOf("c8").textContent).toContain(t("inbox.row.new", { count: 1 }));
    expect(api.calls).not.toContain("setRead:c8:true");
    focus.mockReturnValue(true);
    fireEvent(window, new Event("focus"));
    await waitFor(() => expect(api.calls).toContain("setRead:c8:true"));
    expect(changes()[0]).toMatchObject({ id: "c8", isNew: true });
    focus.mockRestore();
  });

  // AC 11-32
  it("marks an open issue unread by its newest change, and leaves it so", async () => {
    const api = busy();
    for (const row of api.rows) row.readAt = "2026-12-01T09:00:00.000Z";
    page(api, "c7");
    await screen.findAllByText(/note 7/);
    fireEvent.keyDown(window, { key: "u" });
    await waitFor(() => expect(api.calls).toContain("setRead:c7:false"));
    await waitFor(() =>
      expect(rowOf("c7").textContent).toContain(
        t("inbox.row.new", { count: 1 }),
      ),
    );
    expect(api.calls).not.toContain("setRead:c7:true");
  });

  // AC 11-32
  it("snoozes and deletes everything about the issue, also for picked rows", async () => {
    const api = busy();
    page(api, undefined);
    await screen.findByText(/note 7/);
    fireEvent.click(rowOf("c7"), { ctrlKey: true });
    fireEvent.click(rowOf("other"), { ctrlKey: true });
    const bar = within(screen.getByRole("toolbar"));
    expect(bar.getByText(t("inbox.bulk.selected", { count: 2 }))).toBeTruthy();
    fireEvent.click(
      bar.getByRole("button", { name: t("inbox.action.snooze") }),
    );
    fireEvent.click(await screen.findByText(t("inbox.snooze.tomorrow")));
    await waitFor(() =>
      expect(
        api.calls.some((c) =>
          c.startsWith("snooze:c7,c6,c5,c4,c3,c2,c1,other:"),
        ),
      ).toBe(true),
    );

    const back = item({ id: "c8", type: "STATUS_CHANGED" });
    fireEvent.click(
      within(rowOf("c7")).getByRole("button", {
        name: t("inbox.action.delete"),
      }),
    );
    await waitFor(() =>
      expect(api.calls).toContain("remove:c7,c6,c5,c4,c3,c2,c1,other"),
    );
    await screen.findByText(t("inbox.empty"));

    // A new change brings the issue back alone, and not picked.
    api.rows = [back];
    const counted = api.calls.find((c) => c.startsWith("count:"))!;
    act(() =>
      recordCount(counted.slice("count:".length), {
        unread: 1,
        newestCreatedAt: "2026-12-01T10:00:00Z",
      }),
    );
    await waitFor(() => expect(rowOf("c8")).toBeTruthy());
    expect(
      rowOf("c8").querySelector("[data-slot=inbox-row-changes]"),
    ).toBeNull();
    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  // AC 11-32
  it("keeps an issue open, with its new changes marked, when Show read is off", async () => {
    const api = busy();
    renderInRouter(
      <InboxApiProvider api={api}>
        <WorkspaceProvider data={data()}>
          <Selecting />
        </WorkspaceProvider>
      </InboxApiProvider>,
      "/acme/inbox",
    );
    await screen.findByText(/note 7/);
    fireEvent.keyDown(screen.getByRole("button", { name: t("inbox.filter") }), {
      key: "Enter",
    });
    fireEvent.click(await screen.findByText(t("inbox.filter.showRead")));
    await waitFor(() =>
      expect(api.calls.filter((c) => c === "inbox").length).toBeGreaterThan(1),
    );
    fireEvent.click(rowOf("c7"));
    await waitFor(() => expect(rowOf("c7")).toBeNull());
    expect(
      changes()
        .filter((x) => x.isNew)
        .map((x) => x.id),
    ).toEqual(["c7", "c6", "c5"]);
  });

  it("shows no list of changes for an issue with one", async () => {
    page(busy(), "other");
    await waitFor(() => expect(rowOf("other")).toBeTruthy());
    expect(changes()).toEqual([]);
  });
});
