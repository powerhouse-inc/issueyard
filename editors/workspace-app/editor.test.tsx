// @vitest-environment happy-dom
// The drive editor opens the drive as a workspace (18 `openDrive`) and shows
// the app in it.
import { cleanup, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bindPHStoreToWindow,
  createPHStore,
} from "@powerhousedao/reactor-browser";
import { IndexApiError } from "../../ui/lib/index-api.js";
import { openClient } from "../../ui/lib/open-client.js";
import { IndexApiProvider } from "../../ui/lib/use-index-api.js";
import { forgetOpenedDrives } from "../../ui/lib/use-open-drive.js";
import { fakeConnect } from "../../ui/screens/testing/fake-connect.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { renderInRouter } from "../../ui/screens/testing/render.js";
import { t } from "../../ui/strings/index.js";
import { Drive } from "./editor.js";

const world = vi.hoisted(() => ({
  auth: { state: "authenticated", login: vi.fn() },
  origin: "https://switchboard.example" as string | undefined,
  files: [] as object[] | undefined,
}));

vi.mock("@powerhousedao/reactor-browser", async (original) => ({
  ...(await original<object>()),
  useRenownAuthAsync: () => world.auth,
  useUser: () => ({ address: "0xa", profile: { username: "Olive" } }),
}));
vi.mock("../../ui/lib/drive-switchboard.js", () => ({
  useDriveSwitchboard: () => world.origin,
}));
vi.mock("../../ui/lib/workspace.js", async (original) => ({
  ...(await original<object>()),
  useDriveFiles: () => world.files,
}));

vi.mock("./router.js", async () => {
  const router = await import("@tanstack/react-router");
  return {
    createWorkspaceRouter: (driveId: string, slug: string) =>
      router.createRouter({
        routeTree: router.createRootRoute({
          component: () => `app of ${driveId} at ${slug}`,
        }),
        history: router.createMemoryHistory(),
      }),
  };
});

const APP = "app of d1 at web-team";
const WORKSPACE = {
  id: "w1",
  kind: "file",
  documentType: "issueyard/workspace",
};

function open(api: FakeIndexApi | null = new FakeIndexApi()) {
  const ui = <Drive driveId="d1" slug="web-team" />;
  return renderInRouter(
    api ? <IndexApiProvider api={api}>{ui}</IndexApiProvider> : ui,
    "/d/web-team",
  );
}

beforeEach(() => {
  world.auth = { state: "authenticated", login: vi.fn() };
  world.origin = "https://switchboard.example";
  world.files = [WORKSPACE];
  forgetOpenedDrives();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("opening a drive", () => {
  it("asks its Switchboard once, and shows the app in the drive", async () => {
    const api = new FakeIndexApi();
    const openDrive = vi.spyOn(api, "openDrive");
    const { router } = open(api);
    await screen.findByText(APP);
    expect(openDrive).toHaveBeenCalledExactlyOnceWith({
      driveId: "d1",
      displayName: "Olive",
      appUrl: `${window.location.origin}${window.location.pathname}`,
    });
    expect(router.state.location.pathname).toBe("/d/web-team");
  });

  it("works on the drive's Switchboard, or in this browser for a drive that is only here", async () => {
    vi.stubGlobal("fetch", () =>
      Promise.resolve(Response.json({ data: { openDrive: {} } })),
    );
    fakeConnect({ reactorClientModule: {} }).renown.signIn("0xa");
    open(null);
    await screen.findByText(APP);
    expect(openClient()).toBeDefined();
    cleanup();
    expect(openClient()).toBeUndefined();

    world.origin = undefined;
    open(null);
    await screen.findByRole("status");
    expect(openClient()).toBeUndefined();
    bindPHStoreToWindow(createPHStore());
  });

  it("waits for a new workspace to arrive with the drive's sync", async () => {
    world.files = [];
    const api = new FakeIndexApi();
    const openDrive = vi.spyOn(api, "openDrive");
    open(api);
    await waitFor(() => expect(openDrive).toHaveBeenCalled());
    await screen.findByRole("status");
    expect(screen.queryByText(APP)).toBeNull();
  });

  it("shows a workspace it has while its Switchboard can't answer", async () => {
    const api = new FakeIndexApi();
    vi.spyOn(api, "openDrive").mockRejectedValue(new Error("offline"));
    open(api);
    await screen.findByText(APP);
  });

  it("asks again by itself when the Switchboard was restarting", async () => {
    world.files = [];
    const api = new FakeIndexApi();
    const openDrive = vi
      .spyOn(api, "openDrive")
      .mockRejectedValue(new IndexApiError("NETWORK", "HTTP 503"));
    open(api);
    await screen.findByText(t("embedded.drive.failed.title"));
    window.dispatchEvent(new Event("online"));
    await waitFor(() => expect(openDrive).toHaveBeenCalledTimes(2));
    expect(screen.getByText(t("embedded.drive.failed.title"))).toBeTruthy();
  });

  it("closes a workspace it has to somebody who was removed, and loads the page again to try again", async () => {
    const api = new FakeIndexApi();
    vi.spyOn(api, "openDrive").mockRejectedValue(
      new IndexApiError("FORBIDDEN", "no"),
    );
    const reload = vi
      .spyOn(window.location, "reload")
      .mockImplementation(() => undefined);
    open(api);
    await screen.findByText(t("embedded.drive.noAccess.title"));
    expect(screen.queryByText(APP)).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: t("onboarding.retry") }),
    );
    expect(reload).toHaveBeenCalledOnce();
  });

  // Connect lists no sync for a drive that was refused when the page loaded.
  it("asks the Switchboard a drive was synced with before, and closes the workspace when it refuses", async () => {
    const asked: string[] = [];
    let answer = () =>
      Promise.resolve(
        Response.json({
          data: null,
          errors: [{ message: "no", extensions: { code: "FORBIDDEN" } }],
        }),
      );
    vi.stubGlobal("fetch", (url: string | URL | Request) => {
      asked.push(url instanceof Request ? url.url : String(url));
      return answer();
    });
    open(null);
    await waitFor(() => expect(asked.length).toBeGreaterThan(0));
    cleanup();
    forgetOpenedDrives();
    asked.length = 0;

    world.origin = undefined;
    open(null);
    await screen.findByText(t("embedded.drive.noAccess.title"));
    expect(asked[0]).toMatch(/^https:\/\/switchboard\.example\//);
    cleanup();

    // It can't be reached: the drive is shown as it is here.
    asked.length = 0;
    answer = () => Promise.reject(new TypeError("offline"));
    open(null);
    await waitFor(() => expect(asked.length).toBeGreaterThan(0));
    expect(screen.queryByText(t("embedded.drive.noAccess.title"))).toBeNull();
  });

  it("waits for the Switchboard to know the person before it shows the app, and not for long", async () => {
    const api = new FakeIndexApi();
    let answer = () => {};
    const openDrive = vi.spyOn(api, "openDrive").mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = () => resolve({} as never);
        }),
    );
    open(api);
    await waitFor(() => expect(openDrive).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.queryByText(APP)).toBeNull();
    answer();
    await screen.findByText(APP);
    cleanup();

    forgetOpenedDrives();
    open(api);
    await screen.findByText(APP, undefined, { timeout: 5000 });
  });

  it("asks a signed-out person to sign in, and sets nothing up", async () => {
    world.auth.state = "unauthenticated";
    const api = new FakeIndexApi();
    const openDrive = vi.spyOn(api, "openDrive");
    open(api);
    await userEvent.click(
      await screen.findByRole("button", { name: t("onboarding.signIn") }),
    );
    expect(world.auth.login).toHaveBeenCalled();
    expect(openDrive).not.toHaveBeenCalled();
  });

  it("tells a reader that the drive isn't set up", async () => {
    world.files = [];
    const api = new FakeIndexApi();
    vi.spyOn(api, "openDrive").mockRejectedValue(
      new IndexApiError("FORBIDDEN", "no"),
    );
    open(api);
    await screen.findByText(t("embedded.drive.readOnly.title"));
  });

  it("shows any other failure with a retry that asks again", async () => {
    world.files = [];
    const api = new FakeIndexApi();
    const openDrive = vi
      .spyOn(api, "openDrive")
      .mockRejectedValue(new Error("offline"));
    open(api);
    await screen.findByText(t("embedded.drive.failed.title"));
    await userEvent.click(
      screen.getByRole("button", { name: t("onboarding.retry") }),
    );
    await waitFor(() => expect(openDrive).toHaveBeenCalledTimes(2));
  });
});
