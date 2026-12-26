/**
 * Whom a webhook works for, and what it may therefore know (14 §7): as much
 * as the owner or admin who made it could open right now, and of restricted
 * projects only those that were picked by name.
 */
import type { Access, WorkspaceAccess } from "../notifier/access.js";
import { webhookKey } from "./config.js";
import { openText } from "./seal.js";
import { idsIn, type WebhookRow } from "./store.js";

/** Why a webhook sends nothing although nobody paused it. */
export type Stop = "MAKER_LEFT" | "ADDRESS_UNREADABLE";

export async function stopOf(
  row: WebhookRow,
  workspace: WorkspaceAccess,
  access: Access,
): Promise<Stop | null> {
  if (!(await access.admins(workspace)).includes(row.made_by))
    return "MAKER_LEFT";
  const key = webhookKey();
  return key && openText(row.address_sealed, key) !== undefined
    ? null
    : "ADDRESS_UNREADABLE";
}

/** Whether somebody may open a project. */
export async function mayRead(
  address: string,
  projectId: string,
  workspace: WorkspaceAccess,
  access: Access,
): Promise<boolean> {
  const project = await access.project(projectId);
  return (
    project?.workspaceId === workspace.id &&
    (await access.readers(workspace, project)).has(address)
  );
}

/** Whether a webhook is for all of these projects and its maker may open them. */
export async function mayTell(
  row: WebhookRow,
  projectIds: readonly string[],
  workspace: WorkspaceAccess,
  access: Access,
): Promise<boolean> {
  for (const id of projectIds) {
    const isFor = row.all_projects
      ? (await access.project(id))?.restricted === false
      : idsIn(row).includes(id);
    if (!isFor || !(await mayRead(row.made_by, id, workspace, access)))
      return false;
  }
  return true;
}
