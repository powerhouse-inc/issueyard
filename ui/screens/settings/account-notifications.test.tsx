// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IndexGraphqlProvider } from "../../lib/index-graphql.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import { workspace, workspaceData } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import { AccountNotifications } from "./account-notifications.js";

vi.mock("../../lib/account.js", async (orig) => ({
  ...(await orig<object>()),
  useAccountPreferences: () => ({
    preferences: {},
    set: () => Promise.resolve(),
    ready: true,
  }),
}));

afterEach(cleanup);

describe("Account → Notifications", () => {
  // AC 12-15
  it("keeps this computer's switch apart from what follows the account, and sends auto-watch to Your profile", async () => {
    renderInRouter(
      <WorkspaceProvider
        data={workspaceData(workspace({ name: "Acme", slug: "acme" }))}
      >
        <AccountNotifications />
      </WorkspaceProvider>,
      "/acme/settings/notifications",
    );
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: t("settings.notifications"),
      }),
    ).toBeTruthy();
    expect(screen.getByText(t("settings.scope.account"))).toBeTruthy();
    const device = screen.getByRole("heading", {
      level: 2,
      name: t("settings.desktop.device.title"),
    });
    expect(device.parentElement?.textContent).toContain(
      t("settings.scope.device"),
    );
    expect(screen.getByLabelText(t("settings.desktop.device"))).toBeTruthy();
    expect(
      screen.queryByLabelText(t("settings.notifications.autoWatch")),
    ).toBeNull();
    expect(
      screen
        .getByRole("link", {
          name: t("settings.notifications.autoWatch.link", { name: "Acme" }),
        })
        .getAttribute("href"),
    ).toBe("/acme/settings/profile");
  });
});

describe("Desktop notifications per host", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("in a browser that denied them, says to allow the site", () => {
    vi.stubGlobal("Notification", { permission: "denied" });
    render(<AccountNotifications />);
    expect(screen.getByText(t("settings.desktop.blocked"))).toBeTruthy();
    expect(
      screen
        .getByLabelText(t("settings.desktop.device"))
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it("in the desktop app, turns on through the shell although the webview denies them", async () => {
    vi.stubGlobal("Notification", { permission: "denied" });
    vi.stubGlobal("phDesktop", { notify: () => Promise.resolve() });
    render(<AccountNotifications />);
    expect(screen.queryByText(t("settings.desktop.blocked"))).toBeNull();
    expect(
      screen.getByText(t("settings.desktop.device.descriptionApp")),
    ).toBeTruthy();
    const device = screen.getByLabelText(t("settings.desktop.device"));
    act(() => device.click());
    await waitFor(() =>
      expect(device.getAttribute("aria-checked")).toBe("true"),
    );
  });
});

it("waits for the device switch before asking for push permission", async () => {
  const requestPermission = vi.fn(async () => "denied");
  vi.stubGlobal("Notification", { permission: "default", requestPermission });
  vi.stubGlobal("PushManager", class {});
  const saved = Object.getOwnPropertyDescriptor(navigator, "serviceWorker");
  Object.defineProperty(navigator, "serviceWorker", {
    value: {},
    configurable: true,
  });
  try {
    const send = vi.fn().mockResolvedValue({ issueyardPushKey: "public" });
    renderInRouter(
      <IndexGraphqlProvider send={send}>
        <WorkspaceProvider data={workspaceData(workspace({ slug: "acme" }))}>
          <AccountNotifications />
        </WorkspaceProvider>
      </IndexGraphqlProvider>,
      "/acme/settings/notifications",
    );
    const button = await screen.findByLabelText(t("settings.push.device"));
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    expect(button.getAttribute("aria-checked")).toBe("false");
    expect(requestPermission).not.toHaveBeenCalled();
    act(() => button.click());
    await waitFor(() => expect(requestPermission).toHaveBeenCalledOnce());
    await screen.findByText(t("settings.push.error"));
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
    if (saved) Object.defineProperty(navigator, "serviceWorker", saved);
    else Reflect.deleteProperty(navigator, "serviceWorker");
  }
});

it("keeps the switch off and usable when refresh fails, and shows the Home Screen hint on iPhone", async () => {
  const savedSw = Object.getOwnPropertyDescriptor(navigator, "serviceWorker");
  const savedUa = Object.getOwnPropertyDescriptor(navigator, "userAgent");
  const savedMatchMedia = window.matchMedia;
  try {
    // 1. iPhone Safari (not installed): shows Home Screen hint, disabled switch, no key fetch.
    Object.defineProperty(navigator, "userAgent", {
      value: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
      configurable: true,
    });
    window.matchMedia = vi.fn().mockReturnValue({ matches: false });
    const sendIos = vi.fn();
    renderInRouter(
      <IndexGraphqlProvider send={sendIos}>
        <WorkspaceProvider data={workspaceData(workspace({ slug: "acme" }))}>
          <AccountNotifications />
        </WorkspaceProvider>
      </IndexGraphqlProvider>,
      "/acme/settings/notifications",
    );
    const iosSwitch = await screen.findByLabelText(t("settings.push.device"));
    expect(iosSwitch.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(t("settings.push.install"))).toBeTruthy();
    expect(sendIos).not.toHaveBeenCalled();

    // 2. Refresh fails after key fetch: switch stays off, shows error, and remains clickable.
    cleanup();
    Object.defineProperty(navigator, "userAgent", {
      value: "Mozilla/5.0 (X11; Linux x86_64)",
      configurable: true,
    });
    vi.stubGlobal("Notification", { permission: "granted" });
    vi.stubGlobal("PushManager", class {});
    const ws = workspace({ slug: "acme" });
    localStorage.setItem("issueyard.push.public", ws.header.id);
    Object.defineProperty(navigator, "serviceWorker", {
      value: {
        getRegistration: async (scope: string) => ({
          scope: new URL(scope, location.origin).href,
          pushManager: {
            getSubscription: async () => ({
              toJSON: () => ({
                endpoint: "https://fcm.googleapis.com/send/x",
                keys: { auth: "a", p256dh: "k" },
              }),
            }),
          },
        }),
      },
      configurable: true,
    });
    const send = vi
      .fn()
      .mockResolvedValueOnce({ issueyardPushKey: "public" })
      .mockRejectedValueOnce(new Error("offline"));
    renderInRouter(
      <IndexGraphqlProvider send={send}>
        <WorkspaceProvider data={workspaceData(ws)}>
          <AccountNotifications />
        </WorkspaceProvider>
      </IndexGraphqlProvider>,
      "/acme/settings/notifications",
    );
    await screen.findByText(t("settings.push.error"));
    const button = screen.getByLabelText(t("settings.push.device"));
    expect(button.getAttribute("aria-checked")).toBe("false");
    expect(button.hasAttribute("disabled")).toBe(false);
  } finally {
    localStorage.clear();
    vi.unstubAllGlobals();
    window.matchMedia = savedMatchMedia;
    if (savedSw) Object.defineProperty(navigator, "serviceWorker", savedSw);
    else Reflect.deleteProperty(navigator, "serviceWorker");
    if (savedUa) Object.defineProperty(navigator, "userAgent", savedUa);
    else Reflect.deleteProperty(navigator, "userAgent");
  }
});
