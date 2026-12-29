import { expect, it, vi } from "vitest";
import { fileUrl } from "./files.js";
import { playing, requestPlay, stopped, passVideo } from "./playback.js";

it("pauses the previous sound or video, ignoring late events", () => {
  const audio = { paused: false, pause: vi.fn() };
  const first = { paused: false, pause: vi.fn() };
  const second = { paused: false, pause: vi.fn() };
  playing(audio);
  playing(first);
  stopped(audio);
  playing(first);
  expect(audio.pause).toHaveBeenCalledOnce();
  expect(first.pause).not.toHaveBeenCalled();
  playing(second);
  expect(first.pause).toHaveBeenCalledOnce();
  first.paused = true;
  playing(first);
  expect(second.pause).not.toHaveBeenCalled();
  second.paused = true;
  stopped(second);
});

it("hands the position and sound back without resuming in chat", () => {
  const small = { currentTime: 12.25, muted: true, pause: vi.fn() };
  const large = { currentTime: 0, muted: false, pause: vi.fn() };
  passVideo(small, large);
  expect(small.pause).toHaveBeenCalledOnce();
  expect(large).toMatchObject({ currentTime: 12.25, muted: true });
  large.currentTime = 47;
  large.muted = false;
  passVideo(large, small);
  expect(large.pause).toHaveBeenCalledOnce();
  expect(small).toMatchObject({ currentTime: 47, muted: false });
});

it("shares progress and aborts only when both views stop, allowing immediate retry", async () => {
  const first = new AbortController();
  const second = new AbortController();
  const progress = vi.fn();
  const abort = vi.fn();
  const load = vi.fn(
    (signal?: AbortSignal, report?: (p: number) => void) =>
      new Promise<Blob>((_, reject) => {
        report?.(35);
        signal?.addEventListener("abort", () => {
          abort();
          reject(signal.reason);
        });
      }),
  );
  const a = fileUrl("movie", load, undefined, {
    signal: first.signal,
    progress: vi.fn(),
  });
  const b = fileUrl("movie", load, undefined, {
    signal: second.signal,
    progress,
  });
  expect(a).toBe(b);
  expect(load).toHaveBeenCalledOnce();
  expect(progress).toHaveBeenCalledWith(35);
  first.abort();
  expect(abort).not.toHaveBeenCalled();
  second.abort();
  expect(abort).toHaveBeenCalledOnce();
  const retry = fileUrl(
    "movie",
    async () => new Blob(),
    () => "new",
  );
  await expect(a).rejects.toMatchObject({ name: "AbortError" });
  expect(fileUrl("movie", load)).toBe(retry);
  await expect(retry).resolves.toBe("new");
});

it("doesn't let an earlier download interrupt a later choice", () => {
  const first = requestPlay();
  const next = requestPlay();
  expect(first()).toBe(false);
  expect(next()).toBe(true);
  const audio = { paused: false, pause: vi.fn() };
  playing(audio);
  expect(next()).toBe(false);
  audio.paused = true;
  stopped(audio);
});
