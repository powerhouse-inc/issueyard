/**
 * 02 "Recovery" for the index. The host starts each new version of the
 * package at the present, and it keeps its cursors in another store than the
 * index, so the index itself finds what it hasn't seen: a document whose last
 * operation is newer than its row's `head_operation_index`, a document
 * without a row, and a row whose document is gone. The operations a row lacks
 * are given to the projection as the host would have delivered them, each
 * with the state it left, so activity, status history and plan revisions
 * follow too.
 */
import type { OperationWithContext } from "document-model";
import {
  createReducer,
  garbageCollect,
  replayDocumentVersioned,
  requireStateReducer,
  sortOperations,
} from "document-model";
import {
  Initiative,
  initiativeUpgradeManifest,
} from "../../document-models/initiative/index.js";
import {
  issueUpgradeManifest,
  IssueV1,
  IssueV2,
} from "../../document-models/issue/index.js";
import { Plan, planUpgradeManifest } from "../../document-models/plan/index.js";
import {
  Project,
  projectUpgradeManifest,
} from "../../document-models/project/index.js";
import {
  Workspace,
  workspaceUpgradeManifest,
} from "../../document-models/workspace/index.js";
import {
  DOCUMENT_TYPES,
  RecoveryPass,
  globalOperations,
  operationsOf,
  type DocumentReader,
  type DocumentSource,
  type RecoveredOperation,
  type StoredDocument,
} from "../shared/index.js";
import type { IndexDb } from "./projection.js";

/** The main row of each type, in the order that lets a row find the ones it needs. */
const ROWS = [
  [DOCUMENT_TYPES.workspace, "workspaces"],
  [DOCUMENT_TYPES.project, "projects"],
  [DOCUMENT_TYPES.initiative, "initiatives"],
  [DOCUMENT_TYPES.issue, "issues"],
  [DOCUMENT_TYPES.plan, "plans"],
] as const;

type Config = Parameters<typeof replayDocumentVersioned>[2];
type Reducer = Config["reducers"][number];
type Model = Pick<Config, "reducers" | "upgradeManifest">;

const model = (
  versions: readonly { reducer: unknown }[],
  upgradeManifest: unknown,
): Model => ({
  reducers: Object.fromEntries(
    versions.map(({ reducer }, i) => [i + 1, reducer as Reducer]),
  ),
  upgradeManifest: upgradeManifest as Model["upgradeManifest"],
});

const MODELS: Record<string, Model> = {
  [DOCUMENT_TYPES.workspace]: model([Workspace], workspaceUpgradeManifest),
  [DOCUMENT_TYPES.project]: model([Project], projectUpgradeManifest),
  [DOCUMENT_TYPES.initiative]: model([Initiative], initiativeUpgradeManifest),
  [DOCUMENT_TYPES.issue]: model([IssueV1, IssueV2], issueUpgradeManifest),
  [DOCUMENT_TYPES.plan]: model([Plan], planUpgradeManifest),
};

/**
 * The global state, as JSON, that each operation after `head` left, by its
 * index. Throws when the last one isn't the state the reactor stored: the
 * replay compares its hash.
 */
export function statesOf(
  document: StoredDocument,
  spine: RecoveredOperation[],
  operations: RecoveredOperation[],
  head: number,
): Map<number, string> {
  const { documentType } = document.header;
  const { reducers, upgradeManifest } = MODELS[documentType];
  const live = garbageCollect(sortOperations(operations));
  const states = new Map<number, string>();
  const positions = new Map(live.map((row, i) => [row.action.id, i]));
  let noted = 0;
  /** What an operation finds is what the ones before it left. */
  const note = (state: unknown, position: number) => {
    let json: string | undefined;
    for (; noted < position; noted += 1)
      if (live[noted].index > head)
        states.set(live[noted].index, (json ??= JSON.stringify(state)));
  };
  const noting = (reducer: Reducer, version: string): Reducer => {
    const apply = requireStateReducer(reducer, documentType, Number(version));
    return createReducer((state, action, dispatch) => {
      const position = positions.get(action.id);
      if (position !== undefined)
        note((state as { global?: unknown }).global, position);
      return apply(state, action, dispatch);
    });
  };
  const replayed = replayDocumentVersioned(
    document.state as never,
    { document: structuredClone(spine), global: live },
    {
      upgradeManifest,
      reducers: Object.fromEntries(
        Object.entries(reducers).map(([version, reducer]) => [
          version,
          noting(reducer, version),
        ]),
      ),
    },
    structuredClone(document.header) as never,
    undefined,
    { checkHashes: false, skipIndexValidation: true },
  );
  note((replayed.state as { global?: unknown }).global, live.length);
  return states;
}

/** The read client calls the index needs; `get` fails for a document that is gone. */
export type HistorySource = DocumentSource & {
  get(documentId: string): Promise<unknown>;
};

/** What the documents hold beyond the index's rows. One for all instances. */
export class History {
  private readonly db: IndexDb;
  private readonly source: HistorySource;
  /** The documents whose deliveries follow on their rows since this start. */
  private readonly followed = new Set<string>();

  constructor(db: IndexDb, source: HistorySource) {
    this.db = db;
    this.source = source;
  }

  /** The rows are gone: every document has to be looked at again. */
  restart(): void {
    this.followed.clear();
  }

  /** Its last delivery failed: the next one has to look at its row again. */
  retry(documentId: string): void {
    this.followed.delete(documentId);
  }

  /** The operations between a document's row and `entry`, for its first delivery. */
  async before(entry: OperationWithContext): Promise<OperationWithContext[]> {
    const { documentId, documentType, scope } = entry.context;
    if (scope !== "global" || this.followed.has(documentId)) return [];
    const head = await this.head(documentId, documentType);
    if (entry.operation.index <= head) return [];
    this.followed.add(documentId);
    if (entry.operation.index === head + 1) return [];
    return this.after(head, documentId, documentType, entry.operation.index);
  }

  /** Every operation a document's row doesn't show. */
  async missing(
    documentId: string,
    documentType: string,
  ): Promise<OperationWithContext[]> {
    const head = await this.head(documentId, documentType);
    const missed = await this.after(head, documentId, documentType);
    this.followed.add(documentId);
    return missed;
  }

  private async head(documentId: string, documentType: string) {
    const table = ROWS.find(([type]) => type === documentType)?.[1];
    if (!table) return Infinity;
    const row = await this.db
      .selectFrom(table)
      .select("head_operation_index")
      .whereRef("filled_head", "=", "head_operation_index")
      .where("id", "=", documentId)
      .executeTakeFirst();
    return row?.head_operation_index ?? -1;
  }

  private async after(
    head: number,
    documentId: string,
    documentType: string,
    end = Infinity,
  ): Promise<OperationWithContext[]> {
    const document = (await this.source.get(documentId)) as StoredDocument;
    // Up to the document as it was read: one may have come since.
    const next = document.header.revision?.global ?? Infinity;
    const operations = (await globalOperations(this.source, documentId)).filter(
      (operation) => operation.index < next,
    );
    const missed = operations.filter(
      (operation) => operation.index > head && operation.index < end,
    );
    if (missed.length === 0) return [];
    const { global: present, ...others } = document.state;
    const rest = Object.entries(others)
      .map(
        ([scope, state]) =>
          `${JSON.stringify(scope)}:${JSON.stringify(state)},`,
      )
      .join("");
    const delivery = (
      operation: RecoveredOperation,
      global: string,
    ): OperationWithContext => ({
      operation,
      context: {
        documentId,
        documentType,
        scope: "global",
        branch: "main",
        ordinal: 0,
        // The rest of the state, such as the policy, is the present one.
        resultingState: `{${rest}"global":${global}}`,
      },
    });
    const spine = await operationsOf(this.source, documentId, "document");
    let states: Map<number, string>;
    try {
      states = statesOf(document, spine, operations, head);
    } catch {
      // The states can't be told, as after a later model version, and no
      // retry would change that. The present state still makes the row right;
      // only its history has a gap.
      return end === Infinity
        ? [delivery(missed.at(-1)!, JSON.stringify(present))]
        : [];
    }
    // An operation a later one skipped left no state.
    return missed
      .filter((operation) => states.has(operation.index))
      .map((operation) => delivery(operation, states.get(operation.index)!));
  }
}

export type CatchUpTarget = {
  bringUpToDate(documentId: string, documentType: string): Promise<number>;
  forget(documentId: string, documentType: string): Promise<void>;
};

/** Compares every document with its row once; reads operations only where they differ. */
export async function catchUp(
  db: IndexDb,
  source: DocumentSource,
  read: DocumentReader,
  index: CatchUpTarget,
): Promise<void> {
  const pass = new RecoveryPass();
  for (const [type, table] of ROWS)
    await pass.attempt(type, async () => {
      // The rows first: a document made meanwhile then has no row yet, and none
      // looks deleted.
      const rows = await db
        .selectFrom(table)
        .select(["id", "head_operation_index", "filled_head"])
        .execute();
      const heads = new Map(
        rows.map((row) => [
          row.id,
          row.filled_head === row.head_operation_index
            ? row.head_operation_index
            : -1,
        ]),
      );
      await pass.documents(source, type, async ({ header }) => {
        const head = heads.get(header.id) ?? -1;
        heads.delete(header.id);
        if (head + 1 < (header.revision?.global ?? Infinity))
          await index.bringUpToDate(header.id, type);
      });
      for (const id of heads.keys())
        await pass.attempt(id, async () => {
          if ((await read(id)) === undefined) await index.forget(id, type);
        });
    });
  pass.check();
}
