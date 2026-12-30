// The client Issueyard works with when it has one of its own
// (`drive-client.tsx` decides that). The door to Connect's writes
// (`reactor.ts`) and the hooks take it from here, so this file stays small and
// loads nothing.
import type {
  DocumentDispatch,
  IReactorClient,
  IReactorReadClient,
  PHStore,
  WriteHandle,
} from "@powerhousedao/reactor-browser";
import type { Action, PHDocument } from "document-model";
import { createContext, useContext } from "react";
import type { IndexApi } from "./index-api.js";
import type { FileNode } from "./workspace.js";

/** Every call Issueyard makes on Connect's client, answered by the Switchboard. */
export interface DriveClient extends Pick<
  IReactorClient,
  "get" | "getMany" | "find" | "getOperations" | "subscribe"
> {
  read: Pick<
    IReactorReadClient,
    "get" | "getMany" | "find" | "getOperations" | "subscribe" | "newDocument"
  >;
  write: {
    execute(
      documentId: string,
      branch: string,
      actions: Action[],
    ): Promise<WriteHandle>;
    drives: Pick<IReactorClient["write"]["drives"], "addFile" | "moveNode">;
  };
  /**
   * Makes a new document in a drive and its first change, in one request. The
   * answer is that of the first change.
   */
  makeIn(
    driveId: string,
    document: PHDocument,
    first: Action[],
    parentFolder?: string,
  ): Promise<Awaited<WriteHandle["readable"]>>;
  /**
   * The documents of a drive that the person may read, all of them loaded. What
   * was withheld before is only asked for `again` when that is said.
   */
  filesOf(driveId: string, again?: boolean): Promise<FileNode[]>;
  /**
   * Keeps what was read of an open workspace as new as the Switchboard has it,
   * until the returned function is called.
   */
  stayFresh(
    driveId: string,
    api: Pick<IndexApi, "watchChanges">,
    workspaceId: string,
  ): () => void;
  /** Whether the Switchboard decides writes by policy (`document-policy.ts`). */
  enforcesPolicies(): Promise<boolean>;
  /** Connect's `addDocument`, which writes with the page's client only. */
  addDocument(
    driveId: string,
    name: string,
    documentType: string,
    parentFolder?: string,
  ): Promise<{
    id: string;
    name: string;
    documentType: string;
    parentFolder: string | null;
    kind: "file";
  }>;
  /** Connect's dispatch, which does the same, for one document. */
  dispatchTo(documentId: string): DocumentDispatch<Action>;
}

type OpenClient = {
  client: DriveClient;
  /** The store above the open drive: Connect's. */
  connect: PHStore | undefined;
  /** Another drive is shown here, such as in a list of workspaces. */
  elsewhere?: boolean;
};

export const OpenClientContext = createContext<OpenClient | undefined>(
  undefined,
);

/** The open drive's own client: undefined with Connect's, and for another drive. */
export function useOwnClient(): DriveClient | undefined {
  const open = useContext(OpenClientContext);
  return open?.elsewhere ? undefined : open?.client;
}

/** The same, wherever it is asked: the account is one for the whole app. */
export const useAccountClient = (): DriveClient | undefined =>
  useContext(OpenClientContext)?.client;

let open: DriveClient | undefined;

/** The open drive's own client, for code that isn't a component. */
export const openClient = () => open;

/** Names the open drive's client for as long as it is open. */
export function openWith(client: DriveClient): () => void {
  open = client;
  return () => {
    if (open === client) open = undefined;
  };
}
