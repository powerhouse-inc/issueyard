// The documents Issueyard holds in memory when it works on the Switchboard
// (`server-client.ts`). Connect's document cache sits on top: it keeps what the
// screen shows while the new loads, and asks here instead of the network. So
// this file decides when the server is asked, and in how many requests.
import {
  phDocumentFromGetDocument,
  type GraphQLReactorClient,
  type IDocumentCacheReader,
} from "@powerhousedao/reactor-browser";
import type { PHDocument } from "document-model";
import { answerOf, isUnreachable } from "./unreachable.js";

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

/** How far a document's history goes. It only ever grows. */
const reach = (document: PHDocument) =>
  Object.values(document.header.revision).reduce((sum, n) => sum + n, 0);

export class HeldDocuments {
  /** What Connect's document cache reads from. */
  readonly reader: IDocumentCacheReader;
  /** Called when the document a screen should show became another one. */
  onShown: (document: PHDocument) => void = () => undefined;
  readonly #server: ServerReads;
  readonly #held = new Map<string, PHDocument>();
  /** Why there is none, by id. Not asked for again each time a drive is listed. */
  readonly #withheld = new Map<string, Error>();
  #ended = false;

  constructor(
    server: ServerReads,
    subscribe: IDocumentCacheReader["subscribe"],
  ) {
    this.#server = server;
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
    return this.#held.get(id);
  }

  /** Keeps a document the Switchboard answered, unless a newer one is here. */
  take(document: PHDocument): void {
    if (this.#ended) return;
    const { id } = document.header;
    const held = this.#held.get(id);
    this.#withheld.delete(id);
    if (held && reach(document) <= reach(held)) return;
    this.#held.set(id, document);
    if (held) this.onShown(document);
  }

  /**
   * Lets go of everything: another person signs in. Answers that are still on
   * their way are thrown away. Answers what was held.
   */
  end(): string[] {
    const ids = [...this.#held.keys()];
    this.#ended = true;
    this.#held.clear();
    this.#withheld.clear();
    return ids;
  }

  /**
   * Loads those of these documents that aren't held, and answers the ones the
   * person may read. The cache isn't told of the others: it asks for each of
   * them alone, and halves what it asked for with it, again and again.
   */
  async present(ids: string[], again = false): Promise<PHDocument[]> {
    if (again) for (const id of ids) this.#withheld.delete(id);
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
        const found = await readMany(this.#server, ids);
        if (this.#ended) return never();
        for (const [id, answer] of found)
          if (answer instanceof Error) this.#withheld.set(id, answer);
          else this.take(answer);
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
