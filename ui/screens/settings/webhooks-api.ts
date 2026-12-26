/** The typed client of 18 "Webhooks", for one workspace. */
import { ambientRenownTokenProvider } from "@powerhousedao/reactor-browser";
import { useMemo } from "react";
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

export type WebhooksApi = {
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
  return {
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
          )
        : undefined,
    [origin, workspaceId],
  );
}
