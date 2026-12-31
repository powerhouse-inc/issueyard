// @vitest-environment happy-dom
// Files on their way to an issue: made smaller, uploaded, and only then
// attached (05 "Attachments").
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasFile } from "../../files/files.js";
import type { Outcome } from "../../files/smaller/types.js";
import type { IssueAction } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { heldAttachments } from "../testing/held-attachments.js";
import { attachFiles } from "./attach.js";
import {
  addUploads,
  attachAsIs,
  chooseSize,
  clearUploads,
  dismissNotice,
  FILE_MAX,
  IMAGE_MAX,
  MOST_FILES,
  moveToBox,
  removeUpload,
  resetUploads,
  TICK_MS,
  trayOf,
  tryAgain,
} from "./uploads.js";

const { makeSmaller } = vi.hoisted(() => ({ makeSmaller: vi.fn() }));
vi.mock("../../files/smaller/client.js", () => ({ makeSmaller }));

const MB = 1024 * 1024;
const asIs = ({ file }: { file: File }): Promise<Outcome> =>
  Promise.resolve({ as: "ready", file, sizes: ["small", "original"] });

const picture = (name: string, bytes = 1) =>
  new File([new Uint8Array(bytes)], name, { type: "image/png" });
const text = (name: string, body = "x") =>
  new File([body], name, { type: "text/plain" });

/** Attaches `files` to `documentId`, as the issue page does. */
function attach(files: File[], documentId = "issue-1", held?: number) {
  const up = heldAttachments();
  const dispatched: IssueAction[] = [];
  const markdown = attachFiles(files, {
    documentId,
    held,
    service: up.service,
    dispatch: (action) => {
      dispatched.push(action);
      return Promise.resolve();
    },
  });
  return { ...up, dispatched, markdown };
}
const of = (name: string, documentId = "issue-1") => {
  const upload = trayOf(documentId).uploads.find((each) => each.name === name);
  if (!upload) throw new Error(`${name} isn't in the list`);
  return upload;
};
const isUnderWay = (up: { names: () => string[] }, ...names: string[]) =>
  vi.waitFor(() => expect(up.names()).toEqual(names));

beforeEach(() => {
  makeSmaller.mockImplementation(asIs);
});
afterEach(() => {
  resetUploads();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("a file that is attached", () => {
  // AC 05-16
  it("is made smaller and uploaded, and only then attached as what it became", async () => {
    const small = new File([new Uint8Array(2 * MB)], "photo.jpg", {
      type: "image/jpeg",
    });
    makeSmaller.mockResolvedValue({ as: "ready", file: small, sizes: [] });
    const up = attach([picture("photo.png", 12 * MB)]);
    await isUnderWay(up, "photo.jpg");
    expect(makeSmaller.mock.calls[0][0]).toMatchObject({
      size: "small",
      limit: IMAGE_MAX,
    });
    up.progress("photo.jpg", 40);
    expect(of("photo.jpg")).toMatchObject({
      status: "uploading",
      progress: 0.4,
      was: 12 * MB,
      size: 2 * MB,
    });
    expect(up.dispatched).toEqual([]);

    up.finish("photo.jpg");
    expect(await up.markdown).toEqual([
      "![photo.jpg](attachment://v1:photo.jpg)",
    ]);
    expect(up.dispatched).toMatchObject([
      {
        type: "ADD_ATTACHMENT",
        input: {
          ref: "attachment://v1:photo.jpg",
          name: "photo.jpg",
          mimeType: "image/jpeg",
          sizeBytes: 2 * MB,
        },
      },
    ]);
    // The page shows the copy that it has.
    expect(hasFile("attachment://v1:photo.jpg")).toBe(true);
  });

  it("shows its tick for a moment, and leaves the list", async () => {
    const up = attach([text("a.txt"), text("b.txt")]);
    await isUnderWay(up, "a.txt", "b.txt");
    vi.useFakeTimers();
    up.finish("a.txt");
    await vi.advanceTimersByTimeAsync(TICK_MS - 1);
    expect(of("a.txt").status).toBe("done");
    await vi.advanceTimersByTimeAsync(1);
    expect(trayOf("issue-1")).toMatchObject({ left: 1 });
    expect(trayOf("issue-1").uploads.map(({ name }) => name)).toEqual([
      "b.txt",
    ]);
  });

  it("isn't looked into when it is no picture and no video", async () => {
    const svg = new File(["<svg/>"], "a.svg", { type: "image/svg+xml" });
    const up = attach([svg, text("a.txt")]);
    await isUnderWay(up, "a.svg", "a.txt");
    expect(makeSmaller).not.toHaveBeenCalled();
  });
});

describe("a file that isn't attached", () => {
  it("stays with its reason when its upload fails, and is attached once a new try works", async () => {
    const up = attach([text("a.txt")]);
    await isUnderWay(up, "a.txt");
    up.fail("a.txt");
    await vi.waitFor(() => expect(of("a.txt").status).toBe("error"));
    expect(of("a.txt")).toMatchObject({
      error: "We couldn't upload this file. Please try again.",
      canRetry: true,
    });
    expect(up.dispatched).toEqual([]);

    tryAgain(of("a.txt").key);
    await isUnderWay(up, "a.txt");
    up.finish("a.txt");
    expect(await up.markdown).toEqual(["[a.txt](attachment://v1:a.txt)"]);
    expect(up.dispatched).toHaveLength(1);
  });

  it("isn't uploaded again when only attaching it failed", async () => {
    const up = heldAttachments();
    const attachIt = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(undefined);
    const [added] = addUploads([text("a.txt")], {
      documentId: "issue-1",
      service: up.service,
      attach: attachIt,
    });
    await isUnderWay(up, "a.txt");
    up.finish("a.txt");
    await vi.waitFor(() => expect(of("a.txt").status).toBe("error"));
    tryAgain(of("a.txt").key);
    expect(await added).toMatchObject({ ref: "attachment://v1:a.txt" });
    expect(up.log).toHaveLength(1);
    expect(attachIt).toHaveBeenCalledTimes(2);
  });

  it("goes when it is removed on its way up, and nothing is attached", async () => {
    const up = attach([text("a.txt")]);
    await isUnderWay(up, "a.txt");
    removeUpload(of("a.txt").key);
    expect(await up.markdown).toEqual([]);
    expect(up.names()).toEqual([]);
    expect(up.dispatched).toEqual([]);
    expect(trayOf("issue-1").uploads).toEqual([]);
  });

  it("asks when its place can't be taken out, and goes up only once someone said so", async () => {
    makeSmaller.mockResolvedValue({ as: "asks" });
    const up = attach([picture("raw.png")]);
    await vi.waitFor(() => expect(of("raw.png").status).toBe("asks"));
    expect(up.names()).toEqual([]);
    attachAsIs(of("raw.png").key);
    await isUnderWay(up, "raw.png");
    up.finish("raw.png");
    expect(await up.markdown).toHaveLength(1);
  });

  it("asks too when it can't be looked into at all", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    makeSmaller.mockRejectedValue(new Error("no worker"));
    attach([picture("a.png")]);
    await vi.waitFor(() => expect(of("a.png").status).toBe("asks"));
  });

  it("is empty, or too large for what it is once it was made smaller", async () => {
    // A picture of 12 MB is taken: what counts is what comes out.
    makeSmaller.mockResolvedValue({
      as: "ready",
      file: picture("big.png", IMAGE_MAX + 1),
      sizes: ["small", "original"],
    });
    const huge = text("huge.zip");
    Object.defineProperty(huge, "size", { value: FILE_MAX + 1 });
    const up = attach([picture("big.png", 12 * MB), text("no.txt", ""), huge]);
    await vi.waitFor(() => expect(of("big.png").status).toBe("error"));
    expect(of("big.png").error).toContain("The most is 10 MB for a picture");
    expect(of("no.txt").error).toBe(t("uploads.error.empty"));
    expect(of("huge.zip").error).toContain("The most is 50 MB for a file");
    expect(up.log).toEqual([]);
  });

  it("finds no room on an issue that holds as many as it can, and is named", async () => {
    const up = attach(
      [text("a.txt"), text("b.txt"), text("c.txt")],
      "issue-1",
      MOST_FILES - 1,
    );
    await isUnderWay(up, "a.txt");
    expect(trayOf("issue-1").leftOut).toEqual(["b.txt", "c.txt"]);
    dismissNotice("issue-1");
    expect(trayOf("issue-1").leftOut).toBeUndefined();
  });
});

describe("several files", () => {
  it("go up two at a time, and one that fails doesn't hold the others", async () => {
    const up = attach([text("a.txt"), text("b.txt"), text("c.txt")]);
    await isUnderWay(up, "a.txt", "b.txt");
    expect(of("c.txt").status).toBe("waits");
    up.fail("a.txt");
    await isUnderWay(up, "b.txt", "c.txt");
  });

  it("of two issues never mix", async () => {
    const one = attach([text("a.txt")], "issue-1");
    const two = attach([text("b.txt")], "issue-2");
    await isUnderWay(one, "a.txt");
    await isUnderWay(two, "b.txt");
    expect(one.log).toEqual(["up a.txt to issue-1"]);
    expect(two.log).toEqual(["up b.txt to issue-2"]);
    clearUploads("issue-1");
    two.finish("b.txt");
    expect(await two.markdown).toHaveLength(1);
    expect(one.dispatched).toEqual([]);
    expect(await one.markdown).toEqual([]);
  });

  it("of a field that is gone go on in the issue's own box", async () => {
    const up = heldAttachments();
    addUploads([text("a.txt")], {
      documentId: "issue-1",
      place: "comment",
      service: up.service,
      attach: () => Promise.resolve(),
    });
    await isUnderWay(up, "a.txt");
    expect(trayOf("issue-1").uploads).toEqual([]);
    moveToBox("issue-1", "comment");
    up.progress("a.txt", 50);
    expect(of("a.txt").progress).toBe(0.5);
    up.finish("a.txt");
    await vi.waitFor(() => expect(of("a.txt").status).toBe("done"));
  });

  it("keep the page from closing until none is under way", async () => {
    const asks = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(asks()).toBe(false);
    const up = attach([text("a.txt")]);
    await isUnderWay(up, "a.txt");
    expect(asks()).toBe(true);
    up.finish("a.txt");
    await up.markdown;
    expect(asks()).toBe(false);
  });
});

it("makes a file again when another size is chosen while it goes up", async () => {
  const up = attach([picture("a.png")]);
  await isUnderWay(up, "a.png");
  chooseSize(of("a.png").key, "original");
  await vi.waitFor(() => expect(up.log).toHaveLength(2));
  expect(
    makeSmaller.mock.calls.map(([job]) => (job as { size: string }).size),
  ).toEqual(["small", "original"]);
  up.finish("a.png");
  expect(await up.markdown).toHaveLength(1);
  expect(up.dispatched).toHaveLength(1);
});
