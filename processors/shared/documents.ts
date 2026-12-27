/**
 * Reads whole documents and their operations through the reactor read
 * client, for the rebuilds of 02 "Recovery", which start from documents
 * rather than from deliveries.
 */
import type { OperationWithContext } from "document-model";
import { messageOf } from "./operations.js";

export type RecoveredDocument = {
  header: {
    id: string;
    documentType: string;
    createdAtUtcIso?: string;
    /** The next index of each scope. */
    revision?: Record<string, number>;
  };
  state: { global: unknown; auth?: unknown };
};

export type RecoveredOperation = OperationWithContext["operation"];

type Paged<T> = { results: T[]; nextCursor?: string | null };

/** The read client calls recovery uses, as `module.read` offers them. */
export type DocumentSource = {
  find(
    search: { type: string },
    view?: { branch?: string },
    paging?: { cursor: string; limit: number },
  ): Promise<unknown>;
  getOperations(
    documentId: string,
    view?: { branch?: string; scopes?: string[] },
    filter?: undefined,
    paging?: { cursor: string; limit: number },
  ): Promise<unknown>;
};

const PAGE = 500;

async function all<T>(
  page: (cursor: string) => Promise<unknown>,
): Promise<T[]> {
  const out: T[] = [];
  let cursor = "";
  do {
    const { results, nextCursor } = (await page(cursor)) as Paged<T>;
    out.push(...results);
    cursor = nextCursor ?? "";
  } while (cursor);
  return out;
}

/**
 * Every document of one type. The host's pages are offsets into a list
 * ordered by last change, so an edit or a deletion between two pages moves a
 * document past the next one. One page holds the whole list (below Postgres'
 * limit of parameters); where a host makes more of it, the list is read
 * again until it shows nothing new.
 */
export async function* eachDocument(
  source: DocumentSource,
  type: string,
): AsyncGenerator<RecoveredDocument> {
  const seen = new Set<string>();
  for (let more = true; more;) {
    let cursor = "";
    let pages = 0;
    let fresh = 0;
    do {
      const { results, nextCursor } = (await source.find(
        { type },
        { branch: "main" },
        { cursor, limit: 32_000 },
      )) as Paged<RecoveredDocument>;
      pages += 1;
      for (const document of results) {
        if (seen.has(document.header.id)) continue;
        seen.add(document.header.id);
        fresh += 1;
        yield document;
      }
      cursor = nextCursor ?? "";
    } while (cursor);
    more = pages > 1 && fresh > 0;
  }
}

export function documentsOfType(
  source: DocumentSource,
  type: string,
): Promise<RecoveredDocument[]> {
  return Array.fromAsync(eachDocument(source, type));
}

/** Work on many documents, of which none stops the others. `check` reports what failed. */
export class RecoveryPass {
  private readonly failures: string[] = [];

  async attempt(id: string, work: () => Promise<unknown>): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.failures.push(`${id}: ${messageOf(error)}`);
    }
  }

  async documents(
    source: DocumentSource,
    type: string,
    visit: (document: RecoveredDocument) => Promise<unknown>,
  ): Promise<void> {
    await this.attempt(type, async () => {
      for await (const document of eachDocument(source, type))
        await this.attempt(document.header.id, () => visit(document));
    });
  }

  check(): void {
    if (this.failures.length > 0) throw new Error(this.failures.join("\n"));
  }
}

const RETRY_MS = 5_000;
const LONGEST_RETRY_MS = 10 * 60_000;

/**
 * A recovery that comes back by itself while it fails: after 5 seconds at
 * first, then later and later, since a document may stay unreadable. `run`
 * still reports the failure; `retry` asks for a run after one elsewhere.
 */
export function recovery(
  what: string,
  task: () => Promise<void>,
  active: () => boolean,
): { run: () => Promise<void>; retry: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wait = RETRY_MS;
  const retry = () => {
    if (timer || !active()) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (active()) run().catch(() => undefined);
    }, wait);
    // A browser's timers have no unref.
    timer.unref?.();
    wait = Math.min(wait * 2, LONGEST_RETRY_MS);
  };
  const run = async () => {
    try {
      await task();
      wait = RETRY_MS;
    } catch (error) {
      console.warn(`${what} failed: ${messageOf(error)}`);
      retry();
      throw error;
    }
  };
  return { run, retry };
}

export function globalOperations(
  source: DocumentSource,
  documentId: string,
): Promise<RecoveredOperation[]> {
  return operationsOf(source, documentId, "global");
}

/** Every operation of one scope of a document, in their order. */
export function operationsOf(
  source: DocumentSource,
  documentId: string,
  scope: string,
): Promise<RecoveredOperation[]> {
  return all((cursor) =>
    source.getOperations(
      documentId,
      { branch: "main", scopes: [scope] },
      undefined,
      { cursor, limit: PAGE },
    ),
  );
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Runs the rebuilds of 02 "Recovery" one after another: each holds the
 * read-model store's connection for long stretches, and two at once starve
 * the processors starting beside them.
 */
export function runRecovery<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}
