/**
 * Roles through the Switchboard's document permissions, for a Switchboard
 * whose reactor doesn't enforce the documents' own policies (04 "Trusted-team
 * mode"). People still edit offline: the Switchboard checks each operation
 * when it arrives by sync.
 *
 * A member writes to every document through the drive. A guest only reads the
 * drive, and is named on each issue and plan for the operations a guest may
 * run. What takes an admin or an owner is limited to them on each document.
 * The operation classes are the ones the policies are built from.
 */
import type { DocumentPermissionService } from "@powerhousedao/reactor-api";
import { dashboardOperations } from "../../document-models/dashboard/policy.js";
import { initiativeOperations } from "../../document-models/initiative/policy.js";
import { issueOperations } from "../../document-models/issue/policy.js";
import { planOperations } from "../../document-models/plan/policy.js";
import { projectOperations } from "../../document-models/project/policy.js";
import type { OperationClasses } from "../../document-models/shared/policy.js";
import { viewOperations } from "../../document-models/view/policy.js";
import { workspaceOperations } from "../../document-models/workspace/policy.js";

/** The addresses of each role, lowercase. */
export type People = {
  owners: ReadonlySet<string>;
  admins: ReadonlySet<string>;
  members: ReadonlySet<string>;
  guests: ReadonlySet<string>;
};

export type DocumentTables = Pick<
  DocumentPermissionService,
  | "getOperationUserPermissions"
  | "grantOperationPermission"
  | "revokeOperationPermission"
  | "getDocumentOwner"
  | "setDocumentOwner"
  | "getUserPermission"
  | "revokePermission"
>;

export type DriveDocument = { id: string; type: string };

const CLASSES: Record<string, OperationClasses> = {
  "issueyard/issue": issueOperations,
  "issueyard/plan": planOperations,
  "issueyard/project": projectOperations,
  "issueyard/workspace": workspaceOperations,
  "issueyard/view": viewOperations,
  "issueyard/initiative": initiativeOperations,
  "issueyard/dashboard": dashboardOperations,
};

/** Documents there are few of, where the bot's operations are closed to people too. */
const FEW = new Set(["issueyard/project", "issueyard/workspace"]);

/**
 * Who may run each limited operation of a document type. An operation that
 * isn't here follows write access to the drive. One with nobody named would
 * count as unlimited, so `host` stands in: the Switchboard's own writes pass
 * without the tables.
 */
export function limitedOperations(
  type: string,
  people: People,
  host: string,
): Map<string, Set<string>> {
  const wanted = new Map<string, Set<string>>();
  const classes = CLASSES[type];
  if (!classes) return wanted;
  const admins = new Set([...people.owners, ...people.admins]);
  const limit = (operations: readonly string[], who: ReadonlySet<string>) => {
    for (const operation of operations)
      wanted.set(operation, new Set(who.size > 0 ? who : [host]));
  };
  // Without guests everyone who may comment writes to the drive anyway.
  if (people.guests.size > 0)
    limit(
      classes.guest,
      new Set([...admins, ...people.members, ...people.guests]),
    );
  limit(classes.admin, admins);
  limit(classes.owner, people.owners);
  if (FEW.has(type)) limit(classes.bot, new Set([host]));
  return wanted;
}

const signature = (wanted: Map<string, Set<string>>) =>
  JSON.stringify(
    [...wanted].map(([operation, who]) => [operation, [...who].sort()]),
  );

/** Every operation this module may have limited on a document type. */
const everLimited = (type: string): string[] => {
  const classes = CLASSES[type];
  if (!classes) return [];
  return [
    ...classes.guest,
    ...classes.admin,
    ...classes.owner,
    ...(FEW.has(type) ? classes.bot : []),
  ];
};

/**
 * Keeps the documents' tables in step with the roles. It remembers what it
 * wrote, so a pass over a drive nothing changed in asks the tables nothing.
 */
export class DocumentAccess {
  private readonly written = new Map<string, string>();
  private readonly tables: DocumentTables;
  /** Who the rows are granted by, and who stands in for nobody. */
  private readonly host: string;

  constructor(tables: DocumentTables, host: string) {
    this.tables = tables;
    this.host = host;
  }

  /**
   * Whoever made the drive administers it whatever the tables say. When their
   * role no longer allows that, the drive passes to an owner.
   */
  async syncDrive(driveId: string, people: People): Promise<void> {
    const owner = await this.tables.getDocumentOwner(driveId);
    if (!owner || people.owners.has(owner) || people.admins.has(owner)) return;
    const [next] = people.owners;
    if (next) await this.tables.setDocumentOwner(driveId, next);
  }

  async sync(
    documents: readonly DriveDocument[],
    people: People,
  ): Promise<void> {
    for (const document of documents) {
      if (!CLASSES[document.type]) continue;
      const wanted = limitedOperations(document.type, people, this.host);
      const mark = signature(wanted);
      if (this.written.get(document.id) === mark) continue;
      await this.release(document.id);
      for (const operation of everLimited(document.type))
        await this.limit(document.id, operation, wanted.get(operation));
      this.written.set(document.id, mark);
    }
  }

  /**
   * Whoever creates a document owns it in the tables, which would let them do
   * everything to it whatever their role. From here on the drive decides.
   */
  private async release(documentId: string): Promise<void> {
    const owner = await this.tables.getDocumentOwner(documentId);
    if (!owner || owner === this.host.toLowerCase()) return;
    await this.tables.setDocumentOwner(documentId, this.host);
    if ((await this.tables.getUserPermission(documentId, owner)) === "ADMIN")
      await this.tables.revokePermission(documentId, owner);
  }

  private async limit(
    documentId: string,
    operation: string,
    who: ReadonlySet<string> = new Set(),
  ): Promise<void> {
    const rows = await this.tables.getOperationUserPermissions(
      documentId,
      operation,
    );
    const held = new Set(rows.map((row) => row.userAddress.toLowerCase()));
    // Grants first: an operation with no row left would be open to every member.
    for (const address of who)
      if (!held.has(address.toLowerCase()))
        await this.tables.grantOperationPermission(
          documentId,
          operation,
          address,
          this.host,
        );
    const keep = new Set([...who].map((address) => address.toLowerCase()));
    for (const address of held)
      if (!keep.has(address))
        await this.tables.revokeOperationPermission(
          documentId,
          operation,
          address,
        );
  }
}
