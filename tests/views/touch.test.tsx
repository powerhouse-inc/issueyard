// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { t } from "../../ui/strings/index.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { row } from "./fixture.js";
import { renderView, stubLayout } from "./harness.js";
import { resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);
beforeAll(() => stubLayout());
afterEach(() => {
  cleanup();
  resetReactor();
  vi.restoreAllMocks();
});

it("wraps the toolbar and exposes board and table controls without hover", async () => {
  // A small tablet: touch and a narrow bar, but not a phone's own rows.
  const yes = window.matchMedia("(min-width: 0px)");
  const no = window.matchMedia("(max-width: 0px)");
  vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    query === "(max-width: 639px)" ? no : yes,
  );
  const index = new FakeIndexApi();
  index.rows = [row({ title: "First" })];
  renderView({ index });
  await screen.findByRole("button", { name: /First/ });
  expect(
    document
      .querySelector("[data-updated]")
      ?.classList.contains("text-muted-foreground"),
  ).toBe(true);
  const menu = screen.getAllByRole("button", {
    name: t("views.board.columnMenu"),
  })[0];
  expect(menu.parentElement?.className).toContain("hover:hover");
  const layout = screen.getByRole("button", {
    name: t("views.toolbar.layoutNow", { layout: t("views.layout.board") }),
  });
  expect(layout.closest(".max-md\\:flex-wrap")).not.toBeNull();
  fireEvent.keyDown(layout, { key: "Enter" });
  fireEvent.click(
    await screen.findByRole("menuitemradio", { name: t("views.layout.table") }),
  );
  const table = await screen.findByTestId("issue-table");
  expect(
    table.querySelector<HTMLElement>("[role=row]")?.style.gridTemplateColumns,
  ).toMatch(/^40px/);
  expect((await screen.findByRole("checkbox")).className).toContain(
    "hover:hover",
  );
});
