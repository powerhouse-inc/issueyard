import { expect, it } from "vitest";
import { inTurn } from "./turns.js";

it("sets up the same tables one drive after the other, also after one failed", async () => {
  let running = 0;
  let most = 0;
  const setUp = (fails: boolean) => async () => {
    most = Math.max(most, ++running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    running--;
    if (fails) throw new Error("no room");
  };
  const all = await Promise.allSettled(
    [false, true, false].map((fails) => inTurn("Tables", setUp(fails))),
  );
  expect(all.map(({ status }) => status)).toEqual([
    "fulfilled",
    "rejected",
    "fulfilled",
  ]);
  expect(most).toBe(1);
});
