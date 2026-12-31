// The documents Issueyard holds in memory when it works on the Switchboard
// (`server-client.ts`). Connect's document cache sits on top: it keeps what the
// screen shows while the new loads, and asks here instead of the network. So
// this file decides when the server is asked, and in how many requests.
import {
  phDocumentFromGetDocument,
  type GraphQLReactorClient,
  type IDocumentCacheReader,
} from "@powerhousedao/reactor-browser";
import type { Action, PHDocument } from "document-model";
import { answerOf, isUnreachable } from "./unreachable.js";
import { WORKSPACE_TYPE } from "./workspace.js";

/** The reads this makes of the Switchboard's client. */
export type ServerReads = Pick<
  GraphQLReactorClient,
  "get" | "getMany" | "getOperations" | "find"
>;

/** As many documents as the Switchboard's client puts into one request. */
const AT_ONCE = 50;
const RETRY_FIRST_MS = 1000;
const RETRY_MAX_MS = 15_000;

/**
 * What the cache takes for "there is no such document". The same is said of one
 * the person may not read, which the browser's own copy never had either.
 */
const withheld = (id: string, cause: unknown) =>
  Object.assign(new Error(`Document not found: ${id}`, { cause }), {
    name: "DocumentNotFoundError",
  });

type Found = Map<string, PHDocument | Error>;
type ServerDocument = Parameters<typeof phDocumentFromGetDocument>[0];

/**
 * Reads up to `AT_ONCE` documents in one request. When the Switchboard
 * withholds one it answers the others all the same, but its client then throws.
 * So they are taken out of the error.
 */
async function readChunk(server: ServerReads, ids: string[]): Promise<Found> {
  try {
    const documents = await server.getMany(ids);
    return new Map(ids.map((id, i) => [id, documents[i]]));
  } catch (error) {
    if (isUnreachable(error)) throw error;
    const answer = answerOf(error);
    if (!answer) {
      // It answered nothing at all for one of them, without saying why.
      if (ids.length === 1) return new Map([[ids[0], withheld(ids[0], error)]]);
      return readMany(server, ids, 1);
    }
    const data = answer.data as
      | Record<string, { document?: ServerDocument } | null>
      | null
      | undefined;
    // The whole request was refused, which says nothing about the documents.
    if (!data) throw error;
    return new Map(
      ids.map((id, i) => {
        const document = data[`d${i}`]?.document;
        return [
          id,
          document ? phDocumentFromGetDocument(document) : withheld(id, error),
        ];
      }),
    );
  }
}

/** Reads `ids`, each with its document or why there is none. */
async function readMany(
  server: ServerReads,
  ids: string[],
  atOnce = AT_ONCE,
): Promise<Found> {
  const chunks: string[][] = [];
  for (let from = 0; from < ids.length; from += atOnce)
    chunks.push(ids.slice(from, from + atOnce));
  const answers = await Promise.all(
    chunks.map((chunk) => readChunk(server, chunk)),
  );
  return new Map(answers.flatMap((answer) => [...answer]));
}

/** `predicted`, for whoever is signed in. */
type Predict = (document: PHDocument, actions: readonly Action[]) => PHDocument;

/** How far a document's history goes. It only ever grows. */
const reach = (document: PHDocument) =>
  Object.values(document.header.revision).reduce((sum, n) => sum + n, 0);

/** What a document says, in an order that doesn't depend on the answer. */
const content = ({ header: { name, meta }, state }: PHDocument) =>
  JSON.stringify([
    name,
    meta,
    Object.entries(state).sort(([a], [b]) => (a < b ? -1 : 1)),
  ]);

/** A document, with when it was asked for and when it came. */
type Answer = { document: PHDocument; asked: number; came: number };

type Held = {
  /** As the Switchboard answered it. */
  answered: Answer;
  /** What was read while a change was on its way: it may hold it or not. */
  aside?: Answer;
  /** The changes that aren't confirmed yet, in order. */
  waiting: (readonly Action[])[];
  /** `answered` with what is waiting on top. */
  shown: PHDocument;
};

export class HeldDocuments {
  /** What Connect's document cache reads from. */
  readonly reader: IDocumentCacheReader;
  /**
   * Called when the document a screen should show became another one:
   * `confirmed` when the Switchboard has it like that.
   */
  onShown: (document: PHDocument, confirmed: boolean) => void = () => undefined;
  readonly #server: ServerReads;
  readonly #predict: Predict;
  readonly #held = new Map<string, Held>();
  /** Why there is none, by id. Not asked for again each time a drive is listed. */
  readonly #withheld = new Map<string, Error>();
  /** Held, but the Switchboard refused them later. */
  readonly #doubted = new Map<string, Error>();
  #ended = false;
  /** Counts what is asked for and what comes, to tell what was first. */
  #time = 0;

  constructor(
    server: ServerReads,
    subscribe: IDocumentCacheReader["subscribe"],
    /** What `actions` make of a document. */
    predict: Predict,
  ) {
    this.#server = server;
    this.#predict = predict;
    this.reader = {
      get: ((id: string) => this.#first(id)) as IDocumentCacheReader["get"],
      getMany: ((ids: string[]) => this.#firstMany(ids)) as NonNullable<
        IDocumentCacheReader["getMany"]
      >,
      find: server.find.bind(server),
      getOperations: server.getOperations.bind(server),
      subscribe,
    };
  }

  /** The document as a screen shows it, if it is held. */
  shown(id: string): PHDocument | undefined {
    return this.#held.get(id)?.shown;
  }

  /** The same without the changes that are still on their way. */
  answered(id: string): PHDocument | undefined {
    return this.#held.get(id)?.answered.document;
  }

  ids(): string[] {
    return [...this.#held.keys()];
  }

  /** Call it before asking the Switchboard, and hand it on with the answer. */
  asking(): number {
    return ++this.#time;
  }

  /**
   * The newer of two answers. With the same revision their content can differ:
   * the Switchboard (Powerhouse 6.3.20) reads the content first and asks for
   * the revision after, so a change in between is counted and missing. What was
   * asked for after the other one came is right then. If the two overlapped,
   * nobody can tell: it stays with `here`, and asks once more.
   */
  #newer(here: Answer, there: Answer): Answer {
    const further = reach(there.document) - reach(here.document);
    if (further !== 0) return further > 0 ? there : here;
    if (content(there.document) === content(here.document)) return here;
    if (there.asked > here.came) return there;
    if (here.asked <= there.came)
      this.refresh([here.document.header.id]).catch(() => undefined);
    return here;
  }

  /**
   * Keeps a document the Switchboard answered, unless a newer one is here.
   * `asked` is what `asking()` said before it was asked for.
   */
  take(document: PHDocument, asked: number): void {
    if (this.#ended) return;
    const { id } = document.header;
    const answer = { document, asked, came: ++this.#time };
    const held = this.#held.get(id);
    this.#doubted.delete(id);
    const wasWithheld = this.#withheld.delete(id);
    if (!held) {
      this.#held.set(id, { answered: answer, waiting: [], shown: document });
      if (wasWithheld) this.onShown(document, true);
    } else if (held.waiting.length > 0)
      held.aside = held.aside ? this.#newer(held.aside, answer) : answer;
    else if (this.#newer(held.answered, answer) === answer) {
      held.answered = answer;
      held.shown = document;
      this.onShown(document, true);
    }
  }

  /**
   * Shows a change that is sent now. Call the answer once it is known how that
   * went: with the document as the Switchboard has it then, and what `asking()`
   * said before (0 if it was only worked out here), or with nothing when the
   * change didn't arrive.
   */
  expect(
    id: string,
    actions: readonly Action[],
  ): (document?: PHDocument, asked?: number) => void {
    const held = this.#held.get(id);
    held?.waiting.push(actions);
    if (held) {
      held.shown = this.#predict(held.shown, actions);
      this.onShown(held.shown, false);
    }
    return (document, asked = 0) => {
      if (!held || this.#held.get(id) !== held) {
        if (document) this.take(document, asked);
        return;
      }
      held.waiting = held.waiting.filter((one) => one !== actions);
      const before = held.answered;
      // The document after the change comes first: it surely holds it.
      for (const answer of [
        document && { document, asked, came: ++this.#time },
        held.aside,
      ])
        if (answer) held.answered = this.#newer(held.answered, answer);
      held.aside = undefined;
      held.shown = held.waiting.reduce(this.#predict, held.answered.document);
      this.onShown(held.shown, held.answered !== before);
    };
  }

  /**
   * Reads documents again. Answers whether the drive has to be listed again:
   * one of them is new here, or the person may not read it any more.
   */
  async refresh(ids: string[]): Promise<boolean> {
    const known = ids.filter((id) => this.#held.has(id));
    for (const id of ids) this.#withheld.delete(id);
    const asked = this.asking();
    const found = await readMany(this.#server, known);
    if (this.#ended) return never();
    let relist = known.length < ids.length;
    for (const [id, answer] of found)
      if (answer instanceof Error) {
        this.#doubted.set(id, answer);
        relist = true;
      } else this.take(answer, asked);
    return relist;
  }

  /** Whether the person lost the whole workspace, not one of its documents. */
  get isLost(): boolean {
    return [...this.#doubted.keys()].some(
      (id) => this.shown(id)?.header.documentType === WORKSPACE_TYPE,
    );
  }

  /** Has the next listing ask for what was withheld, if anything was. */
  askAgain(): boolean {
    const some = this.#withheld.size > 0;
    this.#withheld.clear();
    return some;
  }

  /**
   * Lets go of everything: another person signs in. Answers that are still on
   * their way are thrown away. Answers what was held.
   */
  end(): string[] {
    const ids = [...this.#held.keys(), ...this.#withheld.keys()];
    this.#ended = true;
    this.#held.clear();
    this.#withheld.clear();
    this.#doubted.clear();
    return ids;
  }

  /**
   * Loads those of these documents that aren't held, and answers the ones the
   * person may read. The cache isn't told of the others: it asks for each of
   * them alone, and halves what it asked for with it, again and again.
   */
  async present(ids: string[], again = false): Promise<PHDocument[]> {
    if (again) for (const id of ids) this.#withheld.delete(id);
    // The drive itself can be read, so these really are gone. Without the
    // drive, what is on the screen stays there until the page loads again.
    if (!this.isLost)
      for (const [id, why] of this.#doubted) {
        this.#held.delete(id);
        this.#doubted.delete(id);
        this.#withheld.set(id, why);
      }
    await this.#need(ids);
    return ids.flatMap((id) => this.shown(id) ?? []);
  }

  async #first(id: string): Promise<PHDocument> {
    await this.#need([id]);
    return this.#answer(id);
  }

  async #firstMany(ids: string[]): Promise<PHDocument[]> {
    await this.#need(ids);
    return ids.map((id) => this.#answer(id));
  }

  #answer(id: string): PHDocument {
    const document = this.shown(id);
    if (document) return document;
    throw this.#withheld.get(id) ?? withheld(id, undefined);
  }

  async #need(ids: string[]): Promise<void> {
    if (this.#ended) return never();
    const missing = ids.filter(
      (id) => !this.#held.has(id) && !this.#withheld.has(id),
    );
    if (missing.length > 0) await this.#load(missing);
  }

  /**
   * Loads documents for the first time. Without a connection it waits for one:
   * the cache doesn't ask again for a document it failed to get.
   */
  async #load(ids: string[]): Promise<void> {
    for (let wait = RETRY_FIRST_MS; ; wait = Math.min(wait * 2, RETRY_MAX_MS)) {
      try {
        const asked = this.asking();
        const found = await readMany(this.#server, ids);
        if (this.#ended) return never();
        for (const [id, answer] of found)
          if (answer instanceof Error) this.#withheld.set(id, answer);
          else this.take(answer, asked);
        return;
      } catch (error) {
        if (this.#ended) return never();
        if (!isUnreachable(error)) throw error;
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
  }
}

/** What somebody who signed out still waits for. */
const never = () => new Promise<never>(() => undefined);
