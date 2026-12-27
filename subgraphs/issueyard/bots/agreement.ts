/**
 * What apps on one Switchboard agreed on so that a bot of one can use
 * another: an app leaves an offer in a registry they share, and the app with
 * the bots (Power Chat) finds it. Neither imports the other, so these are
 * Issueyard's own copies of the shapes.
 */

export type Values = Record<string, unknown>;

/** A query or a mutation in the name of the bot's owner; rejects on any error. */
export type Call = (
  /** A subgraph by its name; null for the reactor's own, which has all documents. */
  subgraph: string | null,
  query: string,
  variables?: Values,
) => Promise<Values>;

export type BotContext = {
  driveId: string;
  /** The document types an admin opened to the bot; null for all. */
  types: readonly string[] | null;
  /**
   * The bot's owner first, then everybody who will read the answer: lowercase
   * addresses, and an id no app knows for somebody without one.
   */
  readers: readonly string[];
  now: number;
  signal: AbortSignal;
  ask: Call;
  /** What the chat calls these people, by lowercase address. */
  names(addresses: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /** Kept for one question about one drive. */
  memory: Map<string, unknown>;
};

export type ChangeContext = BotContext & {
  change: Call;
  /** Names, not addresses. */
  by: { bot: string; owner: string; asker: string; decided: string };
  /** The same however often one change is carried out. */
  changeId: string;
};

/** `documents` are all that the text names, by their real ids. */
export type Answer = {
  text: string;
  documents: { id: string; title: string }[];
};

/**
 * What `run` gives back; with `follow` where Issueyard goes on by itself, and
 * with up to three pages of Issueyard as buttons: `at` is what follows the
 * drive's address in Connect.
 */
export type Done = Answer & {
  follow?: unknown;
  links?: { label: string; at: string }[];
};

/** How far that got: WAITING until it is over, well or not. */
export type Reached = { state: "WAITING" | "WELL" | "STUCK"; text: string };

export type BotTool = {
  name: string;
  description: string;
  parameters: object;
  reads: true;
  run(args: Values, ctx: BotContext): Promise<Answer>;
};

export type CardLine = { label: string; before?: string; after: string };

/** What a change would do; it is what people say yes to. */
export type Plan = {
  title: string;
  lines: CardLine[];
  /** The documents it changes, and the drive when it adds one. */
  touches: string[];
  /** How things are now: as long as it stays the same, so does the plan. */
  basis: string;
  todo: unknown;
};

export type BotChange = {
  name: string;
  label: string;
  about: string;
  description: string;
  parameters: object;
  /** Somebody always has to say yes, whatever an admin allowed. */
  careful: boolean;
  plan(args: Values, ctx: BotContext): Promise<Plan>;
  run(todo: unknown, ctx: ChangeContext): Promise<Done>;
  /**
   * Whether somebody may do this, by their role; else it goes by whether they
   * may write to what it touches. An older Power Chat never asks.
   */
  may?(who: string, todo: unknown, ctx: BotContext): Promise<boolean>;
  /** Asked again and again for a few minutes with what `run` left; reads only. An older Power Chat never asks. */
  follow?(what: unknown, ctx: BotContext): Promise<Reached>;
};

export type StoredRecord = {
  id: string;
  type: string;
  name: string;
  state: unknown;
};

export type Offer = {
  version: 1;
  editors: string[];
  types: string[];
  name: string;
  about: string;
  instructions: string;
  tools: BotTool[];
  changes: BotChange[];
  clean(
    records: readonly StoredRecord[],
    ctx: BotContext,
  ): Promise<Pick<StoredRecord, "id" | "name" | "state">[]>;
};

const REGISTRY = Symbol.for("powerhouse.assistants");

export function leaveOffer(from: string, offer: Offer): void {
  const shared = globalThis as Record<symbol, unknown>;
  const registry = (shared[REGISTRY] ??= new Map()) as Map<string, Offer>;
  registry.set(from, offer);
}

/**
 * A reason in words for people. Power Chat repeats only a plain `Error` to
 * them, by its name, so this doesn't get a name of its own.
 */
export class Refusal extends Error {}
