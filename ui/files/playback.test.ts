import { expect, it, vi } from "vitest";
import { playing, requestPlay, stopped } from "./playback.js";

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
