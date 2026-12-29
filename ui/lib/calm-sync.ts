// On a phone Power Chat's pacing (its `sync-pace-run.ts`) lets Connect ask the
// Switchboard for the news of a drive every 30 seconds rather than every two,
// except for the open drive. Issueyard hears of every change from the index's
// feed anyway: so it says that it asks for its own drive itself, and does so
// when the feed has something. A phone with Issueyard open then sends some
// 30 requests a minute less, and shows changes no later.
import { useEffect } from "react";
import { useIndexApi } from "./use-index-api.js";

/** The drives whose app asks itself, a `Set` of ids on the page. Shared with Power Chat. */
export const ASKS_ITSELF = Symbol.for("workos.sync-asks-itself");
/** Asks Connect for a drive's news now. Shared with Power Chat. */
export const PULL_EVENT = "workos:sync-pull";

/**
 * When to ask after a change, counted from its news. The feed is quicker than
 * the queue of the sync: what it tells of can be fetched some 0.3 seconds
 * later, and later still from a busy Switchboard.
 */
const ASK_AFTER_MS = [400, 1500, 4000, 10_000];
/** In a steady stream of changes, no more often than Connect would ask. */
const APART_MS = 2000;

/** As Power Chat decides it: a computer keeps Connect's own pace. */
const onPhone = () =>
  globalThis.matchMedia?.("(pointer: coarse)").matches ?? false;

function askingDrives(): Set<string> {
  const page = globalThis as { [ASKS_ITSELF]?: Set<string> };
  return (page[ASKS_ITSELF] ??= new Set());
}

const pull = (driveId: string) =>
  window.dispatchEvent(new CustomEvent(PULL_EVENT, { detail: { driveId } }));

/** Asks for a drive's news a few times after each change. */
function askAfterNews(driveId: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let step = 0;
  let askedAt = -Infinity;
  const wait = (ms: number) => {
    timer = setTimeout(() => {
      askedAt = Date.now();
      pull(driveId);
      const done = ASK_AFTER_MS[step];
      const next = ASK_AFTER_MS[++step];
      timer = undefined;
      if (next !== undefined) wait(next - done);
    }, ms);
  };
  return {
    news() {
      // The first question is still to come, and brings this one too.
      if (timer && step === 0) return;
      clearTimeout(timer);
      step = 0;
      wait(Math.max(ASK_AFTER_MS[0], askedAt + APART_MS - Date.now()));
    },
    stop: () => clearTimeout(timer),
  };
}

/** Asks for the open workspace's news when there are some, for as long as it is open on a phone. */
export function useCalmSync(driveId: string, workspaceId: string | undefined) {
  const api = useIndexApi();
  useEffect(() => {
    if (!api || !workspaceId || !onPhone()) return;
    const asks = askAfterNews(driveId);
    const stop = api.watchChanges({ workspaceId }, (batch) => {
      if (batch.reset || batch.changes.length > 0) asks.news();
    });
    askingDrives().add(driveId);
    // Has the pace looked at again, and brings what came until now.
    pull(driveId);
    return () => {
      asks.stop();
      stop();
      askingDrives().delete(driveId);
      pull(driveId);
    };
  }, [api, driveId, workspaceId]);
}
