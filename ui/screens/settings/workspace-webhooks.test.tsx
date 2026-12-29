// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorSentence } from "../../lib/errors.js";
import type { Role } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { ALICE, BOB, project, workspace } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import type {
  IncomingApi,
  Webhook,
  WebhookDelivery,
  WebhookInput,
  WebhooksApi,
} from "./webhooks-api.js";
import { WorkspaceWebhooks } from "./workspace-webhooks.js";

afterEach(cleanup);

const NOW = new Date("2026-12-05T12:00:00.000Z");
const hook = (over: Partial<Webhook> = {}): Webhook => ({
  id: "w1",
  name: "Team chat",
  host: "switchboard.example",
  form: "CHAT",
  events: ["ISSUE_ADDED", "STATUS_CHANGED"],
  onlyDone: false,
  internalComments: false,
  allProjects: true,
  projectIds: [],
  hiddenProjects: 0,
  hasSecret: false,
  paused: false,
  stopped: null,
  madeBy: ALICE,
  createdAt: "2026-12-01T00:00:00.000Z",
  lastAt: "2026-12-05T11:00:00.000Z",
  lastResult: "SENT",
  ...over,
});
const delivery = (over: Partial<WebhookDelivery> = {}): WebhookDelivery => ({
  id: "d1",
  at: "2026-12-05T11:00:00.000Z",
  event: "issue.added",
  issueKey: "API-13",
  issueId: "i1",
  result: "SENT",
  status: 200,
  reason: null,
  tries: 1,
  nextAt: null,
  ...over,
});

const noIncoming = {
  list: () => Promise.resolve([]),
} as unknown as IncomingApi;

function setup(
  webhooks: Webhook[] = [],
  options: {
    role?: Role | null;
    canKeepAddresses?: boolean;
    api?: Partial<WebhooksApi>;
    incoming?: IncomingApi;
  } = {},
) {
  const api = {
    list: vi.fn(() =>
      Promise.resolve({
        canKeepAddresses: options.canKeepAddresses ?? true,
        webhooks,
      }),
    ),
    deliveries: vi.fn(() => Promise.resolve([delivery()])),
    create: vi.fn(() => Promise.resolve(hook())),
    update: vi.fn((_id: string, _input: WebhookInput) =>
      Promise.resolve(hook()),
    ),
    pause: vi.fn(() => Promise.resolve(hook())),
    test: vi.fn(() => Promise.resolve(delivery({ event: "test" }))),
    remove: vi.fn(() => Promise.resolve()),
  };
  const open = project({ key: "API", name: "Interface" });
  open.header.id = "pr-open";
  const secret = project({ key: "SEC", name: "Security" });
  secret.header.id = "pr-secret";
  secret.state.global.restricted = true;
  renderInRouter(
    <WorkspaceWebhooks
      workspace={workspace({
        members: [
          { address: ALICE, handle: "alice", displayName: "Alice" },
          { address: BOB, handle: "bob", displayName: "Bob" },
        ],
      })}
      projects={[open, secret]}
      role={options.role === undefined ? "admin" : options.role}
      me={ALICE}
      api={{ ...api, incoming: options.incoming ?? noIncoming, ...options.api }}
      now={NOW}
    />,
  );
  return api;
}
const button = (name: string) => screen.findByRole("button", { name });
const more = async (item: string, name = "Team chat") => {
  await userEvent.click(await button(t("webhooks.more", { name })));
  await userEvent.click(await screen.findByRole("menuitem", { name: item }));
};

describe("Settings → Webhooks", () => {
  it("asks the server for nothing when the reader is a member", async () => {
    const api = setup([], { role: "member" });
    expect(await screen.findByText(t("webhooks.adminsOnly"))).toBeTruthy();
    expect(api.list).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: t("webhooks.add") }),
    ).toBeNull();
  });

  it("says in plain words that the server has no key, and offers no form", async () => {
    setup([], { canKeepAddresses: false });
    expect(await screen.findByText(t("webhooks.noKey"))).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: t("webhooks.add") }),
    ).toBeNull();
  });

  it("adds a chat webhook with the sensible events ticked", async () => {
    const api = setup();
    await userEvent.click(await button(t("webhooks.add")));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(t("webhooks.dialog.address.hint"))).toBeTruthy();
    expect(dialog.queryByLabelText(t("webhooks.dialog.secret"))).toBeNull();
    await userEvent.type(
      dialog.getByLabelText(t("webhooks.dialog.name")),
      "Team chat",
    );
    await userEvent.type(
      dialog.getByLabelText(t("webhooks.dialog.address")),
      "https://switchboard.example/webhooks/a/b",
    );
    await userEvent.click(
      dialog.getByRole("checkbox", { name: t("webhooks.dialog.onlyDone") }),
    );
    await userEvent.click(
      dialog.getByRole("button", { name: t("webhooks.dialog.add") }),
    );
    expect(api.create).toHaveBeenCalledWith({
      name: "Team chat",
      address: "https://switchboard.example/webhooks/a/b",
      form: "CHAT",
      events: ["ISSUE_ADDED", "STATUS_CHANGED", "ASSIGNED", "COMMENTED"],
      onlyDone: true,
      internalComments: false,
      allProjects: true,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it("takes a restricted project only when it is picked, and says what that means", async () => {
    const api = setup();
    await userEvent.click(await button(t("webhooks.add")));
    const dialog = within(await screen.findByRole("dialog"));
    expect(
      dialog.getByText(t("webhooks.dialog.projects.restrictedNote")),
    ).toBeTruthy();
    await userEvent.type(
      dialog.getByLabelText(t("webhooks.dialog.name")),
      "Vault",
    );
    await userEvent.type(
      dialog.getByLabelText(t("webhooks.dialog.address")),
      "https://hook.example/x",
    );
    await userEvent.click(
      dialog.getByRole("radio", { name: t("webhooks.dialog.projects.some") }),
    );
    const add = dialog.getByRole("button", { name: t("webhooks.dialog.add") });
    await userEvent.click(add);
    expect(dialog.getByRole("alert").textContent).toBe(
      t("webhooks.dialog.projects.none"),
    );
    expect(api.create).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole("checkbox", { name: /Security/ }));
    await userEvent.click(
      dialog.getByRole("radio", { name: t("webhooks.form.json") }),
    );
    await userEvent.type(
      dialog.getByLabelText(t("webhooks.dialog.secret")),
      "long-enough",
    );
    await userEvent.click(add);
    expect(api.create).toHaveBeenCalledWith(
      expect.objectContaining({
        form: "JSON",
        secret: "long-enough",
        allProjects: false,
        projectIds: ["pr-secret"],
      }),
    );
  });

  it("shows only the host when editing, and keeps the address and secret unless new ones are typed", async () => {
    const { update } = setup([
      hook({ form: "JSON", hasSecret: true, madeBy: BOB }),
    ]);
    await more(t("webhooks.edit"));
    const dialog = within(await screen.findByRole("dialog"));
    const address = dialog.getByLabelText<HTMLInputElement>(
      t("webhooks.dialog.address"),
    );
    expect(address.value).toBe("");
    expect(
      dialog.getByText(
        t("webhooks.dialog.address.kept", { host: "switchboard.example" }),
      ),
    ).toBeTruthy();
    expect(
      dialog.getByText(t("webhooks.dialog.takesOver", { name: "Bob" })),
    ).toBeTruthy();
    const save = dialog.getByRole("button", {
      name: t("webhooks.dialog.save"),
    });
    await userEvent.click(save);
    const [id, input] = update.mock.calls[0];
    expect(id).toBe("w1");
    expect(input).not.toHaveProperty("address");
    expect(input).not.toHaveProperty("secret");
  });

  it("shows the server's refusal in the dialog and keeps what was typed", async () => {
    setup([], {
      api: {
        create: () =>
          Promise.reject(
            Object.assign(new Error("x"), { code: "WEBHOOK_ADDRESS_INVALID" }),
          ),
      },
    });
    await userEvent.click(await button(t("webhooks.add")));
    const dialog = within(await screen.findByRole("dialog"));
    const name = dialog.getByLabelText<HTMLInputElement>(
      t("webhooks.dialog.name"),
    );
    await userEvent.type(name, "A");
    await userEvent.type(
      dialog.getByLabelText(t("webhooks.dialog.address")),
      "https://10.0.0.1/",
    );
    await userEvent.click(
      dialog.getByRole("button", { name: t("webhooks.dialog.add") }),
    );
    expect((await dialog.findByRole("alert")).textContent).toBe(
      errorSentence("WEBHOOK_ADDRESS_INVALID"),
    );
    expect(name.value).toBe("A");
  });

  it("says whose role is gone, and lets another admin take it over", async () => {
    const api = setup([hook({ madeBy: BOB, stopped: "MAKER_LEFT" })]);
    expect(
      await screen.findByText(t("webhooks.stopped.maker", { name: "Bob" })),
    ).toBeTruthy();
    await userEvent.click(await button(t("webhooks.takeOver")));
    expect(api.update).toHaveBeenCalledWith("w1", {});
  });

  it("sends a test and says how it went", async () => {
    const api = setup([hook()]);
    const test = await button(t("webhooks.test.label", { name: "Team chat" }));
    await userEvent.click(test);
    expect(await screen.findByText(t("webhooks.test.sent"))).toBeTruthy();
    api.test.mockResolvedValueOnce(
      delivery({ result: "FAILED", reason: "The address answered 404." }),
    );
    await userEvent.click(test);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "The address answered 404.",
    );
  });

  it("pauses, resumes, and removes only after asking", async () => {
    const api = setup([
      hook(),
      hook({ id: "w2", name: "Robot", paused: true }),
    ]);
    await more(t("webhooks.pause"));
    expect(api.pause).toHaveBeenCalledWith("w1", true);
    await more(t("webhooks.resume"), "Robot");
    expect(api.pause).toHaveBeenLastCalledWith("w2", false);
    await more(t("webhooks.remove"));
    expect(api.remove).not.toHaveBeenCalled();
    await userEvent.click(await button(t("webhooks.remove.confirm")));
    expect(api.remove).toHaveBeenCalledWith("w1");
  });

  it("lists the deliveries with issue, result and reason", async () => {
    setup([hook()], {
      api: {
        deliveries: () =>
          Promise.resolve([
            delivery(),
            delivery({
              id: "d2",
              event: "issue.commented",
              issueKey: null,
              issueId: null,
              result: "WAITING",
              reason: "No answer in time.",
              tries: 2,
              nextAt: "2026-12-05T12:05:00.000Z",
            }),
          ]),
      },
    });
    await more(t("webhooks.deliveries"));
    const rows = within(await screen.findByRole("dialog")).findAllByRole(
      "listitem",
    );
    const [first, second] = await rows;
    expect(
      within(first).getByRole("link", { name: "API-13" }).getAttribute("href"),
    ).toContain("/issue/API-13");
    expect(first.textContent).toContain(t("webhooks.deliveries.sent"));
    expect(second.textContent).toContain(t("webhooks.deliveries.hidden"));
    expect(second.textContent).toContain("No answer in time.");
    expect(second.textContent).toContain(
      t("webhooks.deliveries.tries", { count: 2 }),
    );
  });

  it("explains that webhooks need a server when api is unavailable", async () => {
    renderInRouter(
      <WorkspaceWebhooks
        workspace={workspace({
          members: [{ address: ALICE, handle: "alice", displayName: "Alice" }],
        })}
        projects={[]}
        role="admin"
        me={ALICE}
        api={undefined}
        now={NOW}
      />,
    );
    expect(await screen.findByText(t("webhooks.noServer"))).toBeTruthy();
    expect(screen.queryByText(t("webhooks.loading"))).toBeNull();
    expect(errorSentence("WEBHOOK_NO_KEY")).toBe(
      "Webhooks aren't set up on this server yet. Ask the person who runs it to set an encryption key (ISSUEYARD_TOKEN_KEY).",
    );
  });
});
