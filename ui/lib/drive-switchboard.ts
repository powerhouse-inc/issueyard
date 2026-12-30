import {
  DriveCollectionId,
  getPHStore,
  useDefaultDrivesUrl,
  useSwitchboardUrl,
  useSyncList,
} from "@powerhousedao/reactor-browser";
import { useMemo } from "react";
import { servedFrom } from "./drive-ahead.js";

function originOf(url: unknown): string | undefined {
  if (typeof url !== "string" || !url) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

/**
 * The origin of the Switchboard that holds a drive: the one the browser
 * syncs it with, or that it was read on before its sync began, else the one a
 * Connect without a reactor of its own reads from. Undefined for a drive that exists only in this browser.
 */
export function useDriveSwitchboard(driveId: string): string | undefined {
  const remotes = useSyncList();
  const switchboardUrl = useSwitchboardUrl();
  const drivesUrl = useDefaultDrivesUrl();
  return useMemo(() => {
    const collection = DriveCollectionId.forDrive(driveId);
    const remote = remotes.find((entry) =>
      entry.meta.collectionId.equals(collection),
    );
    const url = (remote?.channel as { config?: { url?: unknown } } | undefined)
      ?.config?.url;
    // Without a reactor of its own, this Connect holds no drive itself.
    const ownReactor = !!getPHStore()?.reactorClientModule;
    return (
      originOf(url) ??
      servedFrom(driveId) ??
      (ownReactor
        ? undefined
        : (originOf(switchboardUrl) ?? originOf(drivesUrl)))
    );
  }, [remotes, driveId, switchboardUrl, drivesUrl]);
}
