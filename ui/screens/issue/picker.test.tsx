// @vitest-environment happy-dom
// 05 "Editing": a menu opens on what is chosen, so Enter changes nothing.
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { Picker } from "./picker.js";

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(cleanup);

const items = ["Urgent", "High", "Low"].map((label) => ({
  value: label.toUpperCase(),
  label,
}));

async function enterOn(props: { selected: string[]; multiple?: boolean }) {
  const onPick = vi.fn();
  render(
    <Picker
      label="Priority"
      items={items}
      onPick={onPick}
      trigger={<button type="button">Priority</button>}
      {...props}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Priority" }));
  await screen.findByRole("combobox");
  await userEvent.keyboard("{Enter}");
  return onPick;
}

it("opens on the value there is", async () => {
  expect(await enterOn({ selected: ["HIGH"] })).toHaveBeenCalledWith("HIGH");
});

it("opens on the first one where a pick would take the value away", async () => {
  const onPick = await enterOn({ selected: ["HIGH"], multiple: true });
  expect(onPick).toHaveBeenCalledWith("URGENT");
});
