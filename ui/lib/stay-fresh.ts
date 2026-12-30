// Keeps what Issueyard holds in memory as new as the Switchboard has it. The
// index's feed names what changed (`change-feed.ts`), and only that is read
// again. What the feed doesn't name, such as a saved view, and what may have
// been missed is found by comparing revisions, 50 documents a request.
import { useEffect } from "react";
import { coalesce } from "./coalesce.js";
import { changedSince, COMPARE_MS, type Ask } from "./connect-client.js";
import type { HeldDocuments } from "./held-documents.js";
import type { ChangeBatch, IndexApi } from "./index-api.js";
import type { DriveClient } from "./open-client.js";
import { useReactorClient } from "./reactor.js";
import {
  ISSUE_TYPE,
  PLAN_TYPE,
  PROJECT_TYPE,
  ROSTER_TYPE,
  WORKSPACE_TYPE,
} from "./workspace.js";

/** A burst of changes is read in requests this far apart. */
const APART_MS = 500;

/** The documents whose changes the feed names. */
const NAMED: ReadonlySet<string> = new Set([
  WORKSPACE_TYPE,
  PROJECT_TYPE,
  ISSUE_TYPE,
  PLAN_TYPE,
  "issueyard/initiative",
]);

/** Follows the open workspace until the returned function is called. */
export function stayFresh(options: {
  api: Pick<IndexApi, "watchChanges">;
  workspaceId: string;
  held: HeldDocuments;
  /** The documents that belong to what is open. */
  ids: () => string[];
  ask: Ask;
  /** Lists the drive's documents again. */
  relist: () => void;
  /** Nobody followed the workspace for a while, though it was held. */
  missed: boolean;
}): () => void {
  const { held, ask, relist } = options;
  let stopped = false;
  /** What to read again. */
  const named = new Set<string>();
  /**
   * Whether documents may have changed without a word. So it is at first: they
   * were read before the feed was heard.
   */
  let unsure = true;
  let comparing = false;
  /** Something came up while it compared. */
  let again = false;
  let late = false;

  const refresh = async (ids: string[]) => {
    if (ids.length > 0 && (await held.refresh(ids)) && !stopped) relist();
  };
  const readNamed = async () => {
    const ids = [...named];
    named.clear();
    try {
      await refresh(ids);
    } catch {
      // The next look reads them, or the feed when it is back.
      for (const id of ids) named.add(id);
    }
  };
  const reading = coalesce(() => void readNamed(), APART_MS);

  const compare = async () => {
    const all = unsure;
    unsure = false;
    const documents = options.ids().flatMap((id) => {
      const document = held.shown(id);
      if (!document) return [];
      return all || !NAMED.has(document.header.documentType) ? document : [];
    });
    const gone: string[] = [];
    try {
      const changed = await changedSince(
        documents,
        async (query, variables) => {
          const answers = await ask(query, variables);
          for (const [name, answer] of Object.entries(answers))
            if (!answer) gone.push(variables[`i${name.slice(1)}`]);
          return answers;
        },
      );
      if (stopped) return;
      await refresh([...changed.map((one) => one.header!.id), ...gone]);
    } catch {
      // The next look compares again.
      unsure ||= all;
    }
  };
  const look = () => {
    late = document.hidden;
    // Somebody who was removed keeps what is on the screen until the page
    // loads again, as ever. Asking each minute wouldn't bring anything new.
    if (late || (held.isLost && !unsure)) return;
    if (comparing) {
      again = true;
      return;
    }
    comparing = true;
    if (named.size > 0) reading.change();
    relist();
    void compare().finally(() => {
      comparing = false;
      if (!again || stopped) return;
      again = false;
      look();
    });
  };
  const lookAtAll = () => {
    unsure = true;
    look();
  };

  const onBatch = (batch: ChangeBatch) => {
    if (batch.reset) {
      held.askAgain();
      return lookAtAll();
    }
    for (const { kind, id, projectId } of batch.changes) {
      // A cycle is a part of its project's document.
      if (kind !== "CYCLE") named.add(id);
      else if (projectId) named.add(projectId);
      if (kind === "MEMBER")
        for (const roster of options.ids())
          if (held.shown(roster)?.header.documentType === ROSTER_TYPE)
            named.add(roster);
      // Who may read what follows from these two.
      if (kind === "MEMBER" || kind === "PROJECT")
        if (held.askAgain()) relist();
    }
    if (named.size > 0) reading.change();
  };

  const stopFeed = options.api.watchChanges(
    { workspaceId: options.workspaceId },
    onBatch,
  );
  const timer = setInterval(look, COMPARE_MS);
  const onVisibility = () => {
    if (late && !document.hidden) look();
  };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", lookAtAll);
  if (options.missed) look();
  return () => {
    stopped = true;
    stopFeed();
    reading.stop();
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("online", lookAtAll);
  };
}

/** Keeps the open workspace fresh, if Issueyard reads it on the Switchboard. */
export function useStayFresh(
  driveId: string,
  api: IndexApi | undefined | null,
  workspaceId: string | undefined,
) {
  // Connect's own client has no such call: its copy is kept fresh by the sync.
  const client = useReactorClient() as Partial<DriveClient> | undefined;
  useEffect(
    () =>
      api && workspaceId
        ? client?.stayFresh?.(driveId, api, workspaceId)
        : undefined,
    [client, driveId, api, workspaceId],
  );
}
