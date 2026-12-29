// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { t } from "../../strings/index.js";
import { resetUploads } from "../issue/uploads.js";
import { AttachmentBoxStates, BOX_STATES } from "./attachment-box-states.js";

afterEach(() => {
  cleanup();
  resetUploads();
});

const state = (name: string) => within(screen.getByRole("region", { name }));

it("shows every state of the box that takes files", () => {
  render(<AttachmentBoxStates />);
  const five = state("Five files");
  expect(five.getAllByRole("listitem")).toHaveLength(5);
  expect(five.getByText(t("uploads.upOf", { up: 2, count: 6 }))).toBeTruthy();
  expect(five.getByText("4.2 MB → 410 KB")).toBeTruthy();
  expect(
    five.getByText("Making it smaller, 35%, about 1 minute left"),
  ).toBeTruthy();
  expect(five.getAllByText(t("uploads.waits"))).toHaveLength(2);
  const failed = state("A failure");
  // What is too large won't get smaller by trying again.
  expect(failed.getAllByText(t("uploads.again"))).toHaveLength(1);
  expect(state("Asks first").getByText(t("uploads.asks.anyway"))).toBeTruthy();
  expect(state("No room").getByRole("alert").textContent).toContain("a.png");
  expect(
    state("Offline").getByText(t("issue.attachment.offline")),
  ).toBeTruthy();
});

it("shows the drop area in each box that takes files, while they are over the window", async () => {
  render(<AttachmentBoxStates isDragging />);
  const areas = await screen.findAllByText(t("uploads.drop"));
  expect(areas).toHaveLength(Object.keys(BOX_STATES).length);
});
