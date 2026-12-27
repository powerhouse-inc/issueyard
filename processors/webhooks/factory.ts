import type {
  IProcessorHostModule,
  IRelationalDb,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import type { PHDocumentHeader } from "document-model";
import { openNotifier } from "../notifier/index.js";
import {
  FirstOnly,
  DOCUMENT_TYPES,
  documentViewReader,
  systemClock,
} from "../shared/index.js";
import { startWebhooks } from "./api.js";
import { namedHosts } from "./config.js";
import { Courier } from "./courier.js";
import { WebhookEngine } from "./engine.js";
import { up } from "./migrations.js";
import { Webhooks } from "./processor.js";
import type { DB } from "./schema.js";
import type { Db } from "./store.js";

const NAMESPACE = Webhooks.getNamespace("");

type Opened = { db: IRelationalDb<DB>; engine: WebhookEngine };

/** The store `opened` belongs to: a restart in one process brings a new one. */
let openedFor: unknown;
let opened: Promise<Opened> | undefined;

async function open(module: IProcessorHostModule): Promise<Opened> {
  const db = await module.relationalDb.createNamespace<DB>(NAMESPACE);
  await up(db);
  const tables = db as unknown as Db;
  // Who may read what is the notifier's to know: it follows the rosters.
  const { access } = (await openNotifier(module)).engine;
  const read = documentViewReader(module);
  const engine = new WebhookEngine(
    tables,
    access,
    systemClock,
    () => module.host?.key,
  );
  const host = {
    db: tables,
    access,
    clock: systemClock,
    read,
    owned: (workspaceId: string) => engine.owned(workspaceId),
    named: () => namedHosts(),
  };
  const courier = new Courier(host);
  engine.onGathered = (due) => courier.wakeAt(due);
  startWebhooks({ ...host, courier });
  return { db, engine };
}

export const webhooksFactoryBuilder: ProcessorFactoryBuilder = (
  module: IProcessorHostModule,
) => {
  if (openedFor !== module.relationalDb) {
    openedFor = module.relationalDb;
    opened = undefined;
  }
  opened ??= open(module);
  opened.catch(() => undefined);
  const opening = opened;

  const first = new FirstOnly();
  return async (driveHeader: PHDocumentHeader) => {
    const { db, engine } = await opening;
    const filter: ProcessorFilter = {
      branch: ["main"],
      documentId: ["*"],
      documentType: [DOCUMENT_TYPES.issue],
      scope: ["global", "document"],
    };
    const processor = new Webhooks(NAMESPACE, filter, db, driveHeader.id);
    processor.first = first;
    processor.engine = engine;
    return [
      {
        processor,
        filter,
        startFrom: "current",
        replayState: "exact",
        id: "webhooks",
      },
    ];
  };
};
