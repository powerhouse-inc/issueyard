import type { IncomingMessage } from "node:http";
import { expect, it } from "vitest";
import { Lines, MOST_OPEN, MOST_OPEN_EACH, Pace, Places } from "./limits.js";
import { senderOf } from "./route.js";

it("lets so many through in a minute, each name for itself", () => {
  const pace = new Pace(3);
  expect(pace.take("a", 2, 0)).toBe(true);
  // What is refused doesn't count.
  expect(pace.take("a", 2, 0)).toBe(false);
  expect(pace.take("a", 1, 59_999)).toBe(true);
  expect(pace.take("a", 1, 59_999)).toBe(false);
  expect(pace.take("b", 1, 59_999)).toBe(true);
  expect(pace.take("a", 1, 60_000)).toBe(true);
});

it("counts for longer than a minute", () => {
  const pace = new Pace(1, 60_000 * 60);
  expect(pace.take("a", 1, 0)).toBe(true);
  expect(pace.take("a", 1, 60_000)).toBe(false);
  expect(pace.take("a", 1, 60_000 * 60)).toBe(true);
});

it("gives strangers beyond number one count together", () => {
  const pace = new Pace(1);
  for (let n = 0; n < 10_000; n++) pace.take(`s${n}`, 1, 0);
  expect(pace.take("one more", 1, 0)).toBe(true);
  expect(pace.take("and another", 1, 0)).toBe(false);
});

it("has places for few at a time", () => {
  const places = new Places();
  const held = Array.from({ length: MOST_OPEN_EACH }, () => places.take("a")!);
  expect(places.take("a")).toBeUndefined();
  held[0]();
  expect(places.take("a")).toBeDefined();
  for (let n = MOST_OPEN_EACH; n < MOST_OPEN; n++)
    expect(places.take(`b${n}`)).toBeDefined();
  expect(places.take("c")).toBeUndefined();
});

it("does what is of one name in order, also after a failure", async () => {
  const lines = new Lines();
  const seen: number[] = [];
  const work = (n: number, ms: number) =>
    lines.run("a", async () => {
      await new Promise((done) => setTimeout(done, ms));
      seen.push(n);
      if (n === 2) throw new Error("no");
    });
  const all = [work(1, 20), work(2, 5), work(3, 0)];
  await Promise.allSettled(all);
  expect(seen).toEqual([1, 2, 3]);
});

it("goes by the last address a proxy wrote down, and only behind one", () => {
  const from = (remoteAddress: string, forwarded?: string) =>
    senderOf({
      socket: { remoteAddress },
      headers: { "x-forwarded-for": forwarded },
    } as unknown as IncomingMessage);
  expect(from("10.0.0.4", "1.1.1.1, 2.2.2.2")).toBe("2.2.2.2");
  expect(from("::ffff:172.18.0.3", "2.2.2.2")).toBe("2.2.2.2");
  expect(from("9.9.9.9", "2.2.2.2")).toBe("9.9.9.9");
  expect(from("10.0.0.4", "nonsense")).toBe("10.0.0.4");
});
