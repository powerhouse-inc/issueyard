// @vitest-environment happy-dom
import {
  currentPushSubscription,
  subscribeToPush,
} from "@powerhousedao/reactor-browser";
import { expect, it, vi, afterEach } from "vitest";
import { hasPush, togglePush, stopDevicePush, refreshPush } from "./push.js";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("uses Connect's separate key scopes and leaves chat subscribed on the same origin", async () => {
  const registrations = new Map();
  const register = vi.fn(
    async (script: string, { scope }: { scope: string }) => {
      const subscription = {
        toJSON: () => ({
          endpoint: "https://fcm.googleapis.com" + scope,
          keys: { auth: "auth", p256dh: "key" },
        }),
        unsubscribe: vi.fn(),
      };
      const registration = {
        scope: new URL(scope, location.origin).href,
        active: true,
        unregister: () => registrations.delete(scope),
        pushManager: { getSubscription: () => subscription },
      };
      registrations.set(scope, registration);
      return registration;
    },
  );
  vi.stubGlobal("Notification", { requestPermission: async () => "granted" });
  vi.stubGlobal("navigator", {
    serviceWorker: {
      register,
      getRegistration: (scope: string) => registrations.get(scope),
    },
  });
  const chat = await subscribeToPush("chat");
  const send = vi.fn().mockResolvedValue({ issueyardSubscribe: true });
  await togglePush(send, "w", "acme", "issueyard", true);
  expect(send).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ workspaceId: "w", path: "/acme" }),
  );
  expect(registrations.size).toBe(2);
  expect(register.mock.calls.map(([url]) => url)).toEqual([
    "/push-worker.js",
    "/push-worker.js",
  ]);
  await togglePush(send, "w", "acme", "issueyard", false);
  expect(await currentPushSubscription("issueyard")).toBeNull();
  expect(await currentPushSubscription("chat")).toEqual(chat);
  expect(registrations.size).toBe(1);
  expect(await refreshPush(send, "w", "acme", "issueyard")).toBe(false);
  await togglePush(send, "w", "acme", "issueyard", true);
  expect(await refreshPush(send, "w", "acme", "issueyard")).toBe(true);
  await stopDevicePush();
  expect(await currentPushSubscription("issueyard")).toBeNull();
  expect(await currentPushSubscription("chat")).toEqual(chat);
});

it("clears local state when the server refuses, rotates keys, or unsubscribe fails on sign-out", async () => {
  const registrations = new Map();
  let failUnsubscribe = false;
  const register = vi.fn(
    async (_script: string, { scope }: { scope: string }) => {
      const subscription = {
        toJSON: () => ({
          endpoint: "https://fcm.googleapis.com" + scope,
          keys: { auth: "auth", p256dh: "key" },
        }),
        unsubscribe: vi.fn(async () => {
          if (failUnsubscribe) throw new Error("sw gone");
        }),
      };
      const registration = {
        scope: new URL(scope, location.origin).href,
        active: true,
        unregister: () => registrations.delete(scope),
        pushManager: { getSubscription: () => subscription },
      };
      registrations.set(scope, registration);
      return registration;
    },
  );
  vi.stubGlobal("Notification", { requestPermission: async () => "granted" });
  vi.stubGlobal("navigator", {
    serviceWorker: {
      register,
      getRegistration: (scope: string) => registrations.get(scope),
    },
  });

  // 1. Server refuses togglePush even when browser unsubscribe throws: hasPush stays false.
  failUnsubscribe = true;
  const refused = vi.fn().mockResolvedValue({ issueyardSubscribe: false });
  await expect(togglePush(refused, "w", "acme", "k1", true)).rejects.toThrow(
    "Subscription refused",
  );
  expect(hasPush("w")).toBe(false);

  // 2. Server rotates VAPID key: refreshPush cleans up the stale key so hasPush becomes false.
  failUnsubscribe = false;
  const ok = vi.fn().mockResolvedValue({ issueyardSubscribe: true });
  await togglePush(ok, "w", "acme", "k1", true);
  expect(hasPush("w")).toBe(true);
  expect(await refreshPush(ok, "w", "acme", "k2")).toBe(false);
  expect(hasPush("w")).toBe(false);
  expect(await currentPushSubscription("k1")).toBeNull();

  // 3. Server refuses during refreshPush: clears localStorage and unsubscribes.
  await togglePush(ok, "w", "acme", "k2", true);
  expect(await refreshPush(refused, "w", "acme", "k2")).toBe(false);
  expect(hasPush("w")).toBe(false);
  expect(await currentPushSubscription("k2")).toBeNull();

  // 4. Sign-out clears localStorage even if unsubscribeFromPush rejects.
  await togglePush(ok, "w", "acme", "k2", true);
  failUnsubscribe = true;
  await stopDevicePush();
  expect(hasPush("w")).toBe(false);
});
