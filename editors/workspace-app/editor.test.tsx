// @vitest-environment happy-dom
// The drive editor opens the drive as a workspace (18 `openDrive`) and shows
// the app in it.
import { cleanup, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IndexApiError } from "../../ui/lib/index-api.js";
import { IndexApiProvider } from "../../ui/lib/use-index-api.js";
import { forgetOpenedDrives } from "../../ui/lib/use-open-drive.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { renderInRouter } from "../../ui/screens/testing/render.js";
import { t } from "../../ui/strings/index.js";
import { Drive } from "./editor.js";

const world = vi.hoisted(() => ({
  auth: { state: "authenticated", login: vi.fn() } as {
    state: string;
    login: ReturnType<typeof vi.fn>;
  },
  origin: "https://switchboard.example" as string | undefined,
  files: [] as object[] | undefined,
}));

vi.mock("@powerhousedao/reactor-browser", async (original) => ({
  ...(await original<object>()),
  useRenownAuthAsync: () => world.auth,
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
afterEach(cleanup);

describe("opening a drive", () => {
  it("asks its Switchboard once, and shows the app in the drive", async () => {
    const api = new FakeIndexApi();
    const openDrive = vi.spyOn(api, "openDrive");
    const { router } = open(api);
    await screen.findByText(APP);
    expect(openDrive).toHaveBeenCalledExactlyOnceWith({ driveId: "d1" });
    expect(router.state.location.pathname).toBe("/d/web-team");
    await waitFor(() =>
      expect(localStorage.getItem("issueyard:home")).toBe(
        "https://switchboard.example",
      ),
    );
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

  it("says when a drive is only in this browser", async () => {
    world.origin = undefined;
    world.files = [];
    open(null);
    await screen.findByText(t("embedded.drive.browserOnly.title"));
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
