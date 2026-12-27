/**
 * The webhooks of 18 "Webhooks", for the owners and admins of a workspace
 * this Switchboard owns. The webhooks module keeps and sends; the checks of
 * who asks are here, before anything of it runs.
 */
import type {
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import * as webhooks from "../../processors/webhooks/index.js";
import * as admin from "./admin.js";
import { fail } from "./errors.js";
import type { IssueyardSubgraph } from "./index.js";
import { requireOwnedWorkspace } from "./owner-guard.js";
import {
  IncomingDelivery,
  IncomingWebhook,
  IncomingWebhookInput,
  IncomingWebhookMade,
  OutgoingWebhook,
  WebhookDelivery,
  WebhookInput,
  WebhookList,
} from "./webhook-schema.js";

const required = { required: true } as const;

type Request = Parameters<IssueyardSubgraph["adminContext"]>[0];

/** Runs `then` for an owner or admin of the workspace, and nobody else. */
async function asAdmin(
  subgraph: IssueyardSubgraph,
  request: Request,
  workspaceId: string,
  then: (caller: string) => Promise<unknown>,
): Promise<never> {
  const context = subgraph.adminContext(request);
  await requireOwnedWorkspace(context, workspaceId);
  await admin.requireRole(context, workspaceId, "ADMIN");
  try {
    return (await then(context.caller.toLowerCase())) as never;
  } catch (error) {
    if (error instanceof webhooks.WebhookRefused)
      return fail(error.code, error.message, error.extensions);
    throw error;
  }
}

export function webhookEntries(
  schema: SchemaBuilder<IssueyardSubgraph>,
): SubgraphSchemaEntry<IssueyardSubgraph>[] {
  const workspaceId = ph.PHID(required);
  const webhookId = ph.ID(required);
  const input = ph.ref(WebhookInput, required);
  const incoming = ph.ref(IncomingWebhookInput, required);
  return [
    schema.query("webhooks", {
      args: { workspaceId },
      type: ph.ref(WebhookList, required),
      resolve: ({ args, request, subgraph }) =>
        asAdmin(subgraph, request, args.workspaceId, async (caller) => ({
          canKeepAddresses: webhooks.canKeepAddresses(),
          webhooks: await webhooks.listWebhooks(args.workspaceId, caller),
        })),
    }),
    schema.query("webhookDeliveries", {
      args: { workspaceId, webhookId },
      type: ph.list(ph.ref(WebhookDelivery, required), required),
      resolve: ({ args, request, subgraph }) =>
        asAdmin(subgraph, request, args.workspaceId, (caller) =>
          webhooks.listDeliveries(args.workspaceId, args.webhookId, caller),
        ),
    }),
    schema.mutation("createWebhook", {
      args: { workspaceId, input },
      type: ph.ref(OutgoingWebhook, required),
      resolve: ({ args, request, subgraph }) =>
        asAdmin(subgraph, request, args.workspaceId, (caller) =>
          webhooks.createWebhook(args.workspaceId, args.input, caller),
        ),
    }),
    schema.mutation("updateWebhook", {
      args: { workspaceId, webhookId, input },
      type: ph.ref(OutgoingWebhook, required),
      resolve: ({ args, request, subgraph }) =>
        asAdmin(subgraph, request, args.workspaceId, (caller) =>
          webhooks.updateWebhook(
            args.workspaceId,
            args.webhookId,
            args.input,
            caller,
          ),
        ),
    }),
    schema.mutation("setWebhookPaused", {
      args: { workspaceId, webhookId, paused: ph.Boolean(required) },
      type: ph.ref(OutgoingWebhook, required),
      resolve: ({ args, request, subgraph }) =>
        asAdmin(subgraph, request, args.workspaceId, (caller) =>
          webhooks.pauseWebhook(
            args.workspaceId,
            args.webhookId,
            args.paused,
            caller,
          ),
        ),
    }),
    schema.mutation("testWebhook", {
      args: { workspaceId, webhookId },
      type: ph.ref(WebhookDelivery, required),
      resolve: ({ args, request, subgraph }) =>
        asAdmin(subgraph, request, args.workspaceId, (caller) =>
          webhooks.testWebhook(args.workspaceId, args.webhookId, caller),
        ),
    }),
    schema.mutation("removeWebhook", {
      args: { workspaceId, webhookId },
      type: ph.Boolean(required),
      resolve: ({ args, request, subgraph }) =>
        asAdmin(subgraph, request, args.workspaceId, () =>
          webhooks.removeWebhook(args.workspaceId, args.webhookId),
        ),
    }),

    schema.query("incomingWebhooks", {
      args: { workspaceId },
      type: ph.list(ph.ref(IncomingWebhook, required), required),
      resolve: ({ args, request, subgraph }) =>
        asAdmin(subgraph, request, args.workspaceId, (caller) =>
          webhooks.listIncoming(args.workspaceId, caller),
        ),
    }),
    schema.query("incomingDeliveries", {
      args: { workspaceId, webhookId },
      type: ph.list(ph.ref(IncomingDelivery, required), required),
      resolve: ({ args, request, subgraph }) =>
        asAdmin(subgraph, request, args.workspaceId, (caller) =>
          webhooks.listArrivals(args.workspaceId, args.webhookId, caller),
        ),
    }),
    schema.mutation("createIncomingWebhook", {
      args: { workspaceId, input: incoming },
      type: ph.ref(IncomingWebhookMade, required),
      resolve: ({ args, request, subgraph }) =>
        asAdmin(subgraph, request, args.workspaceId, (caller) =>
          webhooks.createIncoming(args.workspaceId, args.input, caller),
        ),
    }),
    schema.mutation("updateIncomingWebhook", {
      args: { workspaceId, webhookId, input: incoming },
      type: ph.ref(IncomingWebhook, required),
      resolve: ({ args, request, subgraph }) =>
        asAdmin(subgraph, request, args.workspaceId, (caller) =>
          webhooks.updateIncoming(
            args.workspaceId,
            args.webhookId,
            args.input,
            caller,
          ),
        ),
    }),
    schema.mutation("renewIncomingWebhook", {
      args: { workspaceId, webhookId },
      type: ph.ref(IncomingWebhookMade, required),
      resolve: ({ args, request, subgraph }) =>
        asAdmin(subgraph, request, args.workspaceId, (caller) =>
          webhooks.renewIncoming(args.workspaceId, args.webhookId, caller),
        ),
    }),
    schema.mutation("setIncomingWebhookPaused", {
      args: { workspaceId, webhookId, paused: ph.Boolean(required) },
      type: ph.ref(IncomingWebhook, required),
      resolve: ({ args, request, subgraph }) =>
        asAdmin(subgraph, request, args.workspaceId, (caller) =>
          webhooks.pauseIncoming(
            args.workspaceId,
            args.webhookId,
            args.paused,
            caller,
          ),
        ),
    }),
    schema.mutation("removeIncomingWebhook", {
      args: { workspaceId, webhookId },
      type: ph.Boolean(required),
      resolve: ({ args, request, subgraph }) =>
        asAdmin(subgraph, request, args.workspaceId, () =>
          webhooks.removeIncomingWebhook(args.workspaceId, args.webhookId),
        ),
    }),
  ];
}
