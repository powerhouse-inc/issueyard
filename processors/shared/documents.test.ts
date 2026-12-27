import { expect, it, vi } from "vitest";
import {
  eachDocument,
  globalOperations,
  recovery,
  type DocumentSource,
} from "./documents.js";

it("follows every page, and finds what a deletion moved past the next one", async () => {
  const ids = ["a", "b", "c", "d"];
  let first = true;
  const source: DocumentSource = {
    find(_, __, paging) {
      const start = Number(paging?.cursor);
      const results = ids
        .slice(start, start + 2)
        .map((id) => ({ header: { id } }));
      if (first) {
        first = false;
        ids.shift();
      }
      return Promise.resolve({
        results,
        nextCursor: start === 0 ? "2" : undefined,
      });
    },
    getOperations(_, __, ___, paging) {
      return Promise.resolve(
        paging?.cursor
          ? { results: [{ index: 1 }] }
          : { results: [{ index: 0 }], nextCursor: "more" },
      );
    },
  };
  const seen = [];
  for await (const doc of eachDocument(source, "issue"))
    seen.push(doc.header.id);
  // "a" was there when its page was read.
  expect(seen).toEqual(["a", "b", "d", "c"]);
  expect((await globalOperations(source, "c")).map((op) => op.index)).toEqual([
    0, 1,
  ]);
});

it("comes back by itself, later each time, until it works", async () => {
  vi.useFakeTimers();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    let runs = 0;
    const { run } = recovery(
      "A pass",
      () => {
        runs += 1;
        return runs < 3 ? Promise.reject(new Error("no")) : Promise.resolve();
      },
      () => true,
    );
    await expect(run()).rejects.toThrow("no");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(runs).toBe(2);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(runs).toBe(2);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(runs).toBe(3);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(runs).toBe(3);
  } finally {
    warn.mockRestore();
    vi.useRealTimers();
  }
});
