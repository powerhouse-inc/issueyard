import {
  createPHStore,
  getPHStore,
  subscribePHStore,
  subscribeToPHValue,
  type PHGlobal,
  type PHGlobalKey,
} from "@powerhousedao/reactor-browser";

/** What Connect may set after the page is loaded, on a page that binds no store. */
const CHANGES: PHGlobalKey[] = [
  "attachmentService",
  "documentCache",
  "drives",
  "loading",
  "modal",
  "reactorClient",
  "reactorClientModule",
  "renown",
  "selectedDriveId",
  "selectedNodeId",
  "toast",
  "vetraPackageManager",
];

/**
 * A store for Issueyard's part of the page: Connect's own, with `own` in place
 * of what it holds under those names. Connect's hooks below read from it and
 * need not know. `follow` passes on what Connect sets from then on.
 */
export function ownStore(own: Partial<PHGlobal>) {
  const store = createPHStore({ ...getPHStore(), ...own });
  const copy = () => {
    const connect: Partial<PHGlobal> = getPHStore() ?? {};
    for (const key of new Set([...Object.keys(connect), ...Object.keys(store)]))
      if (!(key in own))
        Reflect.set(store, key, connect[key as keyof PHGlobal]);
  };
  const follow = () => {
    copy();
    return onConnectChange(copy);
  };
  return { store, follow };
}

/** Calls `listener` when anything in Connect's store is set. */
export function onConnectChange(listener: () => void): () => void {
  const connect = getPHStore();
  try {
    if (connect) return subscribePHStore(connect, listener);
  } catch {
    // A plain object, or the store of another copy of the package: it is heard
    // through the page's events.
  }
  const keys = new Set([
    ...CHANGES,
    ...(Object.keys(connect ?? {}) as PHGlobalKey[]),
  ]);
  const stops = [...keys].map((key) => subscribeToPHValue(key, listener));
  return () => {
    for (const stop of stops) stop();
  };
}
