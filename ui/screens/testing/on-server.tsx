// A drive with a workspace on the Switchboard of `fake-switchboard.ts`, opened
// by ALICE with Issueyard's own client: for tests of what it reads, writes and
// shows.
import {
  act,
  cleanup,
  render,
  type RenderResult,
} from "@testing-library/react";
import { driveDocumentModelModule } from "@powerhousedao/shared/document-drive";
import { ReactorGroupV1 } from "@powerhousedao/reactor-group";
import type { PHDocument } from "document-model";
import { Suspense, useLayoutEffect, type ReactNode } from "react";
import { vi } from "vitest";
import { DriveClientProvider, forgetRead } from "../../lib/drive-client.js";
import {
  useAccountReactorClient,
  useFullReactorClient,
  useReactorClient,
} from "../../lib/reactor.js";
import { useStayFresh } from "../../lib/stay-fresh.js";
import { useDriveFiles, useWorkspaceData } from "../../lib/workspace.js";
import { ALICE, BOB, issue, project, workspace } from "./documents.js";
import { fakeConnect } from "./fake-connect.js";
import { FakeIndexApi } from "./fake-index-api.js";
import { FakeSwitchboard, SERVER } from "./fake-switchboard.js";

export const DRIVE = "drive-1";

/** A client of Connect that is only told apart from another. */
export const connects = (name: string) => ({
  name,
  read: { get: () => undefined },
  write: {},
  subscribe: () => () => undefined,
  getOutgoingRelationshipEdges: () => Promise.resolve({ results: [] }),
});

function group(id: string, members: string[]): PHDocument {
  const made = ReactorGroupV1.utils.createDocument() as unknown as PHDocument;
  return {
    ...made,
    header: { ...made.header, id, documentType: "powerhouse/reactor-group" },
    state: { ...made.state, global: { members } } as never,
  };
}

/** What the screens get, as the last render had it. */
type Seen = {
  data?: ReturnType<typeof useWorkspaceData>;
  files?: ReturnType<typeof useDriveFiles>;
  client?: unknown;
  full?: unknown;
  account?: unknown;
};

/** A part of the app that shows the workspace, and nothing else. */
const screenOf = ({ seen, api, blank }: OnServer) =>
  function Screen() {
    const files = useDriveFiles(DRIVE);
    const data = useWorkspaceData(DRIVE, files);
    useStayFresh(DRIVE, api, data?.workspace.header.id);
    const now = {
      files,
      data,
      client: useReactorClient(),
      full: useFullReactorClient(),
      account: useAccountReactorClient(),
    };
    useLayoutEffect(() => {
      if (seen.data && !now.data) blank();
      Object.assign(seen, now);
    });
    return null;
  };

const waitingOf = ({ seen, blank }: OnServer) =>
  function Waiting() {
    useLayoutEffect(() => {
      if (seen.data) blank();
    });
    return null;
  };

export class OnServer {
  readonly server = new FakeSwitchboard();
  readonly api = new FakeIndexApi();
  readonly connect = fakeConnect({
    reactorClientModule: { client: connects("copy") },
    reactorClient: connects("copy"),
    documentCache: undefined,
  });
  readonly seen: Seen = {};
  /** How often a loading state took the place of what was on the screen. */
  blanks = 0;
  readonly blank = () => void this.blanks++;

  constructor() {
    vi.stubGlobal("fetch", this.server.fetch);
  }

  /** A workspace with `count` issues, in which ALICE and BOB are members. */
  fill(count: number) {
    const space = workspace();
    const web = project({ workspaceId: space.header.id });
    const documents: PHDocument[] = [
      space,
      web,
      group("roster-owners", [ALICE]),
      group("roster-admins", []),
      group("roster-members", [BOB]),
      group("roster-guests", []),
      group("roster-bots", []),
    ];
    for (let i = 0; i < count; i++)
      documents.push(
        issue({ id: `issue-${i}`, projectId: web.header.id, title: `No ${i}` }),
      );
    for (const document of documents) this.server.put(document, DRIVE);
    this.server.put(
      driveDocumentModelModule.utils.createDocument(),
      undefined,
      DRIVE,
    );
    return { space, web };
  }

  readonly Screen = screenOf(this);
  /** The app's skeleton. */
  readonly Waiting = waitingOf(this);

  open = (
    children: ReactNode = (
      <Suspense fallback={<this.Waiting />}>
        <this.Screen />
      </Suspense>
    ),
  ): RenderResult =>
    render(
      <DriveClientProvider server={SERVER} api={this.api}>
        {children}
      </DriveClientProvider>,
    );

  titles = () =>
    this.seen.data?.issues.map((one) => one.state.global.title) ?? [];

  /** Goes to another app of the page. */
  leave = () => cleanup();

  close() {
    cleanup();
    forgetRead();
    vi.unstubAllGlobals();
  }
}

export const settle = (ms = 20) =>
  act(() => new Promise((resolve) => setTimeout(resolve, ms)));

export const setTitle = (title: string) => ({
  id: crypto.randomUUID(),
  type: "SET_TITLE",
  scope: "global",
  timestampUtcMs: "2026-12-30T11:00:00.000Z",
  input: { title, at: "2026-12-30T11:00:00.000Z" },
});
