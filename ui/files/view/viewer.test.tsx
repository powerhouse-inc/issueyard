// @vitest-environment happy-dom
// Attached files (05 "Attachments"): every kind has a card and opens in the
// viewer, a file that isn't ready yet is waited for, and nothing in a file
// runs or loads anything.
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { AttachmentsSection } from "../../screens/issue/attachments.js";
import {
  Markdown,
  type MarkdownContext,
} from "../../screens/issue/markdown.js";
import { renderInRouter } from "../../screens/testing/render.js";
import { t } from "../../strings/index.js";
import { seedFileUrl } from "../files.js";
import { makePptx, makeXlsx, makeZip } from "../readers/samples.js";
import { forgetBytes, PAUSES_MS } from "./bytes.js";

const downloadBlob = vi.hoisted(() => vi.fn());
vi.mock("@powerhousedao/reactor-browser", async (orig) => ({
  ...(await orig<object>()),
  useAttachments: () => ({ downloadBlob }),
}));
// happy-dom draws nothing, so pdf.js has two pages here without anything on them.
vi.mock("../pdf.js", async (orig) => {
  const page = {
    getViewport: () => ({ width: 600, height: 800 }),
    streamTextContent: () => undefined,
  };
  const document = { numPages: 2, getPage: () => Promise.resolve(page) };
  class TextLayer {
    render = () => Promise.resolve();
    cancel = () => undefined;
  }
  return {
    ...(await orig<object>()),
    openPdf: () => ({
      pdf: Promise.resolve({ document, library: { TextLayer } }),
      close: () => undefined,
    }),
    draw: () => ({ promise: Promise.resolve(), cancel: () => undefined }),
    linksOn: () => Promise.resolve([]),
  };
});
// Nor has it a video to take a still from.
vi.mock("../video-frame.js", () => ({
  videoFrame: () =>
    Promise.resolve({ url: "data:image/jpeg;base64,AAAA", seconds: 75 }),
}));

const DOCX = makeZip({
  "word/document.xml":
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Dear all</w:t></w:r></w:p></w:body></w:document>',
});
const XLSX = makeXlsx({
  sheets: {
    Sales: '<sheetData><row r="1"><c r="A1"><v>42</v></c></row></sheetData>',
    Costs: '<sheetData><row r="1"><c r="A1"><v>17</v></c></row></sheetData>',
  },
});
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0]);
const HOSTILE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
const FILES: Record<string, BlobPart> = {
  "shot.png": PNG,
  "logo.svg": HOSTILE_SVG,
  "clip.mp4": "video",
  "song.mp3": "sound",
  "offer.pdf": "%PDF-1.7",
  "letter.docx": DOCX,
  "budget.xlsx": XLSX,
  "people.csv": "name,age\nAda,36",
  "talk.pptx": makePptx({ slides: [""] }),
  "notes.md":
    "# Plan\n\n![spy](https://spy.example/x.png) <script>alert(1)</script>",
  "main.ts": "const answer = 42;",
  "page.html": "<h1>Hi</h1><script>alert(1)</script>",
  "all.zip": makeZip({ "docs/inside.txt": "deep inside", "b.txt": "B" }),
  "old.doc": "old",
  "setup.exe": "MZ",
};
/** Addresses are kept by content, so each test has contents of its own. */
let run = 0;
const refOf = (name: string) => `attachment://v1:${run}/${name}`;
const nameIn = (ref: string) => ref.slice(ref.lastIndexOf("/") + 1);
const attachmentOf = (name: string) => ({
  id: name,
  ref: refOf(name),
  name,
  mimeType: "",
  sizeBytes: new Blob([FILES[name]]).size,
});
const contextOf = (...names: string[]): MarkdownContext => ({
  slug: "acme",
  issueId: "issue-1",
  projects: [],
  issues: [],
  attachments: names.map(attachmentOf),
  keyOf: () => "IY-1",
});
type Attachments = Parameters<typeof AttachmentsSection>[0]["attachments"];
function section(...names: string[]) {
  const context = contextOf(...names);
  return render(
    <AttachmentsSection
      context={context}
      attachments={context.attachments as unknown as Attachments}
      editable
      onRemove={() => undefined}
    />,
  );
}
const card = (name: string) =>
  screen.getByRole("button", { name: t("issue.attachment.view", { name }) });
const inViewer = async () => within(await screen.findByRole("dialog"));
const button = (name: string) => ({ name });

class AllInSight {
  constructor(
    private readonly tell: (entries: { isIntersecting: boolean }[]) => void,
  ) {}
  observe() {
    queueMicrotask(() => this.tell([{ isIntersecting: true }]));
  }
  disconnect() {}
  unobserve() {}
}

beforeAll(() => {
  // happy-dom would load each srcdoc frame and run its scripts.
  const { happyDOM } = window as unknown as {
    happyDOM: { settings: { disableIframePageLoading: boolean } };
  };
  happyDOM.settings.disableIframePageLoading = true;
  for (const side of ["clientWidth", "clientHeight"])
    Object.defineProperty(HTMLElement.prototype, side, {
      configurable: true,
      get: () => 800,
    });
});
beforeEach(() => {
  run++;
  forgetBytes();
  downloadBlob.mockReset();
  downloadBlob.mockImplementation(({ ref }: { ref: string }) =>
    Promise.resolve({
      blob: new Blob([FILES[nameIn(ref)]]),
      header: {},
    }),
  );
  vi.stubGlobal("IntersectionObserver", AllInSight);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type InViewer = Awaited<ReturnType<typeof inViewer>>;
const SHOWS: Record<string, (viewer: InViewer) => Promise<unknown>> = {
  "shot.png": (viewer) => viewer.findByAltText("shot.png"),
  "logo.svg": (viewer) => viewer.findByAltText("logo.svg"),
  "clip.mp4": (viewer) => viewer.findByLabelText("clip.mp4"),
  "song.mp3": (viewer) => viewer.findByLabelText("song.mp3"),
  "offer.pdf": (viewer) => viewer.findByLabelText(t("files.page", { page: 2 })),
  "letter.docx": (viewer) => viewer.findByText("Dear all"),
  "budget.xlsx": (viewer) => viewer.findByRole("gridcell", button("42")),
  "people.csv": (viewer) => viewer.findByRole("gridcell", button("Ada")),
  "talk.pptx": (viewer) =>
    viewer.findByLabelText(t("files.slide", { page: 1 })),
  "notes.md": (viewer) => viewer.findByRole("heading", button("Plan")),
  "main.ts": (viewer) => viewer.findByText("const"),
  "page.html": (viewer) =>
    viewer.findByTitle(t("issue.attachment.frame", { name: "page.html" })),
  "all.zip": (viewer) => viewer.findByText("b.txt"),
  "old.doc": (viewer) => viewer.findByText(t("files.onlyDownloadOld")),
  "setup.exe": (viewer) => viewer.findByText(t("files.onlyDownload")),
};

describe("the viewer", () => {
  it.each(Object.keys(FILES))("opens %s from its card", async (name) => {
    section(name);
    await userEvent.click(card(name));
    const viewer = await inViewer();
    expect(await SHOWS[name](viewer)).toBeTruthy();
    expect(
      viewer.getByRole(
        "button",
        button(t("issue.attachment.download", { name })),
      ),
    ).toBeTruthy();
  });

  // AC 05-43
  it("goes through all kinds with the arrow keys, and round again", async () => {
    const names = Object.keys(FILES);
    section(...names);
    card(names[0]).focus();
    await userEvent.keyboard("{Enter}");
    const viewer = await inViewer();
    for (const [index, name] of names.entries()) {
      expect(await SHOWS[name](viewer), name).toBeTruthy();
      expect(
        viewer.getByText(
          t("issue.attachment.position", {
            index: index + 1,
            count: names.length,
          }),
        ),
      ).toBeTruthy();
      // In a table the arrow keys go from cell to cell.
      if (document.activeElement?.role === "grid")
        await userEvent.click(
          viewer.getByRole("button", button(t("issue.attachment.next"))),
        );
      else await userEvent.keyboard("{ArrowRight}");
    }
    expect(await viewer.findByAltText(names[0])).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    // The card, the viewer and going round share one load for each file.
    const asked = downloadBlob.mock.calls.map(([{ ref }]) =>
      nameIn(ref as string),
    );
    expect(new Set(asked).size).toBe(asked.length);
    expect(asked).not.toContain("setup.exe");
  });

  it("switches the sheets of a workbook", async () => {
    section("budget.xlsx");
    await userEvent.click(card("budget.xlsx"));
    const viewer = await inViewer();
    await userEvent.click(await viewer.findByRole("tab", button("Costs")));
    expect(await viewer.findByRole("gridcell", button("17"))).toBeTruthy();
  });

  it("opens a file in an archive, and Escape leads back to the archive", async () => {
    section("all.zip", "shot.png");
    await userEvent.click(card("all.zip"));
    const viewer = await inViewer();
    await userEvent.click(await viewer.findByText("inside.txt"));
    expect(await viewer.findByText("deep inside")).toBeTruthy();
    expect(
      viewer.queryByRole("button", button(t("issue.attachment.next"))),
    ).toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(viewer.queryByText("deep inside")).toBeNull();
    expect(viewer.getByText("b.txt")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("goes to the next file with a swipe, and closes with a phone's back", async () => {
    const { attachments, ...context } = contextOf("main.ts", "letter.docx");
    const { router } = renderInRouter(
      <Markdown
        text={`[code](${attachments[0].ref})`}
        context={{ ...context, attachments }}
      />,
    );
    await userEvent.click(await screen.findByRole("button", button("code")));
    const viewer = await inViewer();
    const code = await SHOWS["main.ts"](viewer);
    const touch = (type: string, clientX: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, { touches: [{ clientX, clientY: 300 }] });
      act(() => void (code as Element).dispatchEvent(event));
    };
    touch("touchstart", 300);
    for (const x of [280, 250, 220]) touch("touchmove", x);
    expect(await SHOWS["letter.docx"](viewer)).toBeTruthy();
    act(() => router.history.back());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", button("code"))).toBeTruthy();
  });

  it("shows a file that was just attached without loading it", async () => {
    seedFileUrl(refOf("clip.mp4"), "blob:just-attached");
    render(
      <Markdown
        text={`[clip](${refOf("clip.mp4")})`}
        context={contextOf("clip.mp4")}
      />,
    );
    await userEvent.click(screen.getByRole("button", button("clip")));
    const player = await (await inViewer()).findByLabelText("clip.mp4");
    expect(player.getAttribute("src")).toBe("blob:just-attached");
    expect(downloadBlob).not.toHaveBeenCalled();
  });

  it("asks before it downloads a file that can run code", async () => {
    section("setup.exe");
    await userEvent.click(card("setup.exe"));
    const viewer = await inViewer();
    await userEvent.click(
      viewer.getByRole("button", button(t("files.download"))),
    );
    expect(downloadBlob).not.toHaveBeenCalled();
    await userEvent.click(
      await screen.findByRole("button", button(t("files.risky.confirm"))),
    );
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledOnce());
  });
});

describe("a file that isn't ready", () => {
  const failTimes = (times: number) => {
    const { getMockImplementation } = downloadBlob;
    const works = getMockImplementation.call(downloadBlob)!;
    let left = times;
    downloadBlob.mockImplementation((input: unknown) =>
      left-- > 0 ? Promise.reject(new Error("not yet")) : works(input),
    );
  };
  /** The timers run on by themselves, so that what waits for the page works. */
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  // AC 05-43
  it("shows a picture that can be read only at the fifth try", async () => {
    vi.useFakeTimers();
    failTimes(4);
    section("shot.png");
    await pass(0);
    expect(card("shot.png").textContent).toContain(
      t("issue.attachment.loading"),
    );
    for (const pause of PAUSES_MS.slice(0, 4)) await pass(pause);
    vi.useRealTimers();
    expect(await screen.findByAltText("shot.png")).toBeTruthy();
    expect(downloadBlob).toHaveBeenCalledTimes(5);
  });

  it.each([
    ["on its card", () => section("shot.png")],
    [
      "in a text",
      () =>
        render(
          <Markdown
            text={`![shot.png](${refOf("shot.png")})`}
            context={contextOf("shot.png")}
          />,
        ),
    ],
  ])("says %s that it failed, and tries again", async (_where, show) => {
    vi.useFakeTimers();
    failTimes(PAUSES_MS.length + 1);
    show();
    for (const pause of [0, ...PAUSES_MS]) await pass(pause);
    expect(document.body.textContent).toContain(t("files.failed"));
    expect(screen.queryByAltText("shot.png")).toBeNull();
    vi.useRealTimers();
    await userEvent.click(
      screen.getByRole(
        "button",
        button(t("files.againFor", { name: "shot.png" })),
      ),
    );
    expect(await screen.findByAltText("shot.png")).toBeTruthy();
    expect(screen.queryByText(t("files.again"))).toBeNull();
  });

  it("says so in the viewer too", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    failTimes(PAUSES_MS.length + 1);
    render(
      <Markdown
        text={`[letter](${refOf("letter.docx")})`}
        context={contextOf("letter.docx")}
      />,
    );
    act(() => screen.getByRole("button", button("letter")).click());
    const viewer = await inViewer();
    await viewer.findByRole("status");
    await waitFor(() => expect(downloadBlob).toHaveBeenCalled());
    for (const pause of PAUSES_MS) await pass(pause);
    expect(viewer.getByText(t("files.failed"))).toBeTruthy();
    vi.useRealTimers();
    await userEvent.click(viewer.getByRole("button", button(t("files.again"))));
    expect(await viewer.findByText("Dear all")).toBeTruthy();
  });
});

describe("in a text", () => {
  it("plays a video and a sound in their place", async () => {
    render(
      <Markdown
        text={`![clip.mp4](${refOf("clip.mp4")})\n\n![song.mp3](${refOf("song.mp3")})`}
        context={contextOf("clip.mp4", "song.mp3")}
      />,
    );
    const play = t("files.playVideo", { name: "clip.mp4", length: "1:15" });
    await userEvent.click(await screen.findByRole("button", button(play)));
    const video = await waitFor(() => {
      const found = document.querySelector("video");
      if (!found) throw new Error("no player yet");
      return found;
    });
    expect(video.controls).toBe(true);
    expect(video.src).toMatch(/^blob:/);
    await userEvent.click(
      screen.getByRole("button", button(t("files.play", { name: "song.mp3" }))),
    );
    await waitFor(() => expect(document.querySelector("audio")).toBeTruthy());
  });
});

describe("a hostile file", () => {
  // AC 05-44
  it("runs nothing and loads nothing from elsewhere", async () => {
    const fetch = vi.fn();
    const alert = vi.fn();
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("alert", alert);
    section("notes.md", "page.html", "logo.svg");
    await userEvent.click(card("notes.md"));
    const viewer = await inViewer();
    await viewer.findByRole("heading", button("Plan"));
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector("script, img")).toBeNull();
    // A remote picture waits for a click.
    expect(
      viewer.getByRole(
        "button",
        button(t("issue.image.remote", { host: "spy.example" })),
      ),
    ).toBeTruthy();
    await userEvent.keyboard("{ArrowRight}");
    const frame = await SHOWS["page.html"](viewer);
    expect((frame as Element).getAttribute("sandbox")).toBe("allow-scripts");
    expect((frame as Element).hasAttribute("src")).toBe(false);
    await userEvent.keyboard("{ArrowRight}");
    // As `data:`, no tab of its own would run it as if it were the app.
    const drawing = await viewer.findByAltText("logo.svg");
    expect(drawing.getAttribute("src")).toMatch(/^data:image\/svg/);
    expect(fetch).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });

  // AC 05-44
  it("isn't unpacked when it swells", async () => {
    // It says that it has ten letters, and has 65 million.
    FILES["bomb.zip"] = makeZip({
      "zeros.txt": {
        content: new Uint8Array(65 * 1024 * 1024),
        says: { size: 10 },
      },
    });
    section("bomb.zip");
    await userEvent.click(card("bomb.zip"));
    const viewer = await inViewer();
    await userEvent.click(await viewer.findByText("zeros.txt"));
    expect((await viewer.findByRole("alert")).textContent).toMatch(/too much/);
    expect(document.querySelector(".iy-file-code")).toBeNull();
    delete FILES["bomb.zip"];
  });
});
