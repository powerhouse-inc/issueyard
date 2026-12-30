// The one place that decides whether Issueyard works on the drive's
// Switchboard or in this browser's copy of the drive. No screen asks: they read
// and write through the door (`reactor.ts`) and Connect's hooks, and get what
// was decided here.
//
// | Connect                                   | A drive            | Works on   |
// | ----------------------------------------- | ------------------ | ---------- |
// | keeps copies                              | synced             | the server |
// | keeps copies                              | only in it         | the copy   |
// | keeps none (`reactorClient: "remote"`)    | any                | the server |
// | the desktop's, or a Switchboard's own page | any               | as Connect |
import {
  getPHStore,
  PHStoreProvider,
  usePHStore,
  useUser,
  type PHGlobal,
  type PHStore,
} from "@powerhousedao/reactor-browser";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { connectIsClient, keepFresh } from "./connect-client.js";
import type { IndexApi } from "./index-api.js";
import { OpenClientContext, openWith } from "./open-client.js";
import { onConnectChange, ownStore } from "./own-store.js";
import { serverClient, signedIn, type ServerClient } from "./server-client.js";

/** Whether a drive that has a Switchboard is read and written there. */
const worksOnServer = () =>
  getPHStore()?.reactorClientModule !== undefined || connectIsClient();

/**
 * Gives the open drive the client it works with. Mounted only for a drive
 * whose Switchboard is known (`useDriveSwitchboard`): one that is only in this
 * browser never gets here.
 */
export function DriveClientProvider(props: {
  server: string;
  api: IndexApi;
  children?: ReactNode;
}) {
  const [onServer] = useState(worksOnServer);
  const person = useUser()?.address.toLowerCase();
  // What the page around the drive reads from Connect stays fresh too.
  useEffect(() => (onServer ? keepFresh() : undefined), [onServer]);
  if (!onServer) return props.children;
  // Another person starts anew: nothing of the one before stays on the screen.
  return <OnServer {...props} person={person} key={person ?? ""} />;
}

function OnServer(props: {
  server: string;
  api: IndexApi;
  person: string | undefined;
  children?: ReactNode;
}) {
  const { server, api, person } = props;
  const connect = usePHStore();
  const client = useMemo(
    () => (person ? clientOf(person, server, api) : undefined),
    [person, server, api],
  );
  const { store, follow } = useMemo(() => ownStore(inStore(client)), [client]);
  useEffect(() => follow(), [follow]);
  useLayoutEffect(() => client && openWith(client), [client]);
  const open = useMemo(() => client && { client, connect }, [client, connect]);
  return (
    <OpenClientContext.Provider value={open}>
      <PHStoreProvider store={store}>{props.children}</PHStoreProvider>
    </OpenClientContext.Provider>
  );
}

/**
 * Another drive shown inside the open one, such as a row of the switcher. It
 * may live on another Switchboard, so it is read as Connect holds it.
 */
export function OtherDrive(props: { children?: ReactNode }) {
  const open = useContext(OpenClientContext);
  const elsewhere = useMemo(() => open && { ...open, elsewhere: true }, [open]);
  if (!open) return props.children;
  return (
    <OpenClientContext.Provider value={elsewhere}>
      {/* Without a store the hooks read the page's, whatever the type says. */}
      <PHStoreProvider store={open.connect as PHStore}>
        {props.children}
      </PHStoreProvider>
    </OpenClientContext.Provider>
  );
}

/** The client under the names by which Connect's hooks look for it. */
const inStore = (client: ServerClient | undefined) =>
  ({
    reactorClient: client,
    fullReactorClient: client,
    reactor: client && { read: client.read, write: client.write },
    documentCache: client?.cache,
  }) as unknown as Partial<PHGlobal>;

type Holder = {
  person: string;
  /** By Switchboard. */
  clients: Map<string, ServerClient>;
  stop: () => void;
};

/**
 * What the page read for the person who is signed in. It outlives the open
 * drive, so that coming back to it shows it at once.
 */
let holder: Holder | undefined;

/** Forgets what was read. For the end of a sign-in, and for tests. */
export function forgetRead(): void {
  const { clients, stop } = holder ?? {};
  holder = undefined;
  stop?.();
  for (const client of clients?.values() ?? []) client.end();
}

function clientOf(person: string, server: string, api: IndexApi) {
  if (holder?.person !== person) {
    forgetRead();
    holder = { person, clients: new Map(), stop: whenGone(person, forgetRead) };
  }
  const { clients } = holder;
  const known = clients.get(server);
  if (known) return known;
  const client = serverClient({
    server,
    person,
    enforcesPolicies: once(
      async () => !(await api.serverInfo()).trustedTeamMode,
    ),
    driveType: (driveId) =>
      getPHStore()?.drives?.find((drive) => drive.header.id === driveId)?.header
        .documentType,
  });
  clients.set(server, client);
  return client;
}

/** Asks until there is an answer, and keeps that one. */
function once<T>(ask: () => Promise<T>): () => Promise<T> {
  let answer: Promise<T> | undefined;
  return () => {
    answer ??= ask().catch((error: unknown) => {
      answer = undefined;
      throw error;
    });
    return answer;
  };
}

/**
 * Calls `then` as soon as `person` isn't the one who is signed in, also when no
 * part of Issueyard is on the screen.
 */
function whenGone(person: string, then: () => void): () => void {
  let renown: PHGlobal["renown"];
  let stopRenown: (() => void) | undefined;
  const follow = () => {
    const now = getPHStore()?.renown;
    if (now === renown) return;
    stopRenown?.();
    renown = now;
    stopRenown = now?.on("user", (user) => {
      if (user?.address.toLowerCase() !== person) then();
    });
  };
  const stopConnect = onConnectChange(() => {
    follow();
    if (signedIn() !== person) then();
  });
  follow();
  return () => {
    stopConnect();
    stopRenown?.();
  };
}
