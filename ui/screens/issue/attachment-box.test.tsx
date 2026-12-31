// @vitest-environment happy-dom
// The box that takes files on an issue, and the comment fields that do (05
// "Attachments").
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Issue } from "document-models/issue";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ATTACHMENT_DRAG } from "../../lib/attachment-drag.js";
import type { Role } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  apply,
  AT,
  BOB,
  issue,
  project,
  workspace,
} from "../testing/documents.js";
import { heldAttachments } from "../testing/held-attachments.js";
import { noAttachments, renderIssue } from "../testing/issue-harness.js";
import { resetUploads, trayOf } from "./uploads.js";

vi.mock("../../files/smaller/client.js", () => ({
  makeSmaller: ({ file }: { file: File }) =>
    Promise.resolve({ as: "ready", file, sizes: ["small", "original"] }),
}));

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(() => {
  cleanup();
  resetUploads();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const picture = (name: string) => new File(["x"], name, { type: "image/png" });
const filesOf = (...files: File[]) => ({
  files,
  types: ["Files"],
  getData: () => "",
});

async function open(
  options: { role?: Role; description?: string; available?: boolean } = {},
) {
  const up = heldAttachments();
  const iy = project({ key: "IY" });
  const doc = issue({ projectId: iy.header.id, number: 42 });
  doc.state.global.description = options.description ?? "";
  const h = renderIssue({
    issue: doc,
    projects: [iy],
    workspace: workspace({
      members: [
        { address: ALICE, handle: "alice" },
        { address: BOB, handle: "bob" },
      ],
    }),
    role: options.role,
    service: { ...up.service, available: options.available ?? true },
  });
  await screen.findByRole("region", { name: t("issue.activity.title") });
  const types = () => h.dispatched.map(({ action }) => action.type);
  return { ...h, up, types, id: doc.header.id };
}
const box = () =>
  document.querySelector<HTMLElement>("[data-slot=attachment-box]");
const area = () => document.querySelector("[data-slot=drop-area]");
const tile = (name: string) =>
  document.querySelector<HTMLElement>(`[data-upload="${name}"]`);
const comment = () =>
  screen
    .getAllByLabelText<HTMLTextAreaElement>(t("issue.comment.label"))
    .at(-1)!;

describe("the box on an issue", () => {
  // AC 05-16
  it("shows files on their way, and attaches each once it is up", async () => {
    const { up, issue: now, types } = await open();
    await userEvent.upload(screen.getByLabelText(t("issue.add.attach")), [
      picture("a.png"),
      picture("b.png"),
    ]);
    await waitFor(() => expect(up.names()).toEqual(["a.png", "b.png"]));
    act(() => up.progress("a.png", 40));
    expect(tile("a.png")!.textContent).toContain(
      t("uploads.uploading", { percent: 40 }),
    );
    expect(types()).toEqual([]);

    act(() => up.finish("b.png"));
    await waitFor(() => expect(types()).toEqual(["ADD_ATTACHMENT"]));
    expect(now().state.global.attachments.map((a) => a.name)).toEqual([
      "b.png",
    ]);
    expect(
      within(box()!).getByText(t("uploads.upOf", { up: 1, count: 2 })),
    ).toBeTruthy();
    expect(tile("a.png")).toBeTruthy();
  });

  it("offers another try for one that failed, and lets it be removed", async () => {
    const { up, types } = await open();
    fireEvent.drop(box()!, { dataTransfer: filesOf(picture("a.png")) });
    await waitFor(() => expect(up.names()).toEqual(["a.png"]));
    act(() => up.fail("a.png"));
    expect(
      await screen.findByText(
        "We couldn't upload this file. Please try again.",
      ),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", {
        name: t("uploads.again.name", { name: "a.png" }),
      }),
    );
    await waitFor(() => expect(up.names()).toEqual(["a.png"]));
    act(() => up.fail("a.png"));
    await screen.findByText("We couldn't upload this file. Please try again.");
    await userEvent.click(
      screen.getByRole("button", {
        name: t("uploads.remove", { name: "a.png" }),
      }),
    );
    expect(tile("a.png")).toBeNull();
    expect(types()).toEqual([]);
  });

  it("takes files let go or pasted anywhere on the issue", async () => {
    const { up } = await open();
    const activity = screen.getByRole("region", {
      name: t("issue.activity.title"),
    });
    fireEvent.drop(activity, { dataTransfer: filesOf(picture("a.png")) });
    fireEvent.paste(document.body, {
      clipboardData: filesOf(picture("b.png")),
    });
    await waitFor(() => expect(up.names()).toEqual(["a.png", "b.png"]));
  });

  it("shows where to let files go while they are over the window, and not for an attachment's card", async () => {
    await open();
    const card = new DataTransfer();
    card.setData(ATTACHMENT_DRAG, "[a](b)");
    fireEvent.dragOver(document.body, { dataTransfer: card });
    expect(area()).toBeNull();

    const dataTransfer = filesOf(picture("a.png"));
    fireEvent.dragOver(document.body, { dataTransfer });
    expect(area()!.textContent).toBe(t("uploads.drop"));
    fireEvent.dragEnter(area()!, { dataTransfer });
    expect(area()!.textContent).toBe(t("uploads.drop.over"));
    fireEvent.drop(area()!, { dataTransfer });
    await waitFor(() => expect(area()).toBeNull());
    await waitFor(() => expect(tile("a.png")).toBeTruthy());
  });

  it("keeps the place to let files go in sight when it is scrolled away itself", async () => {
    type Listener = (entries: { isIntersecting: boolean }[]) => void;
    // The page watches its title as well as this box.
    const listeners: Listener[] = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(listener: Listener) {
          listeners.push(listener);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const { up } = await open();
    act(() => listeners.forEach((see) => see([{ isIntersecting: false }])));
    fireEvent.dragOver(document.body, {
      dataTransfer: filesOf(picture("a.png")),
    });
    expect(area()).toBeTruthy();
    expect(box()!.contains(area())).toBe(false);
    fireEvent.drop(area()!, { dataTransfer: filesOf(picture("a.png")) });
    await waitFor(() => expect(up.names()).toEqual(["a.png"]));
    // What is under way is said there, too.
    expect(
      await screen.findByRole("button", { name: /a\.png: Uploading/ }),
    ).toBeTruthy();
  });

  it("isn't there for a guest, and says why it takes nothing offline", async () => {
    await open({ role: "guest" });
    expect(box()).toBeNull();
    cleanup();
    await open({ available: false });
    expect(
      within(box()!).getByRole<HTMLButtonElement>("button", {
        name: t("issue.attachment.offline"),
      }).disabled,
    ).toBe(true);
  });
});

describe("files in a comment", () => {
  it("show above its field, go into the text once they are up, and hold it back until then", async () => {
    const { up, types, id } = await open();
    fireEvent.change(comment(), { target: { value: "Look:" } });
    fireEvent.drop(comment(), { dataTransfer: filesOf(picture("a.png")) });
    await waitFor(() => expect(up.names()).toEqual(["a.png"]));
    expect(trayOf(id).uploads).toEqual([]);
    expect(box()!.contains(tile("a.png"))).toBe(false);
    const send = screen.getByRole<HTMLButtonElement>("button", {
      name: t("issue.comment.send"),
    });
    expect(send.disabled).toBe(true);
    fireEvent.keyDown(comment(), { key: "Enter", ctrlKey: true });
    expect(types()).toEqual([]);

    act(() => up.finish("a.png"));
    await waitFor(() =>
      expect(comment().value).toBe("Look:\n\n![a.png](attachment://v1:a.png)"),
    );
    await userEvent.click(send);
    expect(types()).toEqual(["ADD_ATTACHMENT", "ADD_COMMENT"]);
  });

  it("of a reply that was given up go on in the issue's box", async () => {
    const { up, remote, id } = await open();
    act(() =>
      remote(
        id,
        Issue.actions.addComment({
          id: "c1",
          body: "Hi",
          internal: false,
          at: AT,
        }),
        BOB,
      ),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: t("issue.comment.reply") }),
    );
    const [reply] = screen.getAllByLabelText(t("issue.comment.label"));
    fireEvent.drop(reply, { dataTransfer: filesOf(picture("a.png")) });
    await waitFor(() => expect(up.names()).toEqual(["a.png"]));
    fireEvent.keyDown(reply, { key: "Escape" });
    await waitFor(() => expect(box()!.contains(tile("a.png"))).toBe(true));
  });
});

it("is under the Attachments heading, with the files below it", async () => {
  const iy = project({ key: "IY" });
  const doc = apply(Issue, issue({ projectId: iy.header.id, number: 7 }), [
    Issue.actions.addAttachment({
      id: "att-1",
      ref: "attachment://v1:b.png",
      name: "b.png",
      mimeType: "image/png",
      sizeBytes: 1,
      at: AT,
    }),
  ]);
  renderIssue({
    issue: doc,
    projects: [iy],
    workspace: workspace({ members: [{ address: ALICE, handle: "alice" }] }),
    service: noAttachments,
    wide: true,
    container: "page",
  });
  const section = await screen.findByRole("region", {
    name: t("issue.section.attachments"),
  });
  expect(section.contains(box())).toBe(true);
  expect(box()!.previousElementSibling?.textContent).toContain(
    t("issue.section.attachments"),
  );
  expect(box()!.nextElementSibling?.tagName).toBe("UL");
});
