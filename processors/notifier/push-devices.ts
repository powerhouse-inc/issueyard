import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { notifierNow } from "./api.js";
import { makeKeys, type Device, type Keys } from "./web-push.js";

/** A phone or computer that is told about its owner's inbox. */
export type PushDevice = Device & { path: string };
type Store = {
  push_keys: Keys & { id: string };
  push_devices: PushDevice & { owner: string; since: Date };
};

/** The most devices for one owner, as in Power Chat. */
const MAX_DEVICES = 10;

async function open(relationalDb: IRelationalDb) {
  const db = await relationalDb.createNamespace<Store>("issueyard-push");
  await db.schema
    .createTable("push_keys")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("public_key", "text", (c) => c.notNull())
    .addColumn("private_key", "text", (c) => c.notNull())
    .execute();
  await db.schema
    .createTable("push_devices")
    .ifNotExists()
    .addColumn("owner", "text", (c) => c.notNull())
    .addColumn("endpoint", "text", (c) => c.primaryKey())
    .addColumn("auth", "text", (c) => c.notNull())
    .addColumn("p256dh", "text", (c) => c.notNull())
    .addColumn("path", "text", (c) => c.notNull())
    .addColumn("since", "timestamptz", (c) => c.notNull())
    .execute();
  await db.schema
    .createIndex("push_devices_owner")
    .ifNotExists()
    .on("push_devices")
    .column("owner")
    .execute();
  return db;
}

/** The devices of each owner, and the key pair their messages are signed with. */
export class PushDevices {
  private opening?: Promise<IRelationalDb<Store>>;
  private readonly relationalDb: IRelationalDb;

  constructor(relationalDb: IRelationalDb) {
    this.relationalDb = relationalDb;
  }

  private store() {
    return (this.opening ??= open(this.relationalDb).catch((error) => {
      this.opening = undefined;
      throw error;
    }));
  }

  async keys(owner: string): Promise<Keys> {
    const db = await this.store();
    const read = () =>
      db
        .selectFrom("push_keys")
        .selectAll()
        .where("id", "=", owner)
        .executeTakeFirst();
    const existing = await read();
    if (existing) return existing;
    await db
      .insertInto("push_keys")
      .values({ id: owner, ...makeKeys() })
      .onConflict((c) => c.column("id").doNothing())
      .execute();
    return (await read())!;
  }

  async of(owner: string) {
    const db = await this.store();
    return db
      .selectFrom("push_devices")
      .selectAll()
      .where("owner", "=", owner)
      .execute();
  }

  async remove(owner: string, ...endpoints: string[]) {
    if (!endpoints.length) return;
    const db = await this.store();
    await db
      .deleteFrom("push_devices")
      .where("owner", "=", owner)
      .where("endpoint", "in", endpoints)
      .execute();
  }

  /** False when the address belongs to somebody else. */
  async save(owner: string, device: PushDevice): Promise<boolean> {
    const { endpoint, auth, p256dh, path } = device;
    const db = await this.store();
    const saved = await db
      .insertInto("push_devices")
      .values({ endpoint, owner, auth, p256dh, path, since: notifierNow() })
      .onConflict((c) =>
        c
          .column("endpoint")
          .doUpdateSet({ auth, p256dh, path })
          .where("push_devices.owner", "=", owner),
      )
      .returning("owner")
      .executeTakeFirst();
    if (!saved) return false;
    const extra = await db
      .selectFrom("push_devices")
      .select("endpoint")
      .where("owner", "=", owner)
      .orderBy("since", "desc")
      .orderBy("endpoint")
      .offset(MAX_DEVICES)
      .execute();
    await this.remove(owner, ...extra.map((row) => row.endpoint));
    return true;
  }
}
