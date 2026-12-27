/** The GraphQL documents of Settings → Webhooks, validated against the contract by tests/ui/index-api.test.ts. */
const WEBHOOK = `id name host form events onlyDone internalComments allProjects projectIds hiddenProjects hasSecret paused stopped madeBy createdAt lastAt lastResult`;
const INCOMING = `id name projectId statusId priority labelIds assignee hasSecret paused stopped madeBy createdAt lastAt lastResult`;
const DELIVERY = `id at event issueKey issueId result status reason tries nextAt`;

export const WEBHOOK_OPERATIONS = {
  webhooks: `query Webhooks($workspaceId: PHID!) { webhooks(workspaceId: $workspaceId) { canKeepAddresses webhooks { ${WEBHOOK} } } }`,
  webhookDeliveries: `query WebhookDeliveries($workspaceId: PHID!, $webhookId: ID!) { webhookDeliveries(workspaceId: $workspaceId, webhookId: $webhookId) { ${DELIVERY} } }`,
  createWebhook: `mutation CreateWebhook($workspaceId: PHID!, $input: WebhookInput!) { createWebhook(workspaceId: $workspaceId, input: $input) { ${WEBHOOK} } }`,
  updateWebhook: `mutation UpdateWebhook($workspaceId: PHID!, $webhookId: ID!, $input: WebhookInput!) { updateWebhook(workspaceId: $workspaceId, webhookId: $webhookId, input: $input) { ${WEBHOOK} } }`,
  setWebhookPaused: `mutation SetWebhookPaused($workspaceId: PHID!, $webhookId: ID!, $paused: Boolean!) { setWebhookPaused(workspaceId: $workspaceId, webhookId: $webhookId, paused: $paused) { ${WEBHOOK} } }`,
  testWebhook: `mutation TestWebhook($workspaceId: PHID!, $webhookId: ID!) { testWebhook(workspaceId: $workspaceId, webhookId: $webhookId) { ${DELIVERY} } }`,
  removeWebhook: `mutation RemoveWebhook($workspaceId: PHID!, $webhookId: ID!) { removeWebhook(workspaceId: $workspaceId, webhookId: $webhookId) }`,
  incomingWebhooks: `query IncomingWebhooks($workspaceId: PHID!) { incomingWebhooks(workspaceId: $workspaceId) { ${INCOMING} } }`,
  incomingDeliveries: `query IncomingDeliveries($workspaceId: PHID!, $webhookId: ID!) { incomingDeliveries(workspaceId: $workspaceId, webhookId: $webhookId) { id at result reason issueKey issueId count } }`,
  createIncomingWebhook: `mutation CreateIncomingWebhook($workspaceId: PHID!, $input: IncomingWebhookInput!) { createIncomingWebhook(workspaceId: $workspaceId, input: $input) { token webhook { ${INCOMING} } } }`,
  updateIncomingWebhook: `mutation UpdateIncomingWebhook($workspaceId: PHID!, $webhookId: ID!, $input: IncomingWebhookInput!) { updateIncomingWebhook(workspaceId: $workspaceId, webhookId: $webhookId, input: $input) { ${INCOMING} } }`,
  renewIncomingWebhook: `mutation RenewIncomingWebhook($workspaceId: PHID!, $webhookId: ID!) { renewIncomingWebhook(workspaceId: $workspaceId, webhookId: $webhookId) { token webhook { ${INCOMING} } } }`,
  setIncomingWebhookPaused: `mutation SetIncomingWebhookPaused($workspaceId: PHID!, $webhookId: ID!, $paused: Boolean!) { setIncomingWebhookPaused(workspaceId: $workspaceId, webhookId: $webhookId, paused: $paused) { ${INCOMING} } }`,
  removeIncomingWebhook: `mutation RemoveIncomingWebhook($workspaceId: PHID!, $webhookId: ID!) { removeIncomingWebhook(workspaceId: $workspaceId, webhookId: $webhookId) }`,
} as const satisfies Record<string, string>;
