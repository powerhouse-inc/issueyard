/**
 * The types of 18 "Webhooks". An address or a secret is only ever an input,
 * but for the secret end of an incoming webhook's address, once.
 */
import { ph } from "document-model";
import { Priority } from "./schema.js";

const required = { required: true } as const;

export const WebhookEvent = ph.enum("WebhookEvent", {
  values: [
    "ISSUE_ADDED",
    "STATUS_CHANGED",
    "ASSIGNED",
    "COMMENTED",
    "FIELDS_CHANGED",
    "REMOVED",
  ],
});
export const WebhookForm = ph.enum("WebhookForm", { values: ["CHAT", "JSON"] });
export const WebhookStop = ph.enum("WebhookStop", {
  values: ["MAKER_LEFT", "ADDRESS_UNREADABLE"],
});
export const DeliveryResult = ph.enum("DeliveryResult", {
  values: ["WAITING", "SENT", "FAILED"],
});

export const OutgoingWebhook = ph.object("OutgoingWebhook", {
  fields: {
    id: ph.ID(required),
    name: ph.String(required),
    host: ph.String({
      required: true,
      description: "All that is ever shown of the address.",
    }),
    form: ph.ref(WebhookForm, required),
    events: ph.list(ph.ref(WebhookEvent, required), required),
    onlyDone: ph.Boolean(required),
    internalComments: ph.Boolean(required),
    allProjects: ph.Boolean(required),
    projectIds: ph.list(ph.PHID(required), required),
    hiddenProjects: ph.Int({
      required: true,
      description: "How many of its projects the caller can't open.",
    }),
    hasSecret: ph.Boolean(required),
    paused: ph.Boolean(required),
    stopped: ph.ref(WebhookStop),
    madeBy: ph.EthereumAddress(required),
    createdAt: ph.DateTime(required),
    lastAt: ph.DateTime(),
    lastResult: ph.ref(DeliveryResult),
  },
});

export const WebhookList = ph.object("WebhookList", {
  fields: {
    canKeepAddresses: ph.Boolean({
      required: true,
      description: "False when the server has no key to encrypt with.",
    }),
    webhooks: ph.list(ph.ref(OutgoingWebhook, required), required),
  },
});

export const WebhookDelivery = ph.object("WebhookDelivery", {
  fields: {
    id: ph.ID(required),
    at: ph.DateTime(required),
    event: ph.String(required),
    issueId: ph.PHID(),
    issueKey: ph.String(),
    result: ph.ref(DeliveryResult, required),
    status: ph.Int(),
    reason: ph.String(),
    tries: ph.Int(required),
    nextAt: ph.DateTime(),
  },
});

export const WebhookInput = ph.input("WebhookInput", {
  description: "A field that is left out stays as it is.",
  fields: {
    name: ph.String(),
    address: ph.String(),
    secret: ph.String({ description: "Empty takes it away." }),
    form: ph.ref(WebhookForm),
    events: ph.list(ph.ref(WebhookEvent, required)),
    onlyDone: ph.Boolean(),
    internalComments: ph.Boolean(),
    allProjects: ph.Boolean(),
    projectIds: ph.list(ph.PHID(required)),
  },
});

// ---- Coming in ----

export const IncomingWebhookStop = ph.enum("IncomingWebhookStop", {
  values: ["MAKER_LEFT", "PROJECT_GONE", "SECRET_UNREADABLE"],
});
export const IncomingResult = ph.enum("IncomingResult", {
  values: [
    "ADDED",
    "COMMENTED",
    "SOLVED",
    "REOPENED",
    "THERE",
    "NOTHING",
    "REFUSED",
  ],
});

export const IncomingWebhook = ph.object("IncomingWebhook", {
  fields: {
    id: ph.ID(required),
    name: ph.String(required),
    projectId: ph.PHID({ description: "Null when the caller can't open it." }),
    statusId: ph.OID({
      description: "Null for the status new issues start with anyway.",
    }),
    priority: ph.ref(Priority, required),
    labelIds: ph.list(ph.OID(required), required),
    assignee: ph.EthereumAddress(),
    hasSecret: ph.Boolean(required),
    paused: ph.Boolean(required),
    stopped: ph.ref(IncomingWebhookStop),
    madeBy: ph.EthereumAddress(required),
    createdAt: ph.DateTime(required),
    lastAt: ph.DateTime(),
    lastResult: ph.ref(IncomingResult),
  },
});

export const IncomingWebhookMade = ph.object("IncomingWebhookMade", {
  fields: {
    webhook: ph.ref(IncomingWebhook, required),
    token: ph.String({
      required: true,
      description:
        "The end of its address, after /hooks/. Never to be had again.",
    }),
  },
});

export const IncomingDelivery = ph.object("IncomingDelivery", {
  fields: {
    id: ph.ID(required),
    at: ph.DateTime(required),
    result: ph.ref(IncomingResult, required),
    reason: ph.String(),
    issueId: ph.PHID(),
    issueKey: ph.String(),
    count: ph.Int({
      required: true,
      description: "Refusals that are alike within a minute are one.",
    }),
  },
});

export const IncomingWebhookInput = ph.input("IncomingWebhookInput", {
  description: "A field that is left out stays as it is; null takes it away.",
  fields: {
    name: ph.String(),
    projectId: ph.PHID(),
    statusId: ph.OID(),
    priority: ph.ref(Priority),
    labelIds: ph.list(ph.OID(required)),
    assignee: ph.EthereumAddress(),
    secret: ph.String({ description: "Empty takes it away." }),
  },
});
