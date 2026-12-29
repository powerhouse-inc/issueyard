// On a phone Power Chat's pacing (its `sync-pace-run.ts`) lets Connect ask the
// Switchboard for the news of a drive every 30 seconds rather than every two,
// except for the open drive. Issueyard hears of every change from the index's
// feed anyway: so it says that it asks for its own drive itself, and does so
// when the feed has something. A phone with Issueyard open then sends some
// 30 requests a minute less, and shows changes no later.
import { useEffect } from "react";
import { coalesce } from "./coalesce.js";
import { useIndexApi } from "./use-index-api.js";

/** The drives whose app asks itself, a `Set` of ids on the page. Shared with Power Chat. */
export const ASKS_ITSELF = Symbol.for("workos.sync-asks-itself");
/** Asks Connect for a drive's news now. Shared with Power Chat. */
export const PULL_EVENT = "workos:sync-pull";

const COALESCE_MS = 250;

/** As Power Chat decides it: a computer keeps Connect's own pace. */
const onPhone = () =>
  globalThis.matchMedia?.("(pointer: coarse)").matches ?? false;

function askingDrives(): Set<string> {
  const page = globalThis as { [ASKS_ITSELF]?: Set<string> };
  return (page[ASKS_ITSELF] ??= new Set());
}

const pull = (driveId: string) =>
  window.dispatchEvent(new CustomEvent(PULL_EVENT, { detail: { driveId } }));

/** Asks for the open workspace's news when there are some, for as long as it is open on a phone. */
export function useCalmSync(driveId: string, workspaceId: string | undefined) {
  const api = useIndexApi();
  useEffect(() => {
    if (!api || !workspaceId || !onPhone()) return;
    const news = coalesce(() => pull(driveId), COALESCE_MS);
    const stop = api.watchChanges({ workspaceId }, (batch) => {
      if (batch.reset || batch.changes.length > 0) news.change();
    });
    askingDrives().add(driveId);
    // Has the pace looked at again, and brings what came until now.
    pull(driveId);
    return () => {
      news.stop();
      stop();
      askingDrives().delete(driveId);
      pull(driveId);
    };
  }, [api, driveId, workspaceId]);
}
