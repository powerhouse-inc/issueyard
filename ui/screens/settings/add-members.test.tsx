// @vitest-environment happy-dom
// Settings → Members where the workspace is a drive on a server: owners and
// admins add people by wallet address, and whoever was added and hasn't come
// has a list of their own (04 "Adding people by address").
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { errorSentence } from "../../lib/errors.js";
import { ADD_MEMBERS_MAX } from "../../lib/wallet-addresses.js";
import type { Role } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { ALICE, BOB, workspace } from "../testing/documents.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { WorkspaceMembers } from "./workspace-members.js";

afterEach(cleanup);

const CAROL = "0xca50100000000000000000000000000000000003";
const DAVE = "0xDa7e000000000000000000000000000000000004";
const dave = DAVE.toLowerCase();
const LINK = "https://connect.example/d/yard";

const team = () =>
  workspace({
    members: [
      { address: ALICE, handle: "alice" },
      { address: BOB, handle: "bob" },
    ],
  });

function show(options: {
  api?: FakeIndexApi;
  me: string;
  roles: Record<string, Role>;
  added?: string[];
  byAddress?: boolean;
  advisory?: boolean;
}) {
  const api = options.api ?? new FakeIndexApi();
  const ws = team();
  render(
    <WorkspaceMembers
      workspace={ws}
      roleFor={(address) => options.roles[address.toLowerCase()] ?? null}
      role={options.roles[options.me] ?? null}
      me={options.me}
      api={api}
      advisory={options.advisory}
      added={options.added}
      byAddress={options.byAddress ?? true}
      link={LINK}
    />,
  );
  return { api, ws };
}

const addresses = () => screen.getByLabelText(t("members.add.addresses"));
const roleField = () =>
  screen.getByLabelText<HTMLSelectElement>(t("members.add.role"));
const submit = (count: number) =>
  screen.getByRole("button", { name: t("members.add.submit", { count }) });
const options = (select: HTMLElement) =>
  within(select)
    .getAllByRole("option")
    .map((option) => option.textContent);

describe("Workspace → Members, add people", () => {
  // AC 04-25
  it("adds pasted addresses once each with the chosen role, says who was added and who was here, and offers the link to send", async () => {
    const api = new FakeIndexApi();
    api.membersFake.held.set(BOB, "MEMBER");
    const { ws } = show({
      api,
      me: ALICE,
      roles: { [ALICE]: "owner", [BOB]: "member" },
    });
    fireEvent.change(addresses(), {
      target: { value: `${CAROL}\n${DAVE}, ${CAROL}; ${BOB}` },
    });
    fireEvent.change(roleField(), { target: { value: "admin" } });
    await userEvent.click(submit(3));
    await waitFor(() =>
      expect(api.calls.at(-1)).toEqual({
        method: "addMembers",
        input: {
          workspaceId: ws.header.id,
          addresses: [CAROL, dave, BOB],
          role: "ADMIN",
        },
      }),
    );
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain(
      t("members.add.done", { count: 2, role: t("role.admin") }),
    );
    expect(status.textContent).toContain(
      t("members.add.already", { count: 1, list: "bob" }),
    );
    // The field is empty for the next ones.
    expect((addresses() as HTMLTextAreaElement).value).toBe("");

    const written: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: (text: string) => {
          written.push(text);
          return Promise.resolve();
        },
      },
    });
    await userEvent.click(
      within(status).getByRole("button", { name: t("members.add.copyLink") }),
    );
    expect(written).toEqual([LINK]);
    await within(status).findByRole("button", {
      name: t("members.add.copied"),
    });
  });

  it("names what isn't a wallet address, and sends nothing until it is put right", async () => {
    const { api } = show({ me: ALICE, roles: { [ALICE]: "owner" } });
    fireEvent.change(addresses(), {
      target: { value: `${CAROL}\nanna.eth\n0x1234` },
    });
    await userEvent.click(submit(1));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      t("members.add.wrong", { count: 2, list: "anna.eth and 0x1234" }),
    );
    expect(addresses().getAttribute("aria-invalid")).toBe("true");
    expect(api.calls.some((call) => call.method === "addMembers")).toBe(false);

    // Typing takes the complaint away.
    fireEvent.change(addresses(), { target: { value: CAROL } });
    expect(screen.queryByRole("alert")).toBeNull();
    await userEvent.click(submit(1));
    await waitFor(() => expect(api.calls.at(-1)?.method).toBe("addMembers"));
  });

  it("asks for an address when there is none, and refuses more than the server takes at once", async () => {
    const { api } = show({ me: ALICE, roles: { [ALICE]: "owner" } });
    await userEvent.click(submit(0));
    expect((await screen.findByRole("alert")).textContent).toBe(
      t("members.add.none"),
    );
    const many = Array.from(
      { length: ADD_MEMBERS_MAX + 1 },
      (_, n) => `0x${(n + 1).toString(16).padStart(40, "0")}`,
    );
    fireEvent.change(addresses(), { target: { value: many.join("\n") } });
    await userEvent.click(submit(many.length));
    expect((await screen.findByRole("alert")).textContent).toBe(
      t("members.add.tooMany", { max: ADD_MEMBERS_MAX }),
    );
    expect(api.calls.some((call) => call.method === "addMembers")).toBe(false);
  });

  it("lets nobody give more than they have: Owner is offered to an owner only, and Guest not where nothing enforces roles", () => {
    show({ me: ALICE, roles: { [ALICE]: "owner" } });
    expect(options(roleField())).toEqual([
      t("role.owner"),
      t("role.admin"),
      t("role.member"),
      t("role.guest"),
    ]);
    expect(roleField().value).toBe("member");
    cleanup();

    show({ me: BOB, roles: { [ALICE]: "owner", [BOB]: "admin" } });
    expect(options(roleField())).toEqual([
      t("role.admin"),
      t("role.member"),
      t("role.guest"),
    ]);
    cleanup();

    show({ me: ALICE, roles: { [ALICE]: "owner" }, advisory: true });
    expect(options(roleField())).not.toContain(t("role.guest"));
  });

  it("shows the server's refusal in a sentence and keeps what was typed", async () => {
    const api = new FakeIndexApi();
    api.failNext("addMembers", "FORBIDDEN");
    show({ api, me: ALICE, roles: { [ALICE]: "owner" } });
    fireEvent.change(addresses(), { target: { value: CAROL } });
    await userEvent.click(submit(1));
    expect((await screen.findByRole("alert")).textContent).toBe(
      errorSentence("FORBIDDEN"),
    );
    expect((addresses() as HTMLTextAreaElement).value).toBe(CAROL);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("tells a member why there is no form, their role and whom to ask", () => {
    show({ me: BOB, roles: { [ALICE]: "owner", [BOB]: "member" } });
    expect(screen.queryByLabelText(t("members.add.addresses"))).toBeNull();
    expect(screen.getByRole("note").textContent).toBe(
      [
        t("members.add.notAllowed"),
        t("members.add.yourRole", { role: t("role.member") }),
        t("members.add.ask", { names: "alice" }),
      ].join(" "),
    );
  });

  it("shows no form where the workspace isn't a drive on a server", () => {
    show({ me: ALICE, roles: { [ALICE]: "owner" }, byAddress: false });
    expect(screen.queryByText(t("members.add.title"))).toBeNull();
    expect(screen.queryByLabelText(t("members.add.addresses"))).toBeNull();
  });
});

describe("Workspace → Members, added and not here yet", () => {
  const name = `${CAROL.slice(0, 6)}…${CAROL.slice(-4)}`;

  it("lists them apart from the members with their role, and lets an admin change it and take them out again", async () => {
    const { api, ws } = show({
      me: ALICE,
      roles: { [ALICE]: "owner", [BOB]: "member", [CAROL]: "admin" },
      added: [CAROL],
    });
    expect(
      screen.getByText(t("members.added.title", { count: 1 })),
    ).toBeTruthy();
    expect(
      screen.getByText(t("settings.workspace.members.count", { count: 2 })),
    ).toBeTruthy();
    expect(screen.getByText(t("members.added.badge"))).toBeTruthy();
    const role = screen.getByLabelText<HTMLSelectElement>(
      t("members.roleOf", { name }),
    );
    expect(role.value).toBe("admin");
    fireEvent.change(role, { target: { value: "guest" } });
    await waitFor(() =>
      expect(api.calls.at(-1)).toEqual({
        method: "setRole",
        input: { workspaceId: ws.header.id, address: CAROL, role: "GUEST" },
      }),
    );

    await userEvent.click(
      screen.getByRole("button", { name: t("members.more", { name }) }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", {
        name: t("members.removeFromWorkspace"),
      }),
    );
    expect(
      screen.getByText(t("members.added.remove.description", { name })),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: t("members.added.remove.confirm") }),
    );
    await waitFor(() =>
      expect(api.calls.at(-1)).toEqual({
        method: "removeMember",
        input: { workspaceId: ws.header.id, address: CAROL },
      }),
    );
  });

  it("shows them to a member without controls", () => {
    show({
      me: BOB,
      roles: { [ALICE]: "owner", [BOB]: "member", [CAROL]: "guest" },
      added: [CAROL],
    });
    expect(screen.getByText(name)).toBeTruthy();
    expect(screen.queryByLabelText(t("members.roleOf", { name }))).toBeNull();
    expect(
      screen.queryByRole("button", { name: t("members.more", { name }) }),
    ).toBeNull();
  });

  it("counts an owner who hasn't come: the owner who is here may then step down", () => {
    show({ me: ALICE, roles: { [ALICE]: "owner" } });
    expect(
      screen
        .getByLabelText(t("members.roleOf", { name: "alice" }))
        .hasAttribute("disabled"),
    ).toBe(true);
    cleanup();
    show({
      me: ALICE,
      roles: { [ALICE]: "owner", [CAROL]: "owner" },
      added: [CAROL],
    });
    expect(
      screen
        .getByLabelText(t("members.roleOf", { name: "alice" }))
        .hasAttribute("disabled"),
    ).toBe(false);
  });
});
