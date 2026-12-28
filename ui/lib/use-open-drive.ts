import { useRenownAuthAsync, useUser } from "@powerhousedao/reactor-browser";
import { useCallback, useEffect, useState } from "react";
import { isRefusal } from "./drive-refusal.js";
import type { IndexApi } from "./index-api.js";
import { useReconnect } from "./reconnect.js";

export type DriveOpening =
  | { step: "opening" }
  | { step: "signed-out"; signIn: () => void }
  | { step: "failed"; error: unknown; retry: () => void }
  | { step: "open" };

/** The drives opened since the page loaded: each is set up once. */
const opened = new Set<string>();

/** Forgets which drives were opened, for tests. */
export const forgetOpenedDrives = () => opened.clear();

/**
 * Opens a drive as a workspace (18 `openDrive`): its Switchboard, or this
 * browser for a drive that is only here, sets it up on the first visit, and
 * adds whoever may write to it as a member.
 */
export function useOpenDrive(
  driveId: string,
  /** The drive's index, or undefined while it starts. */
  api: IndexApi | undefined,
): DriveOpening {
  const auth = useRenownAuthAsync();
  const [result, setResult] = useState<
    { driveId: string; error?: unknown } | undefined
  >(() => (opened.has(driveId) ? { driveId } : undefined));
  const [tries, setTries] = useState(0);
  const again = useCallback(() => setTries((count) => count + 1), []);
  const mine = result?.driveId === driveId ? result : undefined;
  const isOpen = mine !== undefined && mine.error === undefined;
  const failed = mine?.error !== undefined && !isRefusal(mine.error);
  // A Switchboard that restarts is back soon, and nobody needs to click.
  useReconnect(failed, again);
  const signedIn = auth.state === "authenticated";
  const displayName = useUser()?.profile?.username ?? null;
  useEffect(() => {
    if (!api || !signedIn || isOpen) return;
    let current = true;
    const appUrl = `${window.location.origin}${window.location.pathname}`;
    api.openDrive({ driveId, displayName, appUrl }).then(
      () => {
        opened.add(driveId);
        if (current) setResult({ driveId });
      },
      (error: unknown) => {
        if (current) setResult({ driveId, error });
      },
    );
    return () => {
      current = false;
    };
  }, [api, signedIn, displayName, driveId, isOpen, tries]);
  const retry = useCallback(() => {
    setResult(undefined);
    again();
  }, [again]);

  if (auth.state === "resolving") return { step: "opening" };
  if (!signedIn) return { step: "signed-out", signIn: () => auth.login() };
  if (!mine) return { step: "opening" };
  if (mine.error !== undefined)
    return { step: "failed", error: mine.error, retry };
  return { step: "open" };
}
