/**
 * Who is behind what the Switchboard signs itself: whoever asked a chat's bot,
 * deleted a document in the app, or set off an automatic step. An operation has
 * no room for that, so whoever sends one notes it here, and the inbox and the
 * webhooks look it up moments later. It lasts as long as this server runs.
 */
import type { OperationWithContext } from "document-model";
import { signerOf } from "./operations.js";

export type Behind = {
  address: string | null;
  appKey?: string | null;
  /** By what means, such as "through the bot Helper". */
  through?: string;
  /** Issueyard's own step, which that person only set off. */
  automatic?: true;
};

const MOST = 5_000;
// One for the process, however often this module is loaded.
const KEY = Symbol.for("issueyard.behind");
const noted = ((globalThis as { [KEY]?: Map<string, Behind> })[KEY] ??=
  new Map());

/** `ids` are those of the actions, or of the document that will be deleted. */
export function noteBehind(ids: readonly string[], by: Behind): void {
  for (const id of ids) noted.set(id, by);
  for (const id of noted.keys()) {
    if (noted.size <= MOST) break;
    noted.delete(id);
  }
}

export const behind = (id: string): Behind | undefined => noted.get(id);

/** Behind an operation that sets off another one. */
export const behindOf = (entry: OperationWithContext): Behind =>
  behind(entry.operation.action.id) ?? signerOf(entry);
