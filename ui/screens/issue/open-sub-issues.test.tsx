// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Issue } from "document-models/issue";
import { Project } from "document-models/project";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  AT,
  BOB,
  BOT,
  apply,
  issue,
  project,
  signed,
  workspace,
} from "../testing/documents.js";
import { renderIssue } from "../testing/issue-harness.js";
import { openSubIssues } from "./open-sub-issues.js";

vi.setConfig({ testTimeout: 30_000 });

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(cleanup);

const iy = project({ key: "IY" });
const members = [
  { address: ALICE, handle: "alice", displayName: "Alice" },
  { address: BOB, handle: "bob", displayName: "Bob" },
];
const parent = () => issue({ projectId: iy.header.id, number: 1 });
const child = (
  parentId: string,
  number: number,
  statusId = "iy-todo",
  more: unknown[] = [],
) =>
  apply(Issue, issue({ projectId: iy.header.id, number, statusId }), [
    Issue.actions.setParent({ parentId, at: AT }),
    ...more,
  ]);

async function pickStatus(name: string) {
  const user = userEvent.setup();
  const [control] = await screen.findAllByRole("button", {
    name: t("issue.property.status"),
  });
  await user.click(control);
  await user.click(await screen.findByRole("option", { name }));
  return user;
}

it("counts the sub-issues right under an issue that are open, unless the project closes them too", () => {
  const top = parent();
  const { id } = top.header;
  const open = child(id, 2);
  const issues = [
    top,
    open,
    child(id, 3, "iy-done"),
    child(id, 4, "iy-canceled"),
    child(id, 5, "iy-todo", [Issue.actions.archive({ at: AT })]),
    child(open.header.id, 6),
  ];
  expect(openSubIssues(id, { issues, projects: [iy] })).toEqual([
    { id: open.header.id, key: "IY-2", title: "Fix login redirect" },
  ]);
  const { automation } = iy.state.global;
  const closing = apply(Project, iy, [
    Project.actions.setAutomation({
      automation: { ...automation, closeChildrenWhenParentCloses: true },
      at: AT,
    }),
  ]);
  expect(openSubIssues(id, { issues, projects: [closing] })).toEqual([]);
});

it("asks before a parent is set to Done while a sub-issue is open, and for nothing else", async () => {
  const top = parent();
  const open = child(top.header.id, 2);
  const harness = renderIssue({
    issue: top,
    issues: [open, child(top.header.id, 3, "iy-done")],
    projects: [iy],
    workspace: workspace({ members }),
  });
  const statusId = () => harness.issue().state.global.statusId;
  await pickStatus("In Progress");
  expect(screen.queryByRole("dialog", { name: /still open/ })).toBeNull();
  expect(statusId()).toBe("iy-in-progress");

  let user = await pickStatus("Done");
  let dialog = await screen.findByRole("dialog", {
    name: t("issue.done.title", { count: 1 }),
  });
  expect(within(dialog).getByText("IY-2")).toBeTruthy();
  expect(within(dialog).queryByText("IY-3")).toBeNull();
  await user.click(within(dialog).getByText(t("issue.done.cancel")));
  expect(statusId()).toBe("iy-in-progress");

  user = await pickStatus("Done");
  dialog = await screen.findByRole("dialog", { name: /still open/ });
  await user.click(
    within(dialog).getByText(t("issue.done.submit", { status: "Done" })),
  );
  await waitFor(() => expect(statusId()).toBe("iy-done"));
});

it("says in the history who had a bot make a change", async () => {
  const moved = Issue.actions.setStatus({
    statusId: "iy-in-progress",
    sortKey: "a0",
    at: AT,
  });
  const api = new FakeIndexApi();
  api.signedFor = [
    { actionId: moved.id, address: BOB, through: "through the bot Helper" },
  ];
  const byBot = signed(moved, BOT);
  byBot.context!.signer!.app.key = "did:key:bot";
  renderIssue({
    issue: Issue.reducer(parent(), byBot),
    projects: [iy],
    workspace: workspace({ members }),
    api,
  });
  expect(await screen.findByText("Bob, through the bot Helper")).toBeTruthy();
  expect(screen.queryByText(t("issue.actor.system"))).toBeNull();
  const asked = api.calls.filter(({ method }) => method === "issueSignedFor");
  expect(asked).toHaveLength(1);
});
