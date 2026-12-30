// @vitest-environment happy-dom
// What a view says about changes kept in this browser (06 "Unsaved changes
// stay local"): nothing for a fixed tab's layout, else that only you see them.
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { PHDocument } from "document-model";
import { t } from "../../ui/strings/index.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { ALICE, IY, row } from "./fixture.js";
import { renderView, stubLayout } from "./harness.js";
import { resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

beforeAll(() => stubLayout());
afterEach(() => {
  cleanup();
  resetReactor();
});

const index = () => {
  const api = new FakeIndexApi();
  api.rows = [row()];
  return api;
};
const toTable = async () => {
  await screen.findByTestId("board");
  fireEvent.click(screen.getByRole("radio", { name: t("views.layout.table") }));
  await screen.findByTestId("issue-table");
};

it("says nothing about a fixed tab's layout, and that only you see its other changes", async () => {
  renderView({ index: index() });
  await toTable();
  expect(screen.queryByTestId("edit-bar")).toBeNull();
  expect(screen.queryByTestId("unsaved-dot")).toBeNull();

  fireEvent.click(
    screen.getByRole("button", { name: t("views.toolbar.display") }),
  );
  fireEvent.click(
    await screen.findByRole("switch", { name: t("views.display.archived") }),
  );
  const bar = within(await screen.findByTestId("edit-bar"));
  expect(bar.getByText(t("views.edit.local"))).toBeTruthy();
  expect(bar.getByText(t("views.edit.saveAs"))).toBeTruthy();
  expect(screen.getByTestId("unsaved-dot")).toBeTruthy();

  fireEvent.click(bar.getByText(t("views.edit.reset")));
  await waitFor(() => expect(screen.queryByTestId("edit-bar")).toBeNull());
  expect(screen.queryByTestId("unsaved-dot")).toBeNull();
});

it("shows a saved view's layout change as unsaved", async () => {
  const view = {
    header: { id: "v-layout" },
    state: {
      global: {
        name: "Bugs",
        icon: null,
        scope: { kind: "PROJECT", projectId: IY.id },
        private: false,
        ownerAddress: ALICE,
        position: 1,
        layout: "BOARD",
        filters: JSON.stringify({ version: 1, match: "all", conditions: [] }),
        display: "{}",
      },
    },
    operations: { global: [] },
  } as unknown as PHDocument;
  renderView({ index: index(), views: [view], savedViewId: "v-layout" });
  await toTable();
  const bar = within(await screen.findByTestId("edit-bar"));
  expect(bar.getByText(t("views.edit.unsaved"))).toBeTruthy();
  expect(bar.getByText(t("views.edit.save"))).toBeTruthy();
  expect(bar.getByText(t("views.edit.discard"))).toBeTruthy();
});
