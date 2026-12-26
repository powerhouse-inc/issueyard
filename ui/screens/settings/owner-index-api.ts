import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import { useMemo } from "react";
import { graphqlIndexApi, type IndexApi } from "../../lib/index-api.js";
import { switchboardOrigin, useIndexApi } from "../../lib/use-index-api.js";
import type { WorkspaceDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";

const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/;

/** The owner's index API, undefined with no Switchboard to ask, and its host for messages. */
export type OwnerIndexApi = { api: IndexApi | undefined; host: string };

/** The hosted owner's URL, when the workspace names one. */
function hostedOwner(workspace: WorkspaceDocument): string | undefined {
  const url = workspace.state.global.switchboard.url;
  return url && !LOOPBACK.test(url) ? url : undefined;
}

/** The same owner's origin, for a screen that keeps its own operations. */
export function useOwnerOrigin(
  workspace: WorkspaceDocument,
): string | undefined {
  const localOrigin = switchboardOrigin(useDefaultDrivesUrl());
  const hosted = hostedOwner(workspace);
  return hosted ? new URL(hosted).origin : localOrigin;
}

/**
 * The index API of the workspace's owner (18 "Endpoint routing"): the hosted
 * owner's URL when the workspace names one, else the Switchboard this
 * Connect talks to; and that owner's host, for "This needs a connection to
 * *host*."
 */
export function useOwnerIndexApi(workspace: WorkspaceDocument): OwnerIndexApi {
  const local = useIndexApi();
  const localOrigin = switchboardOrigin(useDefaultDrivesUrl());
  const hosted = hostedOwner(workspace);
  return useMemo(() => {
    const origin = hosted ? new URL(hosted).origin : localOrigin;
    return {
      api: hosted
        ? graphqlIndexApi({
            origin: origin!,
            token: ambientRenownTokenProvider,
          })
        : localOrigin
          ? local
          : undefined,
      host: origin ? new URL(origin).host : t("offline.host.fallback"),
    };
  }, [hosted, local, localOrigin]);
}
