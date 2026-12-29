import type { Action } from "document-model";
import { behind, noteBehind } from "./behind.js";

/**
 * Who asked the Switchboard for a change that carries no signature of its own,
 * such as one from a script or a coding agent. The Switchboard signs it with an
 * empty name, but it had asked who may make it: that answer is kept here for a
 * moment, for the inbox and the webhooks.
 */
type Asked = { address: string; at: number };

/** What decides on a change, in the Switchboard: one for every way to make it. */
export type Decides = {
  canMutate(
    documentId: string,
    type: string,
    address?: string,
  ): Promise<boolean>;
  canWrite(documentId: string, address?: string): Promise<boolean>;
  isSupremeAdmin(address?: string): boolean;
};

/** What carries a change out, in the Switchboard. */
export type Writes = {
  execute(
    documentId: string,
    branch: string,
    actions: Action[],
    ...rest: never[]
  ): Promise<unknown>;
  deleteDocument(documentId: string, ...rest: never[]): Promise<unknown>;
};

const MOST = 2_000;
/** An operation arrives at once; later, it may be somebody else's. */
const FRESH_MS = 30_000;
/** Two people this close: it isn't clear whose it is. */
const CLOSE_MS = 5_000;
const DELETES = "delete";

type Running = {
  getStore(): Asked | undefined;
  enterWith(asked: Asked | undefined): void;
};

/**
 * What a request carries along while it runs. Asked for at run time, not
 * imported: a drive that lives in a browser loads this file too, and there
 * nobody else asks for anything.
 */
function running(): Running {
  const node = (
    globalThis as { process?: Partial<NodeJS.Process> }
  ).process?.getBuiltinModule?.("node:async_hooks");
  return node
    ? new node.AsyncLocalStorage<Asked | undefined>()
    : { getStore: () => undefined, enterWith: () => undefined };
}

// One for the process, however often this module is loaded.
const KEY = Symbol.for("issueyard.askers");
type Kept = {
  asked: Map<string, Asked[]>;
  watched: WeakSet<object>;
  /** The administrator whose request is running. */
  admin: Running;
};
const kept: Kept = ((globalThis as { [KEY]?: Kept })[KEY] ??= {
  asked: new Map(),
  watched: new WeakSet(),
  admin: running(),
});

export function noteAsker(
  documentId: string,
  type: string,
  address: string,
  at = Date.now(),
): void {
  const { asked } = kept;
  const key = `${documentId} ${type}`;
  const by = address.toLowerCase();
  const others = (asked.get(key) ?? []).filter((one) => one.address !== by);
  asked.delete(key);
  asked.set(key, [...others.slice(-3), { address: by, at }]);
  for (const oldest of asked.keys()) {
    if (asked.size <= MOST) break;
    asked.delete(oldest);
  }
}

/** Whoever was let make this change just now, unless two people were. */
export function askerOf(
  documentId: string,
  type: string,
  now = Date.now(),
): string | undefined {
  const fresh = (kept.asked.get(`${documentId} ${type}`) ?? []).filter(
    ({ at }) => now - at <= FRESH_MS,
  );
  const last = fresh.at(-1);
  if (!last || fresh.some((one) => one !== last && last.at - one.at < CLOSE_MS))
    return undefined;
  return last.address;
}

export const deleterOf = (documentId: string, now?: number) =>
  askerOf(documentId, DELETES, now);

const isSigned = (action: Action): boolean =>
  !!action.context?.signer?.signatures.length;

/** For an administrator, nothing is asked: the request itself says who it is. */
function noteAdmin(ids: string[]): void {
  const admin = kept.admin.getStore();
  if (admin && Date.now() - admin.at <= FRESH_MS)
    noteBehind(
      ids.filter((id) => !behind(id)),
      { address: admin.address },
    );
}

/** Only listens: what is decided and written stays the same. */
export function watchAskers(decides: Decides, writes: Writes): void {
  if (!kept.watched.has(decides)) {
    kept.watched.add(decides);
    const canMutate = decides.canMutate.bind(decides);
    const canWrite = decides.canWrite.bind(decides);
    const isSupremeAdmin = decides.isSupremeAdmin.bind(decides);
    decides.canMutate = async (documentId, type, address) => {
      const may = await canMutate(documentId, type, address);
      if (may && address) noteAsker(documentId, type, address);
      return may;
    };
    decides.canWrite = async (documentId, address) => {
      const may = await canWrite(documentId, address);
      if (may && address) noteAsker(documentId, DELETES, address);
      return may;
    };
    decides.isSupremeAdmin = (address) => {
      const is = isSupremeAdmin(address);
      // Whoever isn't one takes away what another request may have left here.
      kept.admin.enterWith(
        is && address ? { address, at: Date.now() } : undefined,
      );
      return is;
    };
  }
  if (!kept.watched.has(writes)) {
    kept.watched.add(writes);
    const execute = writes.execute.bind(writes);
    const deleteDocument = writes.deleteDocument.bind(writes);
    writes.execute = (documentId, branch, actions, ...rest) => {
      noteAdmin(actions.filter((one) => !isSigned(one)).map(({ id }) => id));
      return execute(documentId, branch, actions, ...rest);
    };
    writes.deleteDocument = (documentId, ...rest) => {
      noteAdmin([documentId]);
      return deleteDocument(documentId, ...rest);
    };
  }
}
