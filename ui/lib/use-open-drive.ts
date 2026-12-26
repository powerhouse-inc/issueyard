import {
  ambientRenownTokenProvider,
  useRenownAuthAsync,
} from "@powerhousedao/reactor-browser";
import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useDriveSwitchboard } from "./drive-switchboard.js";
import { chooseHome } from "./home-store.js";
import { graphqlIndexApi } from "./index-api.js";
import { IndexApiContext } from "./use-index-api.js";

export type DriveOpening =
  | { step: "opening" }
  | { step: "signed-out"; signIn: () => void }
  /** The drive exists only in this browser, where nothing can run a workspace. */
  | { step: "browser-only" }
  | { step: "failed"; error: unknown; retry: () => void }
  | { step: "open" };

/** The drives opened since the page loaded: each asks its Switchboard once. */
const opened = new Set<string>();

/** Forgets which drives were opened, for tests. */
export const forgetOpenedDrives = () => opened.clear();

/**
 * Opens a drive as a workspace (18 `openDrive`): its Switchboard sets the
 * drive up on the first visit, and adds whoever may write to it as a member.
 */
export function useOpenDrive(driveId: string): DriveOpening {
  const auth = useRenownAuthAsync();
  const provided = useContext(IndexApiContext);
  const origin = useDriveSwitchboard(driveId);
  const api = useMemo(
    () =>
      provided ??
      (origin
        ? graphqlIndexApi({ origin, token: ambientRenownTokenProvider })
        : undefined),
    [provided, origin],
  );
  const [result, setResult] = useState<
    { driveId: string; error?: unknown } | undefined
  >(() => (opened.has(driveId) ? { driveId } : undefined));
  const signedIn = auth.state === "authenticated";
  useEffect(() => {
    if (!api || !signedIn || result?.driveId === driveId) return;
    let current = true;
    api.openDrive({ driveId }).then(
      () => {
        opened.add(driveId);
        // The screens under `/issueyard` ask this Switchboard from now on.
        if (origin) chooseHome(origin);
        if (current) setResult({ driveId });
      },
      (error: unknown) => {
        if (current) setResult({ driveId, error });
      },
    );
    return () => {
      current = false;
    };
  }, [api, origin, signedIn, driveId, result]);
  const retry = useCallback(() => setResult(undefined), []);

  if (!api) return { step: "browser-only" };
  if (auth.state === "resolving") return { step: "opening" };
  if (!signedIn) return { step: "signed-out", signIn: () => void auth.login() };
  if (result?.driveId !== driveId) return { step: "opening" };
  if (result.error !== undefined)
    return { step: "failed", error: result.error, retry };
  return { step: "open" };
}
