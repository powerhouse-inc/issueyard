// @vitest-environment happy-dom
import { useEffect, useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { Issue } from "document-models/issue";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../components/ui/tooltip.js";
import { IndexApiProvider } from "../../lib/use-index-api.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import { issueKey } from "../../lib/workspace.js";
import type {
  ProjectDocument,
  Role,
  IssueAction,
  WorkspaceData,
} from "../../lib/workspace.js";
import { CreateProjectHost } from "../project/create-project-host.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { t } from "../../strings/index.js";
import { ALICE, BOT, project, issue, workspace } from "../testing/documents.js";
import { heldAttachments } from "../testing/held-attachments.js";
import { renderIssue } from "../testing/issue-harness.js";
import type { AttachmentService } from "./attach.js";
import { NewIssueDialog, type NewIssuePrefill } from "./new-issue-dialog.js";
import { resetUploads } from "./uploads.js";
import { CreatedToast } from "./new-issue-host.js";
import type { IssueWriter } from "./writer.js";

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
});

const AT = "2026-12-01T10:00:00.000Z";

const acme = () =>
  workspace({ members: [{ address: ALICE, handle: "alice" }] });

function setup(ws = acme(), prefill: NewIssuePrefill = {}) {
  const iy = project({ key: "IY", name: "Harbour website" });
  const others = [
    issue({ projectId: iy.header.id, sortKey: "a0" }),
    issue({ projectId: iy.header.id, sortKey: "Zz" }),
  ];
  const log: string[] = [];
  const created: IssueAction[][] = [];
  const writer: IssueWriter = {
    newIssueId: () => Promise.resolve("new-1"),
    createIssue: (input) => {
      log.push("create");
      created.push(input.actions);
      return Promise.resolve();
    },
    execute: () => Promise.resolve(),
    moveNode: () => Promise.resolve(),
  };
  const up = heldAttachments();
  const onCreated = vi.fn();
  const onOpenIssue = vi.fn();
  const view = (
    <NewIssueDialog
      open
      onOpenChange={() => undefined}
      prefill={{ projectId: iy.header.id, ...prefill }}
      workspace={ws}
      projects={[iy]}
      issues={others}
      driveId="drive"
      folders={new Map()}
      me={ALICE}
      role="owner"
      writer={writer}
      service={up.service}
      onCreated={onCreated}
      onOpenIssue={onOpenIssue}
    />
  );
  const result = render(<TooltipProvider>{view}</TooltipProvider>);
  return { up, log, created, onCreated, onOpenIssue, others, result };
}

const drop = (file: File) =>
  fireEvent.drop(screen.getByRole("dialog"), {
    dataTransfer: { files: [file], types: ["Files"] },
  });

describe("the new-issue dialog", () => {
  // AC 05-1
  it("creates from a title and Enter, in the default unstarted status with no priority, above every key of that status", async () => {
    const { created, onCreated } = setup();
    await userEvent.type(
      screen.getByLabelText(t("issue.title")),
      "Fix login redirect{Enter}",
    );
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    const init = created[0][0];
    expect(init.type).toBe("INIT_ISSUE");
    const input = init.input as {
      statusId: string;
      priority: string;
      sortKey: string;
      title: string;
    };
    expect(input).toMatchObject({
      statusId: "iy-todo",
      priority: "NONE",
      title: "Fix login redirect",
    });
    expect(input.sortKey < "Zz" && input.sortKey < "a0").toBe(true);
  });

  const file = (name: string) => new File(["x"], name, { type: "image/png" });
  const create = () =>
    userEvent.type(
      screen.getByLabelText(t("issue.title")),
      "With files{Enter}",
    );
  const type = (action: IssueAction) => action.type;

  // AC 05-28
  it("uploads files while the issue is written, and creates it with them once all are up", async () => {
    const { up, log, created } = setup();
    drop(file("a.png"));
    drop(file("b.png"));
    await waitFor(() => expect(up.names()).toEqual(["a.png", "b.png"]));
    await create();
    const waiting = screen.getByRole<HTMLButtonElement>("button", {
      name: t("uploads.wait.button", { count: 2 }),
    });
    expect(waiting.disabled).toBe(true);
    expect(screen.getByText(t("uploads.wait.create"))).toBeTruthy();
    act(() => up.finish("a.png"));
    await screen.findByRole("button", {
      name: t("uploads.wait.button", { count: 1 }),
    });
    expect(log).toEqual([]);

    act(() => up.finish("b.png"));
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0].map(type)).toEqual([
      "INIT_ISSUE",
      "ADD_ATTACHMENT",
      "ADD_ATTACHMENT",
    ]);
    expect(created[0][1].input).toMatchObject({
      ref: "attachment://v1:a.png",
      name: "a.png",
      sizeBytes: 1,
    });
  });

  it("doesn't create it without a file that failed, until that was tried again or removed", async () => {
    const { up, created } = setup();
    drop(file("a.png"));
    drop(file("b.png"));
    await waitFor(() => expect(up.names()).toEqual(["a.png", "b.png"]));
    await create();
    act(() => {
      up.fail("a.png");
      up.fail("b.png");
    });
    expect(
      await screen.findByText(t("uploads.wait.failed", { count: 2 })),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", {
        name: t("uploads.again.name", { name: "a.png" }),
      }),
    );
    await userEvent.click(
      screen.getByRole("button", {
        name: t("uploads.remove", { name: "b.png" }),
      }),
    );
    await waitFor(() => expect(up.names()).toEqual(["a.png"]));
    act(() => up.finish("a.png"));
    // It was held back: someone has to ask for it again.
    const button = await screen.findByRole("button", {
      name: t("issue.new.create"),
    });
    expect(created).toEqual([]);
    await userEvent.click(button);
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0].map(type)).toEqual(["INIT_ISSUE", "ADD_ATTACHMENT"]);
  });

  it("keeps the files with the draft when it is closed, and lets go of them when that is discarded", async () => {
    const ws = acme();
    const first = setup(ws);
    drop(file("a.png"));
    await waitFor(() => expect(first.up.names()).toEqual(["a.png"]));
    first.result.unmount();
    setup(ws);
    expect(await screen.findByText("a.png")).toBeTruthy();
    expect(screen.queryByText(/Files lost on reload/)).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: t("issue.new.discard") }),
    );
    expect(screen.queryByText("a.png")).toBeNull();
    expect(first.up.names()).toEqual([]);
  });
});

describe("an issue that is already there", () => {
  const type = (title: string) =>
    userEvent.type(screen.getByLabelText(t("issue.title")), title);

  it("is named under the title while it is typed, and opens", async () => {
    const { onOpenIssue, others } = setup();
    expect(document.activeElement).toBe(
      screen.getByLabelText(t("issue.title")),
    );
    await type("Something else");
    expect(screen.queryByText(t("issue.new.similar"))).toBeNull();
    await type("{Control>}a{/Control}Login redirects need fixing");
    expect(await screen.findByText(t("issue.new.similar"))).toBeTruthy();
    expect(
      screen.getByText(t("issue.new.similar.more", { count: 1 })),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: /^Open .*Fix login redirect$/ }),
    );
    expect(onOpenIssue).toHaveBeenCalledWith(
      issueKey("IY", null, others[0].header.id),
    );
  });

  it("can be related to the new one instead, and let go again", async () => {
    const { created, onCreated, others } = setup();
    await type("Fix the login redirect");
    const relate = () =>
      screen.getByRole("button", {
        name: t("issue.new.similar.relateTo", {
          key: issueKey("IY", null, others[0].header.id),
        }),
      });
    await waitFor(relate);
    await userEvent.click(relate());
    await userEvent.click(
      screen.getByRole("button", { name: t("issue.new.unrelate") }),
    );
    await userEvent.click(relate());
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(created[0][1]).toMatchObject({
      type: "ADD_RELATION",
      input: { kind: "RELATES", targetIssueId: others[0].header.id },
    });
  });
});

describe("the properties of a new issue", () => {
  const button = (name: string) => screen.queryByRole("button", { name });
  const more = () => button(t("issue.new.more"));

  it("shows five, and the others behind More, which stays as it was left", async () => {
    const first = setup();
    expect(button("Project: Harbour website")).toBeTruthy();
    for (const name of [
      "Status: Todo",
      "Priority",
      "Assignee",
      "Labels",
      "Due date",
    ])
      expect(button(name)).toBeTruthy();
    expect(button("Start date")).toBeNull();
    expect(button("Parent")).toBeNull();
    await userEvent.click(more()!);
    expect(button("Start date")).toBeTruthy();
    expect(button("Parent")).toBeTruthy();
    first.result.unmount();
    setup();
    expect(button("Start date")).toBeTruthy();
    await userEvent.click(button(t("issue.new.less"))!);
    expect(button("Start date")).toBeNull();
  });

  it("shows a folded one that has a value, and says name and value", () => {
    const year = new Date().getFullYear();
    setup(acme(), {
      priority: "HIGH",
      startDate: `${year}-01-02`,
      dueDate: `${year}-01-05`,
    });
    expect(more()).toBeTruthy();
    expect(button("Priority: High")?.textContent).toBe("High");
    expect(button("Start date: Jan 2")?.textContent).toBe("StartJan 2");
    expect(button("Due date: Jan 5")?.textContent).toBe("DueJan 5");
  });

  it("works where the browser keeps nothing", async () => {
    const refuse = () => {
      throw new Error("no storage");
    };
    vi.stubGlobal("localStorage", {
      getItem: refuse,
      setItem: refuse,
      removeItem: refuse,
      clear: () => undefined,
    });
    try {
      setup();
      await userEvent.click(more()!);
      expect(button("Start date")).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("Discard draft", () => {
  const discard = () =>
    screen.queryByRole("button", { name: t("issue.new.discard") });

  it("shows once there is something to discard, and goes when that is gone", async () => {
    setup();
    expect(discard()).toBeNull();
    await userEvent.type(screen.getByLabelText(t("issue.title")), "Half");
    await userEvent.click(discard()!);
    expect(discard()).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Priority" }));
    await userEvent.click(
      await screen.findByRole("option", { name: t("priority.high") }),
    );
    await userEvent.click(discard()!);
    expect(screen.getByRole("button", { name: "Priority" })).toBeTruthy();
    expect(discard()).toBeNull();
  });

  it("doesn't count what the dialog was opened with", () => {
    setup(acme(), {
      priority: "HIGH",
      assignees: [ALICE],
      dueDate: "2026-12-24",
    });
    expect(discard()).toBeNull();
  });
});

describe("the new-issue dialog on a phone", () => {
  const width = window.innerWidth;
  afterEach(() => {
    window.innerWidth = width;
  });

  it("has one Create button, before the title, which creates", async () => {
    window.innerWidth = 390;
    const { created } = setup();
    const create = screen.getByRole<HTMLButtonElement>("button", {
      name: t("issue.new.create"),
    });
    const title = screen.getByLabelText(t("issue.title"));
    expect(
      create.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(create.disabled).toBe(true);
    expect(
      screen.getAllByRole("button", { name: t("issue.close") }),
    ).toHaveLength(1);
    await userEvent.type(title, "From a phone");
    await userEvent.click(create);
    await waitFor(() => expect(created).toHaveLength(1));
  });
});

describe("the provisional key", () => {
  // AC 05-3
  it("shows IY-·xxxx until ASSIGN_NUMBER arrives, then IY-n in the panel and the open toast, without a reload", async () => {
    const ws = workspace({ members: [{ address: ALICE, handle: "alice" }] });
    const iy = project({ key: "IY" });
    const fresh = issue({ projectId: iy.header.id, number: null });
    const h = renderIssue({ issue: fresh, projects: [iy], workspace: ws });
    await screen.findByRole("region", { name: t("issue.activity.title") });
    const data = (): WorkspaceData => ({
      driveId: "drive",
      slug: "acme",
      workspace: ws,
      projects: [iy],
      issues: h.issues(),
      plans: [],
      me: ALICE,
      role: "owner",
      roleFor: () => "owner",
      folders: new Map(),
    });
    const toast = render(
      <TooltipProvider>
        <WorkspaceProvider data={data()}>
          <CreatedToast id={fresh.header.id} onOpen={() => undefined} />
        </WorkspaceProvider>
      </TooltipProvider>,
    );
    const provisional = `IY-·${fresh.header.id.slice(0, 4)}`;
    expect(
      document.querySelectorAll(
        `[data-issue-key="${provisional}"][data-provisional]`,
      ),
    ).toHaveLength(2);
    act(() =>
      h.remote(
        fresh.header.id,
        Issue.actions.assignNumber({
          projectId: iy.header.id,
          number: 5,
          at: AT,
        }),
        BOT,
      ),
    );
    toast.rerender(
      <TooltipProvider>
        <WorkspaceProvider data={data()}>
          <CreatedToast id={fresh.header.id} onOpen={() => undefined} />
        </WorkspaceProvider>
      </TooltipProvider>,
    );
    expect(document.querySelectorAll('[data-issue-key="IY-5"]')).toHaveLength(
      2,
    );
    expect(
      document.querySelectorAll(`[data-issue-key="${provisional}"]`),
    ).toHaveLength(0);
  });
});

describe("a new issue with no open project", () => {
  const writer: IssueWriter = {
    newIssueId: () => Promise.resolve("new-1"),
    createIssue: () => Promise.resolve(),
    execute: () => Promise.resolve(),
    moveNode: () => Promise.resolve(),
  };
  const service: AttachmentService = {
    available: true,
    prepare: () => Promise.reject(new Error("no files")),
  };

  function dialog(
    ws: ReturnType<typeof workspace>,
    projects: ProjectDocument[],
    role: Role,
  ) {
    return (
      <NewIssueDialog
        open
        onOpenChange={() => undefined}
        prefill={{}}
        workspace={ws}
        projects={projects}
        issues={[]}
        driveId="drive"
        folders={new Map()}
        me={ALICE}
        role={role}
        writer={writer}
        service={service}
        onCreated={() => undefined}
      />
    );
  }

  // AC 05-35
  it("returns to the draft with the new project and the typed title after Create project", async () => {
    const ws = workspace({ members: [{ address: ALICE, handle: "alice" }] });
    const seed = project({ key: "OLD", name: "Old" });
    const typed = render(
      <TooltipProvider>{dialog(ws, [seed], "owner")}</TooltipProvider>,
    );
    await userEvent.type(screen.getByLabelText(t("issue.title")), "Keep this");
    typed.unmount();

    const arrived = project({ key: "IY", name: "Tracker" });
    const box = {
      projects: [] as ProjectDocument[],
      redraw: () => {},
    };
    const api = new FakeIndexApi();
    function Page() {
      const [, bump] = useState(0);
      useEffect(() => {
        box.redraw = () => bump((n) => n + 1);
      });
      return (
        <IndexApiProvider api={api}>
          <CreateProjectHost>
            <TooltipProvider>
              {dialog(ws, box.projects, "owner")}
            </TooltipProvider>
          </CreateProjectHost>
        </IndexApiProvider>
      );
    }
    const root = createRootRoute();
    const router = createRouter({
      routeTree: root.addChildren([
        createRoute({
          getParentRoute: () => root,
          path: "/",
          component: Page,
        }),
      ]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    render(<RouterProvider router={router} />);

    expect(
      await screen.findByRole("dialog", { name: t("project.first.title") }),
    ).toBeTruthy();
    expect(screen.getByText(t("issue.new.needsProject"))).toBeTruthy();
    expect(screen.queryByLabelText(t("issue.title"))).toBeNull();

    await userEvent.click(
      screen.getByRole("button", { name: t("project.first.action") }),
    );
    const creating = await screen.findByRole("dialog", {
      name: t("project.create.title"),
    });
    await userEvent.type(
      within(creating).getByLabelText(t("project.create.name")),
      "Tracker",
    );
    const key = within(creating).getByLabelText(t("project.create.key"));
    await userEvent.clear(key);
    await userEvent.type(key, "IY");
    await userEvent.click(
      within(creating).getByRole("button", {
        name: t("project.create.submit"),
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: t("project.create.title") }),
      ).toBeNull(),
    );

    box.projects = [arrived];
    act(() => box.redraw());
    expect(await screen.findByLabelText(t("issue.title"))).toHaveProperty(
      "value",
      "Keep this",
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Project: Tracker" }).textContent,
      ).toContain("IY"),
    );
    expect(screen.getByRole("button", { name: "Status: Todo" })).toBeTruthy();
  });

  // AC 05-35
  it("tells a member to ask an admin and offers no button", () => {
    const ws = workspace({ members: [{ address: ALICE, handle: "alice" }] });
    render(<TooltipProvider>{dialog(ws, [], "member")}</TooltipProvider>);
    expect(
      screen.getByRole("dialog", { name: t("project.first.title") }),
    ).toBeTruthy();
    expect(screen.getByText(t("issue.new.needsProject"))).toBeTruthy();
    expect(screen.getByText(t("issue.new.askAdmin"))).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: t("project.first.action") }),
    ).toBeNull();
  });
});
