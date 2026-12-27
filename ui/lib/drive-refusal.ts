import {
  ambientRenownTokenProvider,
  useRenownAuthAsync,
} from "@powerhousedao/reactor-browser";
import { useEffect, useState } from "react";
import { graphqlIndexApi, IndexApiError } from "./index-api.js";

const keyOf = (driveId: string) => `issueyard:drive-switchboard:${driveId}`;

/** Whether a Switchboard answered that the person has no access. */
export const isRefusal = (error: unknown): boolean =>
  error instanceof IndexApiError && error.code === "FORBIDDEN";

/**
 * Remembers the Switchboard this browser syncs a drive with. The address
 * comes from Connect and never from a document, because `useDriveRefused`
 * signs in there.
 */
export function useRememberDriveSwitchboard(driveId: string, server: string) {
  useEffect(() => {
    try {
      localStorage.setItem(keyOf(driveId), server);
    } catch {
      // Without storage a removed person keeps seeing this browser's copy.
    }
  }, [driveId, server]);
}

/**
 * Whether the drive's Switchboard refuses the person. Connect lists no sync
 * for a drive it was refused at the start, nor for one whose Switchboard
 * can't be reached, and such a drive looks like one that is only in this
 * browser. So the Switchboard it was synced with before is asked. Without an
 * answer the drive opens as it is here.
 */
export function useDriveRefused(driveId: string): boolean {
  const signedIn = useRenownAuthAsync().state === "authenticated";
  const [refused, setRefused] = useState<string>();
  useEffect(() => {
    if (!signedIn) return;
    let origin: string | null = null;
    try {
      origin = localStorage.getItem(keyOf(driveId));
    } catch {
      // The same as a drive that never had a Switchboard.
    }
    if (!origin) return;
    let current = true;
    graphqlIndexApi({ origin, token: ambientRenownTokenProvider })
      .openDrive({ driveId })
      .catch((error: unknown) => {
        if (current && isRefusal(error)) setRefused(driveId);
      });
    return () => {
      current = false;
    };
  }, [driveId, signedIn]);
  return refused === driveId;
}
