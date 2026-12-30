// @vitest-environment happy-dom
// The table's cells, its quick-add row and its rows on a phone (06 "Table").
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { dayInWords } from "../../ui/screens/views/issue-bits.js";
import { fixedBase } from "../../ui/screens/views/model/view-state.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { t } from "../../ui/strings/index.js";
import { row, workspace } from "./fixture.js";
import { renderView, stubLayout } from "./harness.js";
import { reactor, resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);
beforeAll(() => stubLayout());
afterEach(() => {
  cleanup();
  resetReactor();
  vi.restoreAllMocks();
});

const TABLE = [
  {
    id: "all",
    label: "All",
    fixedFilters: [],
    base: { ...fixedBase("board"), layout: "table" as const },
  },
];

async function table(data = workspace) {
  const index = new FakeIndexApi();
  index.rows = [row({ id: "one", title: "First", priority: "HIGH" })];
  const { router } = renderView({ index, data, fixed: TABLE });
  await screen.findByTestId("issue-row");
  return { router, row: within(screen.getByTestId("issue-row")) };
}

describe("a cell", () => {
  it("opens its own picker on the current value, not the issue", async () => {
    const { row, router } = await table();
    fireEvent.click(row.getByRole("button", { name: "Priority: High" }));
    const options = await screen.findAllByRole("option");
    expect(options.map((o) => o.textContent).sort()).toEqual([
      "High",
      "Low",
      "Medium",
      "No priority",
      "Urgent",
    ]);
    expect(screen.queryByText(t("views.menu.openPage"))).toBeNull();
    fireEvent.click(options.find((o) => o.textContent === "Urgent")!);
    await waitFor(() =>
      expect(reactor.typesFor("one")).toEqual(["SET_PRIORITY"]),
    );
    expect(router.state.location.search).toEqual({});
  });

  it("says what an empty one is for", async () => {
    const { row } = await table();
    fireEvent.click(
      row.getByRole("button", { name: t("views.cell.set.assignees") }),
    );
    expect((await screen.findAllByRole("option")).length).toBeGreaterThan(0);
  });

  it("only shows its value to a guest", async () => {
    const { row } = await table({ ...workspace, role: "guest" });
    expect(row.getByText("High")).toBeTruthy();
    expect(row.queryAllByRole("button")).toEqual([]);
  });
});

describe("the quick-add row", () => {
  it("is a field only while someone writes in it", async () => {
    await table();
    const name = { name: t("views.table.quickAdd") };
    expect(screen.queryByRole("textbox", name)).toBeNull();
    fireEvent.click(screen.getByRole("button", name));
    const field = screen.getByRole("textbox", name);
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "Half a title" } });
    fireEvent.blur(field);
    expect(screen.getByRole("textbox", name)).toBe(field);
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("textbox", name)).toBeNull();
    fireEvent.click(screen.getByRole("button", name));
    expect(screen.getByRole<HTMLInputElement>("textbox", name).value).toBe("");
  });
});

describe("on a phone", () => {
  it("has no columns, and shows number, priority and people below the title", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({
          matches: /max-width/.test(query),
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }) as unknown as MediaQueryList,
    );
    const { row } = await table();
    expect(screen.queryAllByRole("columnheader")).toEqual([]);
    expect(row.getByText("First")).toBeTruthy();
    expect(row.getByTitle(t("priority.HIGH"))).toBeTruthy();
    expect(row.queryAllByRole("button")).toEqual([]);
    expect(row.queryByRole("checkbox")).toBeNull();
  });
});

it("writes a near day in words, and the year only of a far one", () => {
  const today = "2026-12-30";
  expect(
    [
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-05",
      "2027-09-01",
      "2026-05-01",
    ].map((day) => dayInWords(day, today)),
  ).toEqual([
    "Yesterday",
    "Today",
    "Tomorrow",
    "Jan 5",
    "Sep 1, 2027",
    "May 1, 2026",
  ]);
});
