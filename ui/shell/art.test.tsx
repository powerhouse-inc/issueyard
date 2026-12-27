// @vitest-environment happy-dom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Scenery, Spot } from "./art.js";

afterEach(cleanup);

it("shows a spot in both themes, and another one after a change", async () => {
  const { container, rerender } = render(<Spot name="done" size="lg" />);
  const shown = () =>
    [...container.querySelectorAll("img")].map((image) => image.src);
  await waitFor(() => {
    expect(shown()[0]).toContain("spot-done-light");
    expect(shown()[1]).toContain("spot-done-dark");
  });
  rerender(<Spot name="lost" size="lg" />);
  await waitFor(() => expect(shown()[0]).toContain("spot-lost-light"));
});

it("shows the wallpaper in both sizes", async () => {
  const { container } = render(<Scenery />);
  const image = container.querySelector("img");
  await waitFor(() => expect(image?.srcset).toContain("wall-light-2560"));
  expect(image?.src).toContain("wall-light-1280");
});
