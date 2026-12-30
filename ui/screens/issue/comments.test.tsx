// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Issue } from "document-models/issue";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { IssueDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  BOB,
  project,
  signed,
  issue,
  workspace,
} from "../testing/documents.js";
import { renderIssue } from "../testing/issue-harness.js";
import { useDraft } from "./comment-draft.js";

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const AT = "2026-12-01T10:00:00.000Z";

async function setup(role: "owner" | "member" = "owner") {
  const ws = workspace({
    members: [
      { address: ALICE, handle: "alice" },
      { address: BOB, handle: "bob" },
    ],
  });
  const iy = project({ key: "IY" });
  const harness = renderIssue({
    issue: issue({ projectId: iy.header.id, number: 7 }),
    projects: [iy],
    workspace: ws,
    role,
  });
  await screen.findByRole("region", { name: t("issue.activity.title") });
  return harness;
}

const comment = (text: string) =>
  screen.getAllByText(text)[0].closest("[data-comment]") as HTMLElement;

describe("comments", () => {
  // AC 05-13
  it("attaches a reply to a reply to the top-level comment, lets only the author edit or delete, and refuses a body of spaces", async () => {
    const h = await setup("member");
    const composer = screen.getAllByLabelText(t("issue.comment.label")).at(-1)!;
    await userEvent.type(composer, "Top level{Meta>}{Enter}{/Meta}");
    await userEvent.click(
      within(comment("Top level")).getByRole("button", {
        name: t("issue.comment.reply"),
      }),
    );
    await userEvent.type(
      screen.getAllByLabelText(t("issue.comment.label"))[0],
      "First reply",
    );
    await userEvent.click(
      within(comment("Top level").parentElement!)
        .getAllByRole("button", { name: t("issue.comment.reply") })
        .at(-1)!,
    );
    await userEvent.click(
      within(comment("First reply")).getByRole("button", {
        name: t("issue.comment.reply"),
      }),
    );
    await userEvent.type(
      screen.getAllByLabelText(t("issue.comment.label"))[0],
      "Reply to the reply",
    );
    await userEvent.click(
      within(comment("First reply").parentElement!)
        .getAllByRole("button", { name: t("issue.comment.reply") })
        .at(-1)!,
    );
    const comments = h.issue().state.global.comments;
    const top = comments.find((c) => c.body === "Top level")!;
    expect(
      comments.find((c) => c.body === "Reply to the reply")?.parentId,
    ).toBe(top.id);

    act(() =>
      h.remote(
        h.issue().header.id,
        Issue.actions.addComment({
          id: "bobs",
          body: "Bob's note",
          internal: false,
          at: AT,
        }),
        BOB,
      ),
    );
    expect(
      within(comment("Bob's note")).queryByRole("button", {
        name: t("issue.comment.menu"),
      }),
    ).toBeNull();
    expect(
      within(comment("Top level")).getByRole("button", {
        name: t("issue.comment.menu"),
      }),
    ).toBeTruthy();
    const refused = Issue.reducer(
      h.issue(),
      signed(
        Issue.actions.editComment({ id: "bobs", body: "Mine now", at: AT }),
        ALICE,
      ),
    );
    expect(
      (refused.operations.global.at(-1) as { errorCode?: string }).errorCode,
    ).toBe("NOT_COMMENT_AUTHOR");

    await userEvent.type(
      screen.getAllByLabelText(t("issue.comment.label")).at(-1)!,
      "   ",
    );
    expect(
      screen
        .getByRole("button", { name: t("issue.comment.send") })
        .hasAttribute("disabled"),
    ).toBe(true);
    const empty = Issue.reducer(
      h.issue(),
      signed(
        Issue.actions.addComment({
          id: "e",
          body: "   ",
          internal: false,
          at: AT,
        }),
      ),
    );
    expect(
      (empty.operations.global.at(-1) as { errorCode?: string }).errorCode,
    ).toBe("COMMENT_EMPTY");
  });

  it("toggles a reaction chip with its count", async () => {
    const h = await setup();
    await userEvent.type(
      screen.getAllByLabelText(t("issue.comment.label")).at(-1)!,
      "Nice{Meta>}{Enter}{/Meta}",
    );
    await userEvent.click(
      within(comment("Nice")).getByRole("button", {
        name: t("issue.reaction.add"),
      }),
    );
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("issue.reaction.react", { emoji: "🎉" }),
      }),
    );
    const chip = within(comment("Nice")).getByRole("button", {
      name: t("issue.reaction.chip", { emoji: "🎉", count: 1 }),
    });
    await userEvent.click(chip);
    expect(h.issue().state.global.comments[0].reactions).toEqual([]);
  });
});

const button = (inside: HTMLElement, name: string) =>
  within(inside).getByRole("button", { name });
const field = () => screen.getAllByLabelText(t("issue.comment.label"))[0];
const write = async (text: string) => {
  await userEvent.type(
    screen.getAllByLabelText(t("issue.comment.label")).at(-1)!,
    `${text}{Meta>}{Enter}{/Meta}`,
  );
  return comment(text);
};

describe("a comment that wasn't sent", () => {
  it("keeps a reply through Escape and a reload, until it is sent", async () => {
    const h = await setup();
    const first = await write("Question");
    await userEvent.click(button(first, t("issue.comment.reply")));
    await userEvent.type(field(), "Half an ans{Escape}");
    expect(within(comment("Question")).queryByRole("textbox")).toBeNull();
    expect(screen.getByText(t("issue.comment.unsent"))).toBeTruthy();

    const document = h.issue();
    cleanup();
    const iy = project({ key: "IY" });
    const again = renderIssue({
      issue: document,
      projects: [iy],
      workspace: workspace({ members: [{ address: ALICE, handle: "alice" }] }),
      role: "owner",
    });
    await screen.findByText("Question");
    await userEvent.click(
      button(comment("Question"), t("issue.comment.continue")),
    );
    expect((field() as HTMLTextAreaElement).value).toBe("Half an ans");
    await userEvent.type(field(), "wer{Meta>}{Enter}{/Meta}");
    expect(
      again.issue().state.global.comments.map(({ body }) => body),
    ).toContain("Half an answer");
    expect(screen.queryByText(t("issue.comment.unsent"))).toBeNull();
    expect(Object.keys(localStorage).join()).not.toContain("-draft:");
  });

  it("keeps an edit through Cancel, and throws it away when told to", async () => {
    await setup();
    await write("Plan A");
    const edit = async () => {
      await userEvent.click(button(comment("Plan A"), t("issue.comment.menu")));
      await userEvent.click(
        await screen.findByRole("menuitem", { name: t("issue.comment.edit") }),
      );
    };
    await edit();
    await userEvent.click(
      screen.getByRole("button", { name: t("common.cancel") }),
    );
    // Nothing was changed, so there is nothing to keep.
    expect(screen.queryByText(t("issue.comment.unsaved"))).toBeNull();
    await edit();
    await userEvent.type(field(), " and B");
    await userEvent.click(
      screen.getByRole("button", { name: t("common.cancel") }),
    );
    expect(comment("Plan A")).toBeTruthy();
    expect(screen.getByText(t("issue.comment.unsaved"))).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: t("issue.comment.discard") }),
    );
    expect(screen.queryByText(t("issue.comment.unsaved"))).toBeNull();
    await edit();
    expect((field() as HTMLTextAreaElement).value).toBe("Plan A");
  });
});

describe("useDraft", () => {
  it("sends once, and gives the text back when the write fails", async () => {
    const { result } = renderHook(() => useDraft("comment", "one"));
    act(() => result.current.keep("Hello"));
    let fail = () => {};
    let sent: Promise<void> | undefined;
    act(() => {
      sent = result.current.send(
        "Hello",
        () => new Promise((_, reject) => (fail = () => reject(new Error()))),
      );
    });
    expect(result.current.text).toBe("");
    // The page may close before the answer is here.
    expect(localStorage.getItem("issueyard:comment-draft:one")).toBe("Hello");
    await act(async () => {
      fail();
      await sent;
    });
    expect(result.current.text).toBe("Hello");
  });

  it("leaves alone what is typed while the last one is on its way", async () => {
    const { result } = renderHook(() => useDraft("comment", "two"));
    let land = () => {};
    let sent: Promise<void> | undefined;
    act(() => {
      sent = result.current.send(
        "First",
        () => new Promise((resolve) => (land = resolve)),
      );
    });
    act(() => result.current.keep("Second"));
    await act(async () => {
      land();
      await sent;
    });
    expect(result.current.text).toBe("Second");
    expect(localStorage.getItem("issueyard:comment-draft:two")).toBe("Second");
  });
});

describe("a long comment", () => {
  const tall = (height: number) =>
    vi
      .spyOn(HTMLElement.prototype, "clientHeight", "get")
      .mockReturnValue(height);

  it("shows its start, all of it on a click, and folds again", async () => {
    tall(3000);
    await setup();
    const long = await write("A very long story");
    const show = button(long, t("issue.comment.showAll"));
    expect(show.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(show);
    const less = button(long, t("issue.comment.showLess"));
    expect(less.getAttribute("aria-expanded")).toBe("true");
    await userEvent.click(less);
    expect(button(long, t("issue.comment.showAll"))).toBeTruthy();
  });

  it("opens when the browser goes to a place inside", async () => {
    tall(3000);
    await setup();
    const long = await write("A very long story");
    const folded = long.querySelector<HTMLElement>("[style*=max-height]")!;
    fireEvent.scroll(folded);
    expect(button(long, t("issue.comment.showLess"))).toBeTruthy();
  });

  it("isn't folded for a few lines", async () => {
    tall(500);
    await setup();
    const fits = await write("A bit longer");
    expect(
      within(fits).queryByRole("button", { name: t("issue.comment.showAll") }),
    ).toBeNull();
  });
});
