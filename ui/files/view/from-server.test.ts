// @vitest-environment happy-dom
// A Switchboard without a signing secret gives nobody a signed address. Files
// then come from the server itself, with the reader's sign-in.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@powerhousedao/reactor-browser", async (orig) => ({
  ...(await orig<object>()),
  ambientRenownTokenProvider: () => Promise.resolve("a-token"),
}));

const { loadFrom } = await import("./use-file.js");

const refused = Object.assign(new Error("refused"), {
  stage: "download-target",
  status: 503,
});
const downloadBlob = vi.fn();
const fetched = vi.fn<typeof fetch>();
const nothing = () => undefined;
const load = (
  origin: string | undefined,
  ref: string,
  onProgress: (percent?: number) => void = nothing,
) =>
  loadFrom(
    { downloadBlob } as never,
    origin,
    "doc 1",
    ref,
  )(new AbortController().signal, onProgress);
const file = (text: string, init?: ResponseInit) =>
  new Response(text, {
    headers: {
      "content-type": "image/png",
      "content-length": String(text.length),
    },
    ...init,
  });

beforeEach(() => {
  downloadBlob.mockReset().mockRejectedValue(refused);
  fetched.mockReset().mockImplementation(async () => file("bytes"));
  vi.stubGlobal("fetch", fetched);
});
afterEach(() => void vi.unstubAllGlobals());

it("asks the server itself, signed in, where it signs no addresses", async () => {
  const percents: (number | undefined)[] = [];
  const blob = await load("https://one.example", "attachment://v1:abc", (p) =>
    percents.push(p),
  );
  expect(await blob.text()).toBe("bytes");
  expect(blob.type).toBe("image/png");
  expect(percents.at(-1)).toBe(100);
  expect(fetched).toHaveBeenCalledExactlyOnceWith(
    "https://one.example/attachments/abc?documentId=doc%201",
    expect.objectContaining({ headers: { authorization: "Bearer a-token" } }),
  );
});

it("asks the server itself where Connect's pass was over before it arrived", async () => {
  downloadBlob.mockRejectedValue(
    Object.assign(new Error("over"), { stage: "download-target", status: 401 }),
  );
  const blob = await load("https://slow.example", "attachment://v1:abc");
  expect(await blob.text()).toBe("bytes");
  expect(fetched).toHaveBeenCalledOnce();
});

it("remembers it for the files after that, and for that server alone", async () => {
  await load("https://two.example", "attachment://v1:abc");
  await load("https://two.example", "attachment://v1:def");
  expect(downloadBlob).toHaveBeenCalledOnce();
  expect(fetched).toHaveBeenCalledTimes(2);
  await load("https://three.example", "attachment://v1:abc");
  expect(downloadBlob).toHaveBeenCalledTimes(2);
});

it("leaves every other failure as it is", async () => {
  const missing = Object.assign(new Error("missing"), {
    name: "AttachmentNotFound",
  });
  downloadBlob.mockRejectedValue(missing);
  await expect(
    load("https://four.example", "attachment://v1:abc"),
  ).rejects.toBe(missing);
  downloadBlob.mockRejectedValue(refused);
  await expect(load(undefined, "attachment://v1:abc")).rejects.toBe(refused);
  expect(fetched).not.toHaveBeenCalled();
});

it("fails for a file that isn't there or is still on its way", async () => {
  for (const status of [202, 404, 503]) {
    fetched.mockResolvedValue(file("no", { status }));
    await expect(
      load("https://five.example", "attachment://v1:abc"),
    ).rejects.toThrow(String(status));
  }
});
