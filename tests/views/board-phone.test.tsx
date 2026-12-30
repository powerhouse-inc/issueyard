// @vitest-environment happy-dom
// The board and the bar above it on a phone (06 "Board", "View toolbar"):
// the column it opens on, the row of columns, and the layouts in a menu.
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { t } from "../../ui/strings/index.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { fixedBase } from "../../ui/screens/views/model/view-state.js";
import {
  ViewScreen,
  type FixedView,
} from "../../ui/screens/views/view-screen.js";
import { IY, row } from "./fixture.js";
import { renderView, stubLayout } from "./harness.js";
import { resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

const COLUMN = 342;
const STRIP = 40;
const GAP = 12;

/** Lays the board's columns side by side, which happy-dom doesn't. */
function stubColumns() {
  const rect = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function () {
    const board = this.closest<HTMLElement>("[data-testid=board]");
    if (!board || !this.matches("[data-testid=board-column]"))
      return rect.call(this);
    let x = -board.scrollLeft;
    for (const column of board.querySelectorAll("[data-testid=board-column]")) {
      const width = column.matches("section") ? COLUMN : STRIP;
      if (column === this) return DOMRect.fromRect({ x, width, height: 600 });
      x += width + GAP;
    }
    throw new Error("The column isn't on its board");
  };
}

beforeAll(() => {
  stubLayout();
  stubColumns();
});
beforeEach(() => {
  const real = window.matchMedia.bind(window);
  // 390 px wide, with reduced motion, so that a scroll arrives at once.
  vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    real(
      /max-width|reduced-motion/.test(query) ? "(min-width: 0px)" : "not all",
    ),
  );
});
afterEach(() => {
  cleanup();
  resetReactor();
  vi.restoreAllMocks();
});

/** A tab of its own for each test: the board remembers its column by view. */
const tab = (id: string): FixedView => ({
  id,
  label: id,
  base: fixedBase("board"),
  fixedFilters: [],
});
const todo = () => row({ statusId: "iy-todo", statusCategory: "UNSTARTED" });
const review = () => row({ statusId: "iy-review", statusCategory: "STARTED" });

const columns = () =>
  within(screen.getByRole("group", { name: t("views.board.columns") }));
const marked = () =>
  columns()
    .getAllByRole("button")
    .filter((b) => b.hasAttribute("aria-current"))
    .map((b) => b.textContent);
const swipeTo = (index: number) => {
  const board = screen.getByTestId("board");
  fireEvent.pointerDown(board, { pointerType: "touch" });
  board.scrollLeft = index * (COLUMN + GAP);
  fireEvent.scroll(board);
};

describe("the board on a phone", () => {
  it("opens on the first column with work in progress and names every column with its count", async () => {
    const index = new FakeIndexApi();
    index.rows = [todo(), todo(), review()];
    renderView({ index, fixed: [tab("started")] });
    await waitFor(() => expect(marked()).toEqual(["In Review1"]));
    expect(
      columns()
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual([
      "Backlog0",
      "Todo2",
      "In Progress0",
      "In Review1",
      "Done0",
      "Canceled0",
    ]);
    expect(screen.getByTestId("board").scrollLeft).toBe(3 * (COLUMN + GAP));
  });

  it("marks the column someone swipes to, stays there when issues change, and shows it again on the way back", async () => {
    const index = new FakeIndexApi();
    index.rows = [todo()];
    const first = renderView({ index, fixed: [tab("swiped")] });
    await waitFor(() => expect(marked()).toEqual(["Todo1"]));
    swipeTo(4);
    await waitFor(() => expect(marked()).toEqual(["Done0"]));
    index.rows = [...index.rows, review()];
    act(() => index.push({ changes: [{}], reset: true, cursor: "1" } as never));
    await columns().findByRole("button", { name: /In Review\s*1/ });
    expect(marked()).toEqual(["Done0"]);
    first.unmount();
    renderView({ index, fixed: [tab("swiped")] });
    await waitFor(() => expect(marked()).toEqual(["Done0"]));
  });

  it("opens a folded column that is tapped in the row", async () => {
    const index = new FakeIndexApi();
    index.rows = [todo()];
    renderView({ index, fixed: [tab("folded")] });
    await waitFor(() => expect(marked()).toEqual(["Todo1"]));
    expect(screen.queryByRole("region", { name: "Canceled" })).toBeNull();
    fireEvent.click(columns().getByRole("button", { name: /Canceled/ }));
    expect(screen.getByRole("region", { name: "Canceled" })).toBeTruthy();
    await waitFor(() => expect(marked()).toEqual(["Canceled0"]));
    expect(screen.getByTestId("board").scrollLeft).toBe(5 * (COLUMN + GAP));
  });

  it("waits for the next view's own counts before it opens on a column", async () => {
    const index = new FakeIndexApi();
    index.rows = [todo(), review()];
    const tabs = [tab("one"), tab("two")];
    function Tabs() {
      const [active, setActive] = useState("one");
      return (
        <ViewScreen
          scope={{ kind: "project", projectId: IY.id }}
          tabScope={{ kind: "project", projectId: IY.id }}
          fixed={tabs}
          activeFixed={active}
          onSelectFixed={setActive}
          savedViewId={null}
          onOpenView={() => undefined}
        />
      );
    }
    renderView({ index, screen: <Tabs /> });
    await waitFor(() => expect(marked()).toEqual(["In Review1"]));
    index.rows = [todo()];
    fireEvent.click(screen.getByRole("button", { name: "two" }));
    await waitFor(() => expect(marked()).toEqual(["Todo1"]));
  });
});

it("offers the layouts by name in a menu, with the current one marked", async () => {
  const index = new FakeIndexApi();
  index.rows = [todo()];
  renderView({ index, fixed: [tab("layouts")] });
  const button = await screen.findByRole("button", {
    name: t("views.toolbar.layoutNow", { layout: t("views.layout.board") }),
  });
  fireEvent.keyDown(button, { key: "Enter" });
  const items = await screen.findAllByRole("menuitemradio");
  expect(
    items.map((i) => [i.textContent, i.getAttribute("aria-checked")]),
  ).toEqual([
    [t("views.layout.board"), "true"],
    [t("views.layout.table"), "false"],
    [t("views.layout.timeline"), "false"],
    [t("views.layout.calendar"), "false"],
  ]);
  fireEvent.click(items[1]);
  expect(await screen.findByTestId("issue-table")).toBeTruthy();
});
