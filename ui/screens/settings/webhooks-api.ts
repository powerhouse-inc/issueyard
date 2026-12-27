/** The typed client of 18 "Webhooks", for one workspace. */
import { ambientRenownTokenProvider } from "@powerhousedao/reactor-browser";
import { useMemo } from "react";
import { PACKAGE_API } from "../../../packages/agent-client/src/api-path.js";
import type { Priority } from "../../lib/index-api.js";
import { indexGraphql, type IndexGraphql } from "../../lib/index-graphql.js";
import type { WorkspaceDocument } from "../../lib/workspace.js";
import { useOwnerOrigin } from "./owner-index-api.js";
import { WEBHOOK_OPERATIONS } from "./webhooks-operations.js";

export const WEBHOOK_EVENTS = [
  "ISSUE_ADDED",
  "STATUS_CHANGED",
  "ASSIGNED",
  "COMMENTED",
  "FIELDS_CHANGED",
  "REMOVED",
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];
export type WebhookForm = "CHAT" | "JSON";
export type DeliveryResult = "WAITING" | "SENT" | "FAILED";

export type Webhook = {
  id: string;
  name: string;
  host: string;
  form: WebhookForm;
  events: WebhookEvent[];
  onlyDone: boolean;
  internalComments: boolean;
  allProjects: boolean;
  projectIds: string[];
  hiddenProjects: number;
  hasSecret: boolean;
  paused: boolean;
  stopped: "MAKER_LEFT" | "ADDRESS_UNREADABLE" | null;
  madeBy: string;
  createdAt: string;
  lastAt: string | null;
  lastResult: DeliveryResult | null;
};

export type WebhookDelivery = {
  id: string;
  at: string;
  event: string;
  issueKey: string | null;
  issueId: string | null;
  result: DeliveryResult;
  status: number | null;
  reason: string | null;
  tries: number;
  nextAt: string | null;
};

export type WebhookInput = {
  name?: string;
  address?: string;
  secret?: string;
  form?: WebhookForm;
  events?: WebhookEvent[];
  onlyDone?: boolean;
  internalComments?: boolean;
  allProjects?: boolean;
  projectIds?: string[];
};

export type IncomingResult =
  | "ADDED"
  | "COMMENTED"
  | "SOLVED"
  | "REOPENED"
  | "THERE"
  | "NOTHING"
  | "REFUSED";

export type IncomingWebhook = {
  id: string;
  name: string;
  projectId: string | null;
  statusId: string | null;
  priority: Priority;
  labelIds: string[];
  assignee: string | null;
  hasSecret: boolean;
  paused: boolean;
  stopped: "MAKER_LEFT" | "PROJECT_GONE" | "SECRET_UNREADABLE" | null;
  madeBy: string;
  createdAt: string;
  lastAt: string | null;
  lastResult: IncomingResult | null;
};

export type IncomingDelivery = {
  id: string;
  at: string;
  result: IncomingResult;
  reason: string | null;
  issueKey: string | null;
  issueId: string | null;
  count: number;
};

/** Left out, a field stays; null takes it away. */
export type IncomingInput = {
  name?: string;
  projectId?: string;
  statusId?: string | null;
  priority?: Priority;
  labelIds?: string[];
  assignee?: string | null;
  secret?: string;
};

/** With its address, which is only known here and now. */
export type IncomingMade = { webhook: IncomingWebhook; address: string };

export type IncomingApi = {
  list(): Promise<IncomingWebhook[]>;
  deliveries(id: string): Promise<IncomingDelivery[]>;
  create(input: IncomingInput): Promise<IncomingMade>;
  update(id: string, input: IncomingInput): Promise<IncomingWebhook>;
  renew(id: string): Promise<IncomingMade>;
  pause(id: string, paused: boolean): Promise<IncomingWebhook>;
  remove(id: string): Promise<void>;
};

export type WebhooksApi = {
  incoming: IncomingApi;
  list(): Promise<{ canKeepAddresses: boolean; webhooks: Webhook[] }>;
  deliveries(id: string): Promise<WebhookDelivery[]>;
  create(input: WebhookInput): Promise<Webhook>;
  update(id: string, input: WebhookInput): Promise<Webhook>;
  pause(id: string, paused: boolean): Promise<Webhook>;
  test(id: string): Promise<WebhookDelivery>;
  remove(id: string): Promise<void>;
};

export function webhooksApi(
  send: IndexGraphql,
  workspaceId: string,
  origin: string,
): WebhooksApi {
  const run = async <T>(
    name: keyof typeof WEBHOOK_OPERATIONS,
    variables: Record<string, unknown> = {},
  ): Promise<T> => {
    const data = await send<Record<string, T>>(WEBHOOK_OPERATIONS[name], {
      workspaceId,
      ...variables,
    });
    return data[name];
  };
  const made = async (
    answer: Promise<{ webhook: IncomingWebhook; token: string }>,
  ): Promise<IncomingMade> => {
    const { webhook, token } = await answer;
    return { webhook, address: `${origin}${PACKAGE_API}/hooks/${token}` };
  };
  return {
    incoming: {
      list: () => run("incomingWebhooks"),
      deliveries: (webhookId) => run("incomingDeliveries", { webhookId }),
      create: (input) => made(run("createIncomingWebhook", { input })),
      update: (webhookId, input) =>
        run("updateIncomingWebhook", { webhookId, input }),
      renew: (webhookId) => made(run("renewIncomingWebhook", { webhookId })),
      pause: (webhookId, paused) =>
        run("setIncomingWebhookPaused", { webhookId, paused }),
      remove: async (webhookId) => {
        await run("removeIncomingWebhook", { webhookId });
      },
    },
    list: () => run("webhooks"),
    deliveries: (webhookId) => run("webhookDeliveries", { webhookId }),
    create: (input) => run("createWebhook", { input }),
    update: (webhookId, input) => run("updateWebhook", { webhookId, input }),
    pause: (webhookId, paused) =>
      run("setWebhookPaused", { webhookId, paused }),
    test: (webhookId) => run("testWebhook", { webhookId }),
    remove: async (webhookId) => {
      await run("removeWebhook", { webhookId });
    },
  };
}

/** The client at the workspace's owner, or undefined with no Switchboard to ask. */
export function useWebhooksApi(
  workspace: WorkspaceDocument,
): WebhooksApi | undefined {
  const origin = useOwnerOrigin(workspace);
  const workspaceId = workspace.header.id;
  return useMemo(
    () =>
      origin
        ? webhooksApi(
            indexGraphql({ origin, token: ambientRenownTokenProvider }),
            workspaceId,
            origin,
          )
        : undefined,
    [origin, workspaceId],
  );
}
