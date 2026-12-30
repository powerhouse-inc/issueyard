// A Switchboard for the client in the browser (`ui/lib/server-client.ts`): it
// answers the reactor's GraphQL from memory, runs our reducers on what is
// written, and keeps every request, so that a test can count them.
import type { Action, PHDocument } from "document-model";
import { driveDocumentModelModule } from "@powerhousedao/shared/document-drive";
import { documentModels } from "../../../document-models/document-models.js";

export const SERVER = "https://switchboard.example";

type Stored = {
  document: PHDocument;
  operations: { index: number; action: Action; error?: string }[];
};
type Request = { name: string; variables: Record<string, unknown> };
type Refusal = { message: string };

const model = (type: string, version = 1) =>
  [...documentModels, driveDocumentModelModule].find(
    (one) =>
      one.documentModel.global.id === type &&
      ((one as { version?: number }).version ?? 1) === version,
  )!;

const versionOf = (document: PHDocument) =>
  (document.state as { document?: { version?: number } }).document?.version;

export class FakeSwitchboard {
  requests: Request[] = [];
  readonly stored = new Map<string, Stored>();
  /** The documents of a drive, by its id. */
  readonly children = new Map<string, string[]>();
  /** Documents the person who asks may not read. */
  readonly withheld = new Set<string>();
  /** Throws while there is no connection. */
  offline = false;
  /** Called before a request is answered: it may wait, or throw. */
  before: (request: Request) => Promise<void> | void = () => undefined;
  readonly #jobs = new Map<string, object>();

  /** Stores a document, in the drive `driveId` if one is given. */
  put(document: PHDocument, driveId?: string, id = document.header.id) {
    this.stored.set(id, {
      document: {
        ...document,
        header: {
          ...document.header,
          id,
          revision: { document: 2, global: 1 },
        },
        state: { ...document.state, document: { version: 1 } } as never,
        operations: {},
      },
      operations: [],
    });
    if (driveId) this.link(driveId, id);
  }

  link(driveId: string, id: string) {
    this.children.set(driveId, [...(this.children.get(driveId) ?? []), id]);
  }

  /** Runs actions, as somebody else's write or as this client's. */
  apply(id: string, actions: Action[]) {
    const stored = this.stored.get(id)!;
    const { documentType } = stored.document.header;
    const results = actions.map((action) => {
      const index = stored.document.header.revision[action.scope] ?? 0;
      const { reducer } = model(documentType, versionOf(stored.document));
      const next = reducer(
        { ...stored.document, operations: {} } as never,
        action as never,
      ) as PHDocument;
      const error = next.operations[action.scope]?.at(-1)?.error;
      stored.document = {
        ...(error ? stored.document : next),
        operations: {},
        header: {
          ...stored.document.header,
          revision: {
            ...stored.document.header.revision,
            [action.scope]: index + 1,
          },
        },
      };
      stored.operations.push({ index, action, error });
      const result = { actionId: action.id, scope: action.scope, index };
      return error
        ? { ...result, kind: "reducer-error", message: error, error }
        : { ...result, kind: "applied" };
    });
    return {
      allApplied: results.every((one) => one.kind === "applied"),
      actions: results,
    };
  }

  state<T>(id: string): T {
    return (this.stored.get(id)!.document.state as unknown as { global: T })
      .global;
  }

  /** How often each operation was asked for. */
  asked(): Record<string, number> {
    const count: Record<string, number> = {};
    for (const { name } of this.requests) count[name] = (count[name] ?? 0) + 1;
    return count;
  }

  /** What the client calls in place of `fetch`. */
  readonly fetch = async (
    _url: unknown,
    init?: { body?: unknown; signal?: AbortSignal | null },
  ): Promise<Response> => {
    const { query, variables = {} } = JSON.parse(init?.body as string) as {
      query: string;
      variables?: Record<string, unknown>;
    };
    const name = /(?:query|mutation)\s+(\w+)/.exec(query)?.[1] ?? "";
    const request = { name, variables };
    this.requests.push(request);
    const lost = () => {
      if (this.offline) throw new TypeError("Failed to fetch");
    };
    lost();
    await this.before(request);
    lost();
    const errors: Refusal[] = [];
    const data = this.#answer(request, query, errors);
    return Response.json({ data, ...(errors.length > 0 && { errors }) });
  };

  #answer({ name, variables }: Request, query: string, errors: Refusal[]) {
    const read = (id: unknown) => {
      const stored = this.stored.get(id as string);
      if (stored && !this.withheld.has(id as string))
        return { document: wire(stored.document), childIds: [] };
      errors.push({ message: "Forbidden to read this document" });
      return null;
    };
    switch (name) {
      case "GetDocument":
      case "GetDocumentAtConsistency":
        return { document: read(variables.idOrSlug) };
      case "GetDocuments":
        return Object.fromEntries(
          Object.entries(variables)
            .filter(([key]) => /^id\d+$/.test(key))
            .map(([key, id]) => [`d${key.slice(2)}`, read(id)]),
        );
      case "WhatIsNewer":
        return Object.fromEntries(
          Object.entries(variables).map(([key, id]) => [
            `d${key.slice(1)}`,
            read(id),
          ]),
        );
      case "GetDocumentOutgoingRelationshipEdges": {
        const driveId = variables.sourceIdOrSlug as string;
        if (!read(driveId)) return null;
        const { limit, cursor } = variables.paging as {
          limit: number;
          cursor: string;
        };
        const all = this.children.get(driveId) ?? [];
        const from = Number(cursor || 0);
        const more = all.length > from + limit;
        return {
          documentOutgoingRelationshipEdges: {
            items: all.slice(from, from + limit).map((targetId) => ({
              sourceId: driveId,
              targetId,
              relationshipType: "child",
              metadata: null,
              createdAt: NOW,
              updatedAt: NOW,
            })),
            hasNextPage: more,
            hasPreviousPage: from > 0,
            cursor: more ? String(from + limit) : null,
          },
        };
      }
      case "FindDocuments": {
        const { type } = variables.search as { type?: string };
        return {
          findDocuments: {
            items: [...this.stored.values()]
              .map(({ document }) => document)
              .filter(({ header }) => header.documentType === type)
              .map(wire),
            hasNextPage: false,
            hasPreviousPage: false,
            cursor: null,
          },
        };
      }
      case "GetDocumentOperations": {
        const { documentIdOrSlug, sinceRevision = 0 } = variables.filter as {
          documentIdOrSlug: string;
          sinceRevision?: number;
        };
        return {
          documentOperations: {
            items: this.stored
              .get(documentIdOrSlug)!
              .operations.filter((one) => one.index >= (sinceRevision ?? 0))
              .map((one) => ({
                id: `op-${one.action.id}`,
                index: one.index,
                skip: 0,
                hash: "",
                error: one.error ?? null,
                deniedReason: null,
                timestampUtcMs: one.action.timestampUtcMs,
                action: one.action,
              })),
            hasNextPage: false,
            cursor: null,
          },
        };
      }
      case "GetCreateDefaults":
      case "GetCreateProtocolVersions":
        return {
          createDefaults: { signaturePolicy: "legacy", protocolVersions: {} },
        };
      case "MutateDocumentAsync": {
        const id = variables.documentIdOrSlug as string;
        if (!read(id)) return null;
        const result = this.apply(id, variables.actions as Action[]);
        return { mutateDocumentAsync: this.#job(id, result) };
      }
      case "GetJobStatus":
        return { jobStatus: this.#jobs.get(variables.jobId as string) ?? null };
      case "ExecuteBatch": {
        const jobs = variables.jobs as {
          key: string;
          documentIdOrSlug: string;
          actions: Action[];
        }[];
        const makes = jobs.some(({ actions }) =>
          actions.some(({ type }) => type === "CREATE_DOCUMENT"),
        );
        if (makes && jobs.length > 1) {
          const message =
            "A job that creates a document must be the only job in its batch";
          errors.push({ message });
          return null;
        }
        return {
          executeBatch: {
            jobs: jobs.map(({ key, documentIdOrSlug, actions }) => ({
              key,
              job: this.#job(
                documentIdOrSlug,
                this.#run(documentIdOrSlug, actions),
              ),
            })),
          },
        };
      }
      default:
        throw new Error(`The fake Switchboard has no ${name}: ${query}`);
    }
  }

  /** One job: a new document, a document's place in a drive, or changes. */
  #run(id: string, actions: Action[]) {
    const [{ type, input }] = actions;
    if (type === "CREATE_DOCUMENT") return this.#create(id, actions);
    if (type !== "ADD_RELATIONSHIP") return this.apply(id, actions);
    this.link(id, (input as { targetId: string }).targetId);
    return { allApplied: true, actions: [] };
  }

  /** The state a new document brings along, and the drive it is put into. */
  #create(id: string, actions: Action[]) {
    const [create, upgrade, link] = actions as {
      input: { model: string; initialState: object; sourceId: string };
    }[];
    const { global } = upgrade.input.initialState as { global: object };
    const made = model(create.input.model).utils.createDocument();
    const header = { ...made.header, id, documentType: create.input.model };
    const state = { ...made.state, global } as never;
    this.put({ ...made, header, state }, link?.input.sourceId);
    this.stored.get(id)!.operations = actions.map((action, index) => ({
      index,
      action,
    }));
    return { allApplied: true, actions: [] };
  }

  #job(documentId: string, result: object) {
    const id = `job-${this.#jobs.size}`;
    const job = {
      id,
      documentId,
      status: "READ_READY",
      result,
      error: null,
      errorName: null,
      createdAt: NOW,
      completedAt: NOW,
      consistencyToken: {
        version: 1,
        createdAtUtcIso: NOW,
        coordinates: [
          { documentId, scope: "global", branch: "main", operationIndex: 1 },
        ],
      },
      meta: { batchId: id, batchJobIds: [id] },
    };
    this.#jobs.set(id, job);
    return job;
  }
}

const NOW = "2026-12-30T10:00:00.000Z";

const wire = ({ header, state }: PHDocument) => ({
  id: header.id,
  slug: header.slug,
  name: header.name,
  documentType: header.documentType,
  meta: null,
  protocolVersions: header.protocolVersions ?? null,
  state,
  revisionsList: Object.entries(header.revision).map(([scope, revision]) => ({
    scope,
    revision,
  })),
  createdAtUtcIso: NOW,
  lastModifiedAtUtcIso: NOW,
});
