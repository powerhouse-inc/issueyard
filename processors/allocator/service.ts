/**
 * The allocator job of 02 "Allocator protocol": triggers, dispatches and the
 * sweep. It runs only for workspaces whose bot key is this Switchboard's key,
 * and never throws out of `onOperations`: every failure goes to
 * `allocator_errors`.
 */
import { deletedDocumentId } from "@powerhousedao/shared/processors";
import type { Action, OperationWithContext } from "document-model";
import { Plan } from "../../document-models/plan/index.js";
import { Project } from "../../document-models/project/index.js";
import { Issue } from "../../document-models/issue/index.js";
import {
  DOCUMENT_TYPES,
  RecoveryPass,
  type RecoveredDocument,
  actionType,
  applied,
  globalStateOf,
  inputOf,
  messageOf,
  operationTime,
  signedByBot,
  signerOf,
  type BotKeys,
} from "../shared/index.js";
import {
  markDeleted,
  markMovedOut,
  markSuperseded,
  observeFloor,
  pendingFloors,
  pendingNumbers,
  pendingPlanNumbers,
  planNumberOf,
  raiseFloorFor,
  recordError,
  recordPlanNumber,
  recordStoredNumber,
  takeNumber,
  takePlanNumber,
  type AllocatorDb,
  type FloorDispatch,
  type NumberDispatch,
  type PlanTaken,
} from "./store.js";
import type { DocumentReader } from "../shared/index.js";

/** The sweep repeats a dispatch whose row is this old and still not stored. */
export const REDISPATCH_AFTER_MS = 60_000;

export type Dispatcher = {
  execute(
    documentId: string,
    branch: string,
    actions: Action[],
  ): Promise<unknown>;
};

/** Who owns a project's workspace, read from documents by the factory. */
export type Ownership = {
  /** This Switchboard's own app key (`module.host.key`). */
  hostKey: string | undefined;
  /** The bot keys of the project's workspace; undefined while it can't be read. */
  botKeysOfProject(projectId: string): Promise<BotKeys | undefined>;
  /** True while the project's workspace is frozen for a move (`workspaceMoving`). */
  moving?(projectId: string): Promise<boolean>;
  /** The document, for plan numbering. Absent in tests that never create a plan. */
  read?: DocumentReader;
};

type IssueState = {
  projectId: string;
  number: number | null;
  formerNumbers?: { projectId: string; number: number; reason: string }[];
};
type NumberInput = { number: number; projectId: string; replaces?: number };

export class AllocatorService {
  private readonly db: AllocatorDb;
  private readonly dispatcher: Dispatcher;
  private readonly ownership: Ownership;
  private readonly clock: () => Date;

  constructor(
    db: AllocatorDb,
    dispatcher: Dispatcher,
    ownership: Ownership,
    clock: () => Date = () => new Date(),
  ) {
    this.db = db;
    this.dispatcher = dispatcher;
    this.ownership = ownership;
    this.clock = clock;
  }

  async owns(projectId: string): Promise<boolean> {
    if (await this.ownership.moving?.(projectId)) return false;
    const keys = await this.ownership.botKeysOfProject(projectId);
    return (
      keys !== undefined &&
      this.ownership.hostKey !== undefined &&
      keys.current === this.ownership.hostKey
    );
  }

  /** False when an operation failed, and a pass over the documents has to make up for it. */
  async onOperations(
    entries: readonly OperationWithContext[],
  ): Promise<OperationWithContext[]> {
    const failed: OperationWithContext[] = [];
    for (const entry of entries) {
      try {
        await this.handle(entry);
      } catch (error) {
        failed.push(entry);
        await this.fail(entry.context.documentId, error);
      }
    }
    return failed;
  }

  /**
   * What the operations of a document and its present state still ask for.
   * They record the numbers it got. Whether it needs one is told by the state
   * alone: a claim of its creation or a move may have been made for a project
   * the issue has left since.
   */
  async recover(
    document: RecoveredDocument,
    entries: OperationWithContext[],
  ): Promise<void> {
    for (const entry of entries) {
      if (
        actionType(entry) !== "INIT_ISSUE" &&
        actionType(entry) !== "MOVE_TO_PROJECT"
      )
        await this.handle(entry);
    }
    if (document.header.documentType === DOCUMENT_TYPES.issue)
      await this.numberIssue(
        document.header.id,
        document.state.global as IssueState,
      );
  }

  private async fail(documentId: string, error: unknown): Promise<void> {
    try {
      await recordError(this.db, documentId, messageOf(error), this.clock());
    } catch {
      // The error table itself is unreachable; nothing else to record it in.
    }
  }

  private async handle(entry: OperationWithContext): Promise<void> {
    const { documentType, documentId } = entry.context;
    if (documentType === DOCUMENT_TYPES.project) {
      const state = globalStateOf<{ numberFloor?: number }>(entry);
      if (typeof state?.numberFloor === "number")
        await observeFloor(this.db, documentId, state.numberFloor);
      return;
    }
    if (documentType === DOCUMENT_TYPES.plan) return this.onPlan(entry);
    if (documentType !== DOCUMENT_TYPES.issue) return;

    const deleted = deletedDocumentId(entry);
    if (deleted !== undefined)
      return this.issueDeleted(deleted, entry.operation.id);
    if (entry.context.scope !== "global") return;

    switch (actionType(entry)) {
      case "INIT_ISSUE":
      case "MOVE_TO_PROJECT":
        return this.onCreateOrMove(entry);
      case "ASSIGN_NUMBER":
      case "RENUMBER":
        return this.onNumber(entry);
      case "REGISTER_PLAN":
        return this.onPlanRegistered(entry);
    }
  }

  /** A deleted issue keeps its numbers out of use; `claimId` makes it once. */
  async issueDeleted(issueId: string, claimId: string): Promise<void> {
    const floors = await markDeleted(this.db, issueId, claimId, this.clock());
    for (const floor of floors) await this.dispatchFloorIfOwned(floor);
  }

  private async onCreateOrMove(entry: OperationWithContext): Promise<void> {
    if (!applied(entry)) return;
    const state = globalStateOf<IssueState>(entry);
    if (state) await this.numberIssue(entry.context.documentId, state, entry);
  }

  private async numberIssue(
    issueId: string,
    state: IssueState,
    trigger?: OperationWithContext,
  ): Promise<void> {
    if (!state.projectId) return;
    const projectId = state.projectId;
    if (!(await this.owns(projectId))) return;
    // Marking the old rows MOVED_OUT is idempotent, so it needs no claim.
    if (!trigger || actionType(trigger) === "MOVE_TO_PROJECT")
      await markMovedOut(this.db, issueId, projectId, state.formerNumbers);
    // A replay with the latest state of a numbered issue: its ASSIGN_NUMBER
    // replays too and records the number, so nothing is taken here.
    if (state.number !== null) return;
    const taken = await takeNumber(
      this.db,
      issueId,
      projectId,
      this.clock(),
      trigger?.operation.id,
    );
    if (!taken?.fresh) return;
    await this.dispatchNumber(taken);
    if (taken.firstFloor) await this.dispatchFloor(taken.firstFloor);
  }

  private async onNumber(entry: OperationWithContext): Promise<void> {
    const input = inputOf<NumberInput>(entry);
    const keys = await this.ownership.botKeysOfProject(input.projectId);
    // A bot-only operation from any other signer is forged and triggers
    // nothing (02 "Side effects").
    if (!keys || !signedByBot(signerOf(entry), keys, operationTime(entry)))
      return;
    const issueId = entry.context.documentId;
    const now = this.clock();
    if (applied(entry)) {
      const repair = await recordStoredNumber(
        this.db,
        {
          issueId,
          projectId: input.projectId,
          number: input.number,
          at: operationTime(entry),
        },
        now,
      );
      if (repair && (await this.owns(repair.projectId)))
        await this.dispatchNumber(repair);
      return;
    }
    // A refused dispatch: the state says whether the number arrived anyway
    // (NumberAlreadyAssigned for the same number), a move superseded it
    // (ProjectMismatch), or another allocator got there first.
    const state = globalStateOf<IssueState>(entry);
    if (!state) return;
    if (state.projectId === input.projectId && state.number === input.number) {
      await recordStoredNumber(
        this.db,
        {
          issueId,
          projectId: input.projectId,
          number: input.number,
          at: operationTime(entry),
        },
        now,
      );
      return;
    }
    await markSuperseded(this.db, input.projectId, input.number, now);
    if (state.projectId !== input.projectId) {
      const floor = await raiseFloorFor(this.db, input.projectId, input.number);
      if (floor) await this.dispatchFloorIfOwned(floor);
    }
  }

  private async dispatchFloorIfOwned(floor: FloorDispatch): Promise<void> {
    if (await this.owns(floor.projectId)) await this.dispatchFloor(floor);
  }

  private async dispatchNumber(dispatch: NumberDispatch): Promise<void> {
    const at = this.clock().toISOString();
    const action =
      dispatch.replaces === null
        ? Issue.actions.assignNumber({
            number: dispatch.number,
            projectId: dispatch.projectId,
            at,
          })
        : Issue.actions.renumber({
            number: dispatch.number,
            projectId: dispatch.projectId,
            replaces: dispatch.replaces,
            at,
          });
    try {
      await this.dispatcher.execute(dispatch.issueId, "main", [action]);
    } catch (error) {
      await this.fail(dispatch.issueId, error);
    }
  }

  private async dispatchFloor(floor: FloorDispatch): Promise<void> {
    try {
      await this.dispatcher.execute(floor.projectId, "main", [
        Project.actions.raiseNumberFloor({
          number: floor.floor,
          at: this.clock().toISOString(),
        }),
      ]);
    } catch (error) {
      await this.fail(floor.projectId, error);
    }
  }

  /**
   * `INIT_PLAN` takes the issue's next plan number and dispatches it to the
   * plan and the issue (07 "Numbering"). A deleted plan unregisters and
   * keeps the number.
   */
  private async onPlan(entry: OperationWithContext): Promise<void> {
    const planId = entry.context.documentId;
    const deleted = deletedDocumentId(entry);
    if (deleted !== undefined) return this.planDeleted(deleted);
    if (entry.context.scope !== "global") return;
    const type = actionType(entry);
    if (type === "ASSIGN_PLAN_NUMBER") return this.onPlanNumber(entry);
    if (type !== "INIT_PLAN" || !applied(entry)) return;
    const state = globalStateOf<{ issueId?: string; number?: number | null }>(
      entry,
    );
    if (!state?.issueId || state.number != null) return;
    const projectId = await this.projectOfIssue(state.issueId);
    if (!projectId || !(await this.owns(projectId))) return;
    const taken = await takePlanNumber(
      this.db,
      planId,
      state.issueId,
      this.clock(),
      entry.operation.id,
    );
    if (!taken?.fresh) return;
    await this.dispatchPlan(taken, { register: true, unregister: false });
  }

  /** The issue lets go of a deleted plan. */
  async planDeleted(planId: string): Promise<void> {
    const row = await planNumberOf(this.db, planId);
    if (row)
      await this.dispatchPlan(row, { register: false, unregister: true });
  }

  private async onPlanNumber(entry: OperationWithContext): Promise<void> {
    const input = inputOf<{ number: number }>(entry);
    const state = globalStateOf<{ issueId?: string; number?: number | null }>(
      entry,
    );
    if (!state?.issueId) return;
    const projectId = await this.projectOfIssue(state.issueId);
    const keys = projectId
      ? await this.ownership.botKeysOfProject(projectId)
      : undefined;
    if (!keys || !signedByBot(signerOf(entry), keys, operationTime(entry)))
      return;
    const planId = entry.context.documentId;
    const stored =
      applied(entry) || (state.number === input.number && input.number != null);
    if (!stored) return;
    await recordPlanNumber(
      this.db,
      { planId, issueId: state.issueId, number: input.number, fresh: false },
      this.clock(),
    );
  }

  private async onPlanRegistered(entry: OperationWithContext): Promise<void> {
    if (!applied(entry)) return;
    const input = inputOf<{ planId: string; number: number }>(entry);
    const keys = await this.botKeysOfIssue(entry.context.documentId);
    if (!keys || !signedByBot(signerOf(entry), keys, operationTime(entry)))
      return;
    await recordPlanNumber(
      this.db,
      {
        planId: input.planId,
        issueId: entry.context.documentId,
        number: input.number,
        fresh: false,
      },
      this.clock(),
    );
  }

  private async projectOfIssue(issueId: string): Promise<string | undefined> {
    const document = await this.ownership.read?.(issueId);
    const projectId = (
      document?.state.global as { projectId?: string } | undefined
    )?.projectId;
    return projectId || undefined;
  }

  private async botKeysOfIssue(issueId: string): Promise<BotKeys | undefined> {
    const projectId = await this.projectOfIssue(issueId);
    return projectId ? this.ownership.botKeysOfProject(projectId) : undefined;
  }

  private async dispatchPlan(
    taken: PlanTaken,
    which: { register: boolean; unregister: boolean },
  ): Promise<void> {
    const at = this.clock().toISOString();
    const run = async (documentId: string, actions: Action[]) => {
      try {
        await this.dispatcher.execute(documentId, "main", actions);
      } catch (error) {
        await this.fail(documentId, error);
      }
    };
    if (!which.unregister)
      await run(taken.planId, [
        Plan.actions.assignPlanNumber({ number: taken.number, at }),
      ]);
    await run(taken.issueId, [
      which.unregister
        ? Issue.actions.unregisterPlan({
            planId: taken.planId,
            number: taken.number,
            at,
          })
        : Issue.actions.registerPlan({
            planId: taken.planId,
            number: taken.number,
            at,
          }),
    ]);
  }

  /**
   * 02 "Re-dispatch": repeats every dispatch the documents don't show yet.
   * The timer passes no project and keeps the 60-second grace; **Retry** on a
   * project's banner passes the project and `graceMs: 0`.
   */
  async sweep(
    options: { projectId?: string; graceMs?: number } = {},
  ): Promise<{ numbers: number; floors: number }> {
    const now = this.clock();
    const before = new Date(
      now.getTime() - (options.graceMs ?? REDISPATCH_AFTER_MS),
    );
    let numbers = 0;
    let floors = 0;
    const pass = new RecoveryPass();
    await pass.attempt("numbers", async () => {
      for (const pending of await pendingNumbers(
        this.db,
        before,
        options.projectId,
      ))
        await pass.attempt(pending.issueId, async () => {
          if (!(await this.owns(pending.projectId))) return;
          await this.dispatchNumber(pending);
          numbers += 1;
        });
    });
    await pass.attempt("floors", async () => {
      for (const floor of await pendingFloors(this.db, options.projectId))
        await pass.attempt(floor.projectId, async () => {
          if (!(await this.owns(floor.projectId))) return;
          await this.dispatchFloor(floor);
          floors += 1;
        });
    });
    if (!options.projectId)
      await pass.attempt("plans", async () => {
        for (const pending of await pendingPlanNumbers(this.db))
          await pass.attempt(pending.planId, async () => {
            const projectId = await this.projectOfIssue(pending.issueId);
            if (!projectId || !(await this.owns(projectId))) return;
            await this.dispatchPlan(pending, {
              register: true,
              unregister: false,
            });
            numbers += 1;
          });
      });
    try {
      pass.check();
    } catch (error) {
      await this.fail(options.projectId ?? "sweep", error);
    }
    return { numbers, floors };
  }

  /**
   * Gives the issues that waited through a move their numbers: nothing took
   * one while the previous owner was frozen (02 "Moving a workspace to a
   * cloud home", step 7).
   */
  async numberWaiting(
    issues: readonly { id: string; projectId: string }[],
  ): Promise<void> {
    for (const issue of issues) {
      if (!(await this.owns(issue.projectId))) continue;
      const taken = await takeNumber(
        this.db,
        issue.id,
        issue.projectId,
        this.clock(),
      );
      if (!taken?.fresh) continue;
      await this.dispatchNumber(taken);
      if (taken.firstFloor) await this.dispatchFloor(taken.firstFloor);
    }
  }

  /** Dispatches the `RENUMBER`s a rebuild found. */
  async dispatchRepairs(repairs: readonly NumberDispatch[]): Promise<void> {
    for (const repair of repairs)
      if (await this.owns(repair.projectId)) await this.dispatchNumber(repair);
  }
}
