// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { t } from "../../strings/index.js";
import { ALICE, BOB, project, workspace } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import { IncomingWebhooks } from "./incoming-webhooks.js";
import type {
  IncomingDelivery,
  IncomingInput,
  IncomingWebhook,
} from "./webhooks-api.js";

afterEach(cleanup);

const NOW = new Date("2026-12-05T12:00:00.000Z");
const ADDRESS = "https://yard.example/api/hooks/a-secret-token";
const hook = (over: Partial<IncomingWebhook> = {}): IncomingWebhook => ({
  id: "w1",
  name: "Monitoring",
  projectId: "pr-api",
  statusId: null,
  priority: "NONE",
  labelIds: [],
  assignee: null,
  hasSecret: false,
  paused: false,
  stopped: null,
  madeBy: ALICE,
  createdAt: "2026-12-01T00:00:00.000Z",
  lastAt: "2026-12-05T11:00:00.000Z",
  lastResult: "ADDED",
  ...over,
});
const delivery = (over: Partial<IncomingDelivery> = {}): IncomingDelivery => ({
  id: "d1",
  at: "2026-12-05T11:00:00.000Z",
  result: "ADDED",
  reason: null,
  issueKey: "API-12",
  issueId: "i1",
  count: 1,
  ...over,
});

function setup(
  webhooks: IncomingWebhook[] = [],
  deliveries: IncomingDelivery[] = [],
) {
  const made = { webhook: hook(), address: ADDRESS };
  const api = {
    list: vi.fn(() => Promise.resolve(webhooks)),
    deliveries: vi.fn(() => Promise.resolve(deliveries)),
    create: vi.fn((_input: IncomingInput) => Promise.resolve(made)),
    update: vi.fn((_id: string, _input: IncomingInput) =>
      Promise.resolve(hook()),
    ),
    renew: vi.fn((_id: string) => Promise.resolve(made)),
    pause: vi.fn((_id: string, _paused: boolean) => Promise.resolve(hook())),
    remove: vi.fn((_id: string) => Promise.resolve()),
  };
  const open = project({ key: "API", name: "Interface" });
  open.header.id = "pr-api";
  const secret = project({ key: "SEC", name: "Security" });
  secret.header.id = "pr-secret";
  secret.state.global.restricted = true;
  renderInRouter(
    <IncomingWebhooks
      api={api}
      workspace={workspace({
        members: [
          { address: ALICE, handle: "alice", displayName: "Alice" },
          { address: BOB, handle: "bob", displayName: "Bob" },
        ],
      })}
      projects={[open, secret]}
      me={ALICE}
      now={NOW}
    />,
  );
  return api;
}
const button = (name: string) => screen.findByRole("button", { name });
const more = async (item: string) => {
  await userEvent.click(
    await button(t("webhooks.more", { name: "Monitoring" })),
  );
  await userEvent.click(await screen.findByRole("menuitem", { name: item }));
};

describe("Webhooks → Coming in", () => {
  it("adds one, and shows its address once with ready examples", async () => {
    const api = setup();
    expect(await screen.findByText(t("incoming.empty"))).toBeTruthy();
    await userEvent.click(await button(t("incoming.add")));
    const dialog = within(await screen.findByRole("dialog"));
    await userEvent.type(
      dialog.getByLabelText(t("incoming.dialog.name")),
      "Monitoring",
    );
    // The only project it could add to is picked, a restricted one isn't.
    expect(
      dialog.getByRole("combobox", { name: t("incoming.dialog.project") })
        .textContent,
    ).toBe("Interface");
    await userEvent.click(
      dialog.getByRole("button", { name: t("incoming.add") }),
    );
    expect(api.create).toHaveBeenCalledWith({
      name: "Monitoring",
      projectId: "pr-api",
      statusId: null,
      priority: "NONE",
      labelIds: [],
      assignee: null,
    });
    const address = await screen.findByLabelText<HTMLInputElement>(
      t("incoming.address"),
    );
    expect(address.value).toBe(ADDRESS);
    expect(screen.getByRole("dialog").textContent).toContain(
      `curl -H 'content-type: application/json' ${ADDRESS}`,
    );
    expect(await button(t("incoming.address.copy"))).toBeTruthy();
    await userEvent.click(await button(t("incoming.address.done")));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.body.textContent).not.toContain(ADDRESS);
  });

  it("looks again when somebody comes back from trying it out", async () => {
    const api = setup([hook({ lastAt: null, lastResult: null })]);
    expect(await screen.findByText(t("incoming.last.none"))).toBeTruthy();
    api.list.mockResolvedValue([hook()]);
    fireEvent.focus(window);
    await waitFor(() =>
      expect(screen.queryByText(t("incoming.last.none"))).toBeNull(),
    );
  });

  it("makes a new address only after a question", async () => {
    const api = setup([hook()]);
    await more(t("incoming.renew"));
    expect(await screen.findByText(t("incoming.renew.body"))).toBeTruthy();
    expect(api.renew).not.toHaveBeenCalled();
    await userEvent.click(await button(t("incoming.renew.confirm")));
    expect(api.renew).toHaveBeenCalledWith("w1");
    expect(
      (await screen.findByLabelText<HTMLInputElement>(t("incoming.address")))
        .value,
    ).toBe(ADDRESS);
  });

  it("shows how to use it without its address, which nobody knows any more", async () => {
    setup([hook()]);
    await more(t("incoming.howTo"));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain(t("incoming.address.placeholder"));
    expect(within(dialog).queryByLabelText(t("incoming.address"))).toBeNull();
  });

  it("pauses, changes and removes", async () => {
    const api = setup([hook()]);
    await more(t("webhooks.pause"));
    expect(api.pause).toHaveBeenCalledWith("w1", true);
    await more(t("webhooks.edit"));
    const dialog = within(await screen.findByRole("dialog"));
    await userEvent.type(
      dialog.getByLabelText(t("incoming.dialog.secret")),
      "long-enough",
    );
    await userEvent.click(
      dialog.getByRole("button", { name: t("webhooks.dialog.save") }),
    );
    expect(api.update).toHaveBeenCalledWith(
      "w1",
      expect.objectContaining({ name: "Monitoring", secret: "long-enough" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await more(t("webhooks.remove"));
    await userEvent.click(await button(t("webhooks.remove.confirm")));
    expect(api.remove).toHaveBeenCalledWith("w1");
  });

  it("says why it stopped, and lets another admin take it over", async () => {
    const api = setup([hook({ stopped: "MAKER_LEFT", madeBy: BOB })]);
    expect(
      await screen.findByText(t("incoming.stopped.maker", { name: "Bob" })),
    ).toBeTruthy();
    await userEvent.click(await button(t("webhooks.takeOver")));
    expect(api.update).toHaveBeenCalledWith("w1", {});
  });

  it("asks for another project when its own is gone", async () => {
    const api = setup([hook({ stopped: "PROJECT_GONE", projectId: null })]);
    await userEvent.click(await button(t("incoming.pickProject")));
    const dialog = within(await screen.findByRole("dialog"));
    await userEvent.click(
      dialog.getByRole("button", { name: t("webhooks.dialog.save") }),
    );
    expect(dialog.getByRole("alert").textContent).toBe(
      t("incoming.dialog.project.pick"),
    );
    expect(api.update).not.toHaveBeenCalled();
  });

  it("lists what became of each delivery", async () => {
    setup(
      [hook()],
      [
        delivery(),
        delivery({ id: "d2", result: "THERE" }),
        delivery({
          id: "d3",
          result: "REFUSED",
          reason: "The signature is wrong.",
          issueKey: null,
          issueId: null,
          count: 3,
        }),
        delivery({ id: "d4", issueKey: null, issueId: null }),
      ],
    );
    await more(t("webhooks.deliveries"));
    const list = await screen.findByRole("list", {
      name: t("webhooks.deliveries"),
    });
    const rows = within(list)
      .getAllByRole("listitem")
      .map((row) => row.textContent);
    expect(rows[0]).toContain("Added · API-12");
    expect(rows[1]).toContain("Already there · API-12");
    expect(rows[2]).toContain("Refused");
    expect(rows[2]).toContain("The signature is wrong. · 3 times");
    expect(rows[3]).toContain(t("webhooks.deliveries.hidden"));
    expect(within(list).getAllByRole("link", { name: "API-12" })).toHaveLength(
      2,
    );
  });

  it("shows signing instructions in the guide only when the webhook has a secret", async () => {
    setup([hook({ hasSecret: false })]);
    await more(t("incoming.howTo"));
    const unsigned = await screen.findByRole("dialog");
    expect(unsigned.textContent).not.toContain("X-Hub-Signature-256");
    await userEvent.click(await button(t("incoming.address.done")));
    cleanup();

    setup([hook({ hasSecret: true })]);
    await more(t("incoming.howTo"));
    const signed = await screen.findByRole("dialog");
    expect(signed.textContent).toContain("X-Hub-Signature-256");
    expect(signed.textContent).toContain("openssl dgst -sha256 -hmac");
  });

  it("shows the moved reason without saying 'can't open' and omits dangling separators for unnumbered issues", async () => {
    setup(
      [hook()],
      [
        delivery({
          id: "d-moved",
          result: "THERE",
          reason: "The issue is in another project now.",
          issueKey: null,
          issueId: null,
        }),
        delivery({
          id: "d-unnumbered",
          result: "ADDED",
          issueKey: null,
          issueId: "i-unnumbered",
        }),
      ],
    );
    await more(t("webhooks.deliveries"));
    const list = await screen.findByRole("list", {
      name: t("webhooks.deliveries"),
    });
    const rows = within(list)
      .getAllByRole("listitem")
      .map((row) => row.textContent ?? "");
    expect(rows[0]).toContain("Already there");
    expect(rows[0]).toContain("The issue is in another project now.");
    expect(rows[0]).not.toContain(t("webhooks.deliveries.hidden"));
    expect(rows[1]).not.toContain("Added · ");
  });
});
