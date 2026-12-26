import type { Kysely } from "kysely";
import type { DB } from "./schema.js";

/**
 * Where Connect shows each workspace's drive, such as
 * `https://connect.example/d/web-team`. The app tells it when somebody opens
 * the drive (18 `openDrive`): a Switchboard doesn't know which Connect its
 * drives are opened in. Links into the app follow the `#` there.
 */
const known = new Map<string, string>();

export async function loadDriveAddresses(db: Kysely<DB>): Promise<void> {
  known.clear();
  for (const row of await db
    .selectFrom("drive_addresses")
    .selectAll()
    .execute())
    known.set(row.workspace_id, row.url);
}

export const driveAddress = (workspaceId: string): string | undefined =>
  known.get(workspaceId);

/** The address `text` names, or undefined when it isn't a drive's page on `origin`. */
export function readDriveAddress(
  text: string,
  origin: string | undefined,
): string | undefined {
  if (text.length > 500) return undefined;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  // The browser names the page's origin itself, so a page can't name another.
  if (!origin || url.origin !== origin) return undefined;
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

export async function setDriveAddress(
  db: Kysely<DB>,
  workspaceId: string,
  url: string,
): Promise<void> {
  if (known.get(workspaceId) === url) return;
  await db
    .insertInto("drive_addresses")
    .values({ workspace_id: workspaceId, url })
    .onConflict((oc) => oc.column("workspace_id").doUpdateSet({ url }))
    .execute();
  known.set(workspaceId, url);
}
