import { useRenownAuthAsync, useUser } from "@powerhousedao/reactor-browser";
import { useCallback, useEffect, useState } from "react";
import type { IndexApi } from "./index-api.js";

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
  const signedIn = auth.state === "authenticated";
  const displayName = useUser()?.profile?.username ?? null;
  useEffect(() => {
    if (!api || !signedIn || result?.driveId === driveId) return;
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
  }, [api, signedIn, displayName, driveId, result]);
  const retry = useCallback(() => setResult(undefined), []);

  if (auth.state === "resolving") return { step: "opening" };
  if (!signedIn) return { step: "signed-out", signIn: () => auth.login() };
  if (result?.driveId !== driveId) return { step: "opening" };
  if (result.error !== undefined)
    return { step: "failed", error: result.error, retry };
  return { step: "open" };
}
