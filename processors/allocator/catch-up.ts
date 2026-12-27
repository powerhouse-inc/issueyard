/**
 * 02 "Recovery" for the allocator while its tables are there: what the
 * documents show and the tables don't. The host starts each new version of
 * the package at the present, so an operation that no delivery brought is
 * looked for here. A document that differs gets its triggers again, with its
 * present state, as a replay would bring them; the claims keep each one from
 * being answered twice.
 */
import type { Kysely } from "kysely";
import {
  DOCUMENT_TYPES,
  eachDocument,
  globalOperations,
  type DocumentReader,
  type DocumentSource,
  type RecoveredDocument,
} from "../shared/index.js";
import type { AllocatorDB } from "./schema.js";
import type { AllocatorService } from "./service.js";
import { observeFloor } from "./store.js";

type IssueState = {
  projectId?: string;
  number?: number | null;
  plans?: { planId: string; deletedAt?: string | null }[];
};

export async function catchUp(
  db: Kysely<AllocatorDB>,
  source: DocumentSource,
  read: DocumentReader,
  service: AllocatorService,
): Promise<void> {
  const startedAt = Date.now();
  // The rows first: an issue made meanwhile has none yet, and doesn't look deleted.
  const numbers = new Map<
    string,
    { project_id: string; number: number; state: string; stored: boolean }[]
  >();
  for (const { issue_id, dispatched_at, ...row } of await db
    .selectFrom("issue_numbers")
    .select(["issue_id", "project_id", "number", "state", "dispatched_at"])
    .execute()) {
    const rows = numbers.get(issue_id) ?? [];
    rows.push({ ...row, stored: dispatched_at !== null });
    numbers.set(issue_id, rows);
  }
  const plans = new Map(
    (
      await db
        .selectFrom("plan_numbers")
        .select(["plan_id", "dispatched_at"])
        .execute()
    ).map((row) => [row.plan_id, row.dispatched_at !== null]),
  );
  const floors = new Map(
    (
      await db
        .selectFrom("project_counters")
        .select(["project_id", "shown_floor"])
        .execute()
    ).map((row) => [row.project_id, row.shown_floor]),
  );

  const redeliver = async (document: RecoveredDocument) => {
    const { id: documentId, documentType } = document.header;
    const operations = await globalOperations(source, documentId);
    await service.onOperations(
      operations.map((operation) => ({
        operation,
        context: {
          documentId,
          documentType,
          scope: "global",
          branch: "main",
          ordinal: 0,
          resultingState: JSON.stringify(document.state),
        },
      })),
    );
  };

  for await (const { header, state } of eachDocument(
    source,
    DOCUMENT_TYPES.project,
  )) {
    const { numberFloor } = state.global as { numberFloor?: number };
    if (
      typeof numberFloor === "number" &&
      numberFloor > (floors.get(header.id) ?? -1)
    )
      await observeFloor(db, header.id, numberFloor);
  }

  const registered: { planId: string; projectId: string }[] = [];
  for await (const document of eachDocument(source, DOCUMENT_TYPES.issue)) {
    const { id } = document.header;
    const state = document.state.global as IssueState;
    const active = (numbers.get(id) ?? []).filter(
      (row) => row.state === "ACTIVE",
    );
    numbers.delete(id);
    if (!state.projectId) continue;
    const live = (state.plans ?? []).filter((plan) => !plan.deletedAt);
    for (const { planId } of live)
      registered.push({ planId, projectId: state.projectId });
    const settled =
      active.length === 1 &&
      active[0].stored &&
      active[0].project_id === state.projectId &&
      active[0].number === state.number &&
      live.every(({ planId }) => plans.get(planId));
    if (!settled) await redeliver(document);
  }

  const planIds = new Set<string>();
  for await (const document of eachDocument(source, DOCUMENT_TYPES.plan)) {
    planIds.add(document.header.id);
    if (!plans.get(document.header.id)) await redeliver(document);
  }

  // A row the issue never confirmed may be one the import reserved for an
  // issue it is about to make.
  for (const [issueId, rows] of numbers)
    if (
      rows.some((row) => row.state !== "DELETED" && row.stored) &&
      (await read(issueId)) === undefined
    )
      await service.issueDeleted(issueId, `gone:${issueId}`);
  for (const { planId, projectId } of registered)
    if (
      !planIds.has(planId) &&
      (await read(planId)) === undefined &&
      (await service.owns(projectId))
    )
      await service.planDeleted(planId);

  // What was taken before this start and never reached its document.
  await service.sweep({ graceMs: Math.max(0, Date.now() - startedAt) });
}
