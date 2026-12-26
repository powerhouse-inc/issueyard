import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { localSwitchboardOrigin } from "./first-run.js";
import { graphqlIndexApi, type IndexApi } from "./index-api.js";
import { embeddedServer, isEmbedded } from "./mount.js";

/** The client tests put in place of the Switchboard's. */
export const IndexApiContext = createContext<IndexApi | null>(null);

/** Puts `api` in place of the Switchboard's index subgraph, for tests. */
export function IndexApiProvider(props: {
  api: IndexApi;
  children: ReactNode;
}) {
  return (
    <IndexApiContext.Provider value={props.api}>
      {props.children}
    </IndexApiContext.Provider>
  );
}

function originOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

/**
 * The Switchboard Connect talks to: on a desktop the local one on loopback,
 * else the origin of the first remote default drive (the owner of a hosted
 * workspace, 18 "Endpoint routing"). In the drive editor it is the one that
 * holds the drive.
 */
export function switchboardOrigin(defaultDrivesUrl: string | undefined) {
  if (isEmbedded()) return embeddedServer();
  const local = localSwitchboardOrigin(defaultDrivesUrl);
  if (local || !defaultDrivesUrl) return local;
  return originOf(defaultDrivesUrl);
}

/** The index subgraph client, or undefined while Connect has no Switchboard. */
export function useIndexApi(): IndexApi | undefined {
  const provided = useContext(IndexApiContext);
  const origin = switchboardOrigin(useDefaultDrivesUrl());
  return useMemo(
    () =>
      provided ??
      (origin
        ? graphqlIndexApi({ origin, token: ambientRenownTokenProvider })
        : undefined),
    [provided, origin],
  );
}
