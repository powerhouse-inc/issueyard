/** The GraphQL documents of Settings → Webhooks, validated against the contract by tests/ui/index-api.test.ts. */
const WEBHOOK = `id name host form events onlyDone internalComments allProjects projectIds hiddenProjects hasSecret paused stopped madeBy createdAt lastAt lastResult`;
const DELIVERY = `id at event issueKey issueId result status reason tries nextAt`;

export const WEBHOOK_OPERATIONS = {
  webhooks: `query Webhooks($workspaceId: PHID!) { webhooks(workspaceId: $workspaceId) { canKeepAddresses webhooks { ${WEBHOOK} } } }`,
  webhookDeliveries: `query WebhookDeliveries($workspaceId: PHID!, $webhookId: ID!) { webhookDeliveries(workspaceId: $workspaceId, webhookId: $webhookId) { ${DELIVERY} } }`,
  createWebhook: `mutation CreateWebhook($workspaceId: PHID!, $input: WebhookInput!) { createWebhook(workspaceId: $workspaceId, input: $input) { ${WEBHOOK} } }`,
  updateWebhook: `mutation UpdateWebhook($workspaceId: PHID!, $webhookId: ID!, $input: WebhookInput!) { updateWebhook(workspaceId: $workspaceId, webhookId: $webhookId, input: $input) { ${WEBHOOK} } }`,
  setWebhookPaused: `mutation SetWebhookPaused($workspaceId: PHID!, $webhookId: ID!, $paused: Boolean!) { setWebhookPaused(workspaceId: $workspaceId, webhookId: $webhookId, paused: $paused) { ${WEBHOOK} } }`,
  testWebhook: `mutation TestWebhook($workspaceId: PHID!, $webhookId: ID!) { testWebhook(workspaceId: $workspaceId, webhookId: $webhookId) { ${DELIVERY} } }`,
  removeWebhook: `mutation RemoveWebhook($workspaceId: PHID!, $webhookId: ID!) { removeWebhook(workspaceId: $workspaceId, webhookId: $webhookId) }`,
} as const satisfies Record<string, string>;
