import {
  currentPushSubscription,
  resolveUrlPathname,
  subscribeToPush,
  unsubscribeFromPush,
} from "@powerhousedao/reactor-browser";
import { isEmbedded, pageUrl } from "../../lib/mount.js";
import type { IndexGraphql } from "../../lib/index-graphql.js";
import { INBOX_OPERATIONS as operations } from "./operations.js";

const prefix = "issueyard.push.";
const slot = (key: string) => prefix + key;

export function hasPush(workspaceId: string) {
  try {
    return Object.keys(localStorage).some(
      (name) =>
        name.startsWith(prefix) && localStorage.getItem(name) === workspaceId,
    );
  } catch {
    return false;
  }
}

async function savePush(
  send: IndexGraphql,
  workspaceId: string,
  slug: string,
  subscription: PushSubscriptionJSON,
) {
  const { endpoint, keys } = subscription;
  if (!endpoint || !keys?.auth || !keys.p256dh)
    throw new Error("Missing subscription");
  const result = await send<{ issueyardSubscribe: boolean }>(
    operations.issueyardSubscribe,
    {
      workspaceId,
      endpoint,
      auth: keys.auth,
      p256dh: keys.p256dh,
      path: isEmbedded()
        ? pageUrl("/" + slug).slice(window.location.origin.length)
        : resolveUrlPathname(slug),
    },
  );
  return result.issueyardSubscribe;
}

export async function togglePush(
  send: IndexGraphql,
  workspaceId: string,
  slug: string,
  key: string,
  on: boolean,
) {
  if (on) {
    const subscription = await subscribeToPush(key);
    try {
      if (!(await savePush(send, workspaceId, slug, subscription)))
        throw new Error("Subscription refused");
      localStorage.setItem(slot(key), workspaceId);
    } catch (error) {
      await unsubscribeFromPush(key).catch(() => {});
      localStorage.removeItem(slot(key));
      throw error;
    }
  } else {
    const endpoint = await unsubscribeFromPush(key);
    localStorage.removeItem(slot(key));
    if (endpoint)
      await send(operations.issueyardUnsubscribe, { workspaceId, endpoint });
  }
}

export async function refreshPush(
  send: IndexGraphql,
  workspaceId: string,
  slug: string,
  key: string,
) {
  for (const name of Object.keys(localStorage)) {
    if (
      name.startsWith(prefix) &&
      name !== slot(key) &&
      localStorage.getItem(name) === workspaceId
    ) {
      await unsubscribeFromPush(name.slice(prefix.length)).catch(() => {});
      localStorage.removeItem(name);
    }
  }
  if (localStorage.getItem(slot(key)) !== workspaceId) return false;
  const subscription = await currentPushSubscription(key);
  if (!subscription) {
    localStorage.removeItem(slot(key));
    return false;
  }
  if (!(await savePush(send, workspaceId, slug, subscription))) {
    await unsubscribeFromPush(key).catch(() => {});
    localStorage.removeItem(slot(key));
    return false;
  }
  return true;
}

export async function stopDevicePush() {
  let names: string[];
  try {
    names = Object.keys(localStorage).filter((name) => name.startsWith(prefix));
  } catch {
    return;
  }
  await Promise.allSettled(
    names.map(async (name) => {
      try {
        await unsubscribeFromPush(name.slice(prefix.length));
      } finally {
        localStorage.removeItem(name);
      }
    }),
  );
}
