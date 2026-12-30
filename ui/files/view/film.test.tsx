// @vitest-environment happy-dom
// A video plays from an address on the server while it loads, and as before
// from all of its bytes where the server has no such address.
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetBytes } from "./bytes.js";

const downloadBlob = vi.hoisted(() => vi.fn());
vi.mock("@powerhousedao/reactor-browser", async (orig) => ({
  ...(await orig<object>()),
  ambientRenownTokenProvider: () => Promise.resolve("a-token"),
  useAttachments: () => client,
  useDefaultDrivesUrl: () => "https://home.example/d/x",
}));
const client = { downloadBlob };
const frame = vi.hoisted(() => vi.fn());
vi.mock("../video-frame.js", () => ({ videoFrame: frame }));

const { useStill } = await import("./use-file.js");
const { usePlayable } = await import("./use-film.js");

const MB = 1024 * 1024;
const SIZE = 30 * MB;
let run = 0;
const film = (sizeBytes = SIZE, name = "clip.mp4") => ({
  ref: `attachment://v1:${++run}`,
  name,
  mimeType: "video/mp4",
  sizeBytes,
});

/** The passes the server knows; a new start knows none of the old. */
let passes: string[];
let given = 0;
let hasRoute: boolean;
const asked: { url: string; init?: RequestInit }[] = [];
const rangeOf = (init?: RequestInit) =>
  (init?.headers as { range?: string } | undefined)?.range;
const answer = (url: string, init?: RequestInit): Response => {
  asked.push({ url, init });
  if (!hasRoute) return new Response(null, { status: 404 });
  if (init?.method === "POST") {
    passes.push(`p${++given}`);
    return Response.json({ pass: passes.at(-1) });
  }
  const pass = new URL(url).searchParams.get("pass") ?? "";
  const range = /^bytes=(\d+)-(\d+)$/.exec(rangeOf(init) ?? "");
  if (!passes.includes(pass) || !range)
    return new Response(null, { status: 404 });
  const [start, end] = [Number(range[1]), Number(range[2])];
  return new Response(new Uint8Array(end - start + 1), {
    status: 206,
    headers: { "content-range": `bytes ${start}-${end}/${SIZE}` },
  });
};

beforeEach(() => {
  passes = [];
  hasRoute = true;
  asked.length = 0;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
    answer(url, init),
  );
  downloadBlob
    .mockReset()
    .mockImplementation(async () => ({ blob: new Blob(["all of it"]) }));
  frame.mockReset().mockImplementation(async (size, read) => {
    await read(0, 1000);
    await read(size - 1000, size);
    return { url: "data:still", seconds: 60 };
  });
});
afterEach(() => {
  cleanup();
  forgetBytes();
  vi.unstubAllGlobals();
});

const playable = (file: ReturnType<typeof film>) =>
  renderHook(() => usePlayable("doc 1", file, true)).result;
const player = (currentTime: number, code: number) =>
  ({ currentTime, error: { code } }) as HTMLMediaElement;

it("plays from an address with a pass, and never puts the sign-in into it", async () => {
  const file = film();
  const result = playable(file);
  await waitFor(() => expect(result.current.url).toBeTruthy());
  expect(result.current.url).toBe(
    `https://home.example/api/@powerhousedao/issueyard/films/watch?pass=${passes[0]}`,
  );
  expect(asked[0].url).toContain(`/films/${run}/pass?documentId=doc%201`);
  expect(asked[0].init?.headers).toEqual({ authorization: "Bearer a-token" });
  expect(downloadBlob).not.toHaveBeenCalled();
});

it("loads all of it where the server has no such address, and a sound always", async () => {
  hasRoute = false;
  const old = playable(film());
  await waitFor(() => expect(old.current.url).toMatch(/^blob:/));
  hasRoute = true;
  asked.length = 0;
  const sound = playable(film(1000, "song.mp3"));
  await waitFor(() => expect(sound.current.url).toMatch(/^blob:/));
  expect(asked).toEqual([]);
});

it("goes on where it was with a new pass, and with all of it when that one fails too", async () => {
  const result = playable(film());
  await waitFor(() => expect(result.current.url).toBeTruthy());
  const before = result.current.url;
  passes = [];
  let goesOn = await act(() => result.current.retry(player(42, 4)));
  expect(goesOn).toBe(true);
  expect(result.current.url).toContain("films/watch?pass=");
  expect(result.current.url).not.toBe(before);
  const next = { currentTime: 0 } as HTMLMediaElement;
  result.current.resume(next);
  expect(next.currentTime).toBe(42);

  passes = [];
  goesOn = await act(() => result.current.retry(player(43, 4)));
  expect(goesOn).toBe(true);
  await waitFor(() => expect(result.current.url).toMatch(/^blob:/));
});

it("says so when the film is there and this browser can't play it", async () => {
  const result = playable(film());
  await waitFor(() => expect(result.current.url).toBeTruthy());
  expect(await act(() => result.current.retry(player(0, 4)))).toBe(false);
});

it("takes the still of a large film from pieces, also after a new start of the server", async () => {
  const file = film();
  const { result } = renderHook(() => useStill("doc 1", file, true));
  await waitFor(() => expect(result.current.still).toBeTruthy());
  expect(asked.map(({ init }) => rangeOf(init)).filter(Boolean)).toEqual([
    "bytes=0-999",
    `bytes=${SIZE - 1000}-${SIZE - 1}`,
  ]);
  frame.mockImplementationOnce(async (_, read) => {
    passes = [];
    await read(0, 1000);
    return { url: "data:later", seconds: 5 };
  });
  const later = film();
  const again = renderHook(() => useStill("doc 1", later, true)).result;
  await waitFor(() => expect(again.current.still?.seconds).toBe(5));
  expect(downloadBlob).not.toHaveBeenCalled();
});

it("takes it from the whole film without pieces, unless that is over 20 MB", async () => {
  hasRoute = false;
  const small = film(2 * MB);
  const one = renderHook(() => useStill("doc 1", small, true)).result;
  await waitFor(() => expect(one.current.still).toBeTruthy());
  expect(downloadBlob).toHaveBeenCalledOnce();
  const large = film();
  const two = renderHook(() => useStill("doc 1", large, true)).result;
  await waitFor(() => expect(two.current.still).toBeNull());
  expect(downloadBlob).toHaveBeenCalledOnce();
});
