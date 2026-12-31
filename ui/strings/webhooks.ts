// Strings of Settings → Webhooks (11 "Webhooks").
export const webhookStrings = {
  "settings.webhooks": "Webhooks",

  "webhooks.description":
    "Other services add issues here, and hear what happens to them.",
  "webhooks.adminsOnly": "Only owners and admins can see and change webhooks.",
  "webhooks.noServer":
    "Webhooks aren't available here: this workspace is stored only in your browser.",
  "webhooks.add": "Add outgoing webhook",
  "webhooks.list": "Going out",
  "webhooks.list.description":
    "Issueyard posts what happens to issues in a chat, or sends it to another service.",
  "webhooks.empty":
    "No webhooks yet. Add one to hear of new and finished issues in your chat.",
  "webhooks.loading": "Loading…",
  "webhooks.loadFailed": "We couldn't load the webhooks.",
  "webhooks.retry": "Try again",
  "webhooks.noKey":
    "Webhooks aren't set up here yet. Ask whoever looks after your workspace.",
  "webhooks.noKey.details": "Technical details",
  "webhooks.noKey.set":
    "Issueyard has no key to encrypt the addresses with. Set ISSUEYARD_TOKEN_KEY or PH_WORKFLOWS_SECRETS_MASTER_KEY where it runs.",

  "webhooks.form.chat": "Chat message",
  "webhooks.form.json": "JSON",
  "webhooks.projects.all": "All open projects",
  "webhooks.projects.some":
    "{count, plural, one {# project} other {# projects}}",
  "webhooks.projects.hidden":
    "{count, plural, one {# project you can't open} other {# projects you can't open}}",
  "webhooks.state.paused": "Paused",
  "webhooks.state.stopped": "Stopped",
  "webhooks.last.none": "Nothing sent yet",
  "webhooks.last.sent": "Last one arrived {when}",
  "webhooks.last.failed": "Last one failed {when}",
  "webhooks.last.waiting": "Trying again since {when}",
  "webhooks.stopped.maker":
    "It worked for {name}, who isn't an owner or admin anymore. Take it over, and it sends what you can open.",
  "webhooks.stopped.address":
    "Its address can't be read anymore, because the key that protects it changed. Enter it again.",
  "webhooks.takeOver": "Take over",
  "webhooks.enterAddress": "Enter address",

  "webhooks.test": "Send a test",
  "webhooks.testing": "Sending…",
  "webhooks.test.label": "Send a test to {name}",
  "webhooks.test.sent": "The test arrived.",
  "webhooks.test.failed": "The test didn't arrive. {reason}",
  "webhooks.more": "More for {name}",
  "webhooks.edit": "Edit",
  "webhooks.pause": "Pause",
  "webhooks.resume": "Resume",
  "webhooks.deliveries": "Deliveries",
  "webhooks.remove": "Remove",

  "webhooks.remove.title": "Remove {name}?",
  "webhooks.remove.body":
    "Nothing is sent to {host} anymore. Its deliveries are deleted too.",
  "webhooks.remove.confirm": "Remove webhook",

  "webhooks.dialog.add": "Add outgoing webhook",
  "webhooks.dialog.edit": "Edit {name}",
  "webhooks.dialog.description":
    "Issueyard posts to this address when something happens.",
  "webhooks.dialog.takesOver":
    "This webhook works for {name}. When you save, it works for you and sends only what you can open.",
  "webhooks.dialog.name": "Name",
  "webhooks.dialog.name.placeholder": "News in #team",
  "webhooks.dialog.address": "Address",
  "webhooks.dialog.address.placeholder": "https://",
  "webhooks.dialog.address.hint":
    "In Power Chat, make a webhook in the server settings and paste its address here. One from Discord or Slack works too.",
  "webhooks.dialog.address.kept":
    "Saved for {host}, and never shown again. Leave this empty to keep it.",
  "webhooks.dialog.projects": "Projects",
  "webhooks.dialog.projects.all": "All open projects, also new ones",
  "webhooks.dialog.projects.some": "Only these",
  "webhooks.dialog.projects.none": "Pick at least one project.",
  "webhooks.dialog.projects.restricted": "Restricted",
  "webhooks.dialog.projects.restrictedNote":
    "Restricted projects are never part of “All open projects”. If you pick one, everybody who reads the chat or service sees what happens in it.",
  "webhooks.dialog.events": "Tell about",
  "webhooks.dialog.events.none": "Pick at least one.",
  "webhooks.event.ISSUE_ADDED": "New issues",
  "webhooks.event.STATUS_CHANGED": "Status changes",
  "webhooks.event.ASSIGNED": "Assignments",
  "webhooks.event.COMMENTED": "Comments",
  "webhooks.event.FIELDS_CHANGED": "Priority or due date changes",
  "webhooks.event.REMOVED": "Archived or deleted issues",
  "webhooks.dialog.onlyDone": "Only when done or canceled",
  "webhooks.dialog.internal": "Internal comments too",
  "webhooks.dialog.form": "Send as",
  "webhooks.dialog.form.chat.hint":
    "A line or two with a link to the issue, for Power Chat, Discord, Slack and others.",
  "webhooks.dialog.form.json.hint": "All fields, for a program of your own.",
  "webhooks.dialog.secret": "Secret (optional)",
  "webhooks.dialog.secret.hint":
    "Signs each delivery in X-Hub-Signature-256, as GitHub does.",
  "webhooks.dialog.secret.kept":
    "There is one, and it's never shown again. Leave this empty to keep it.",
  "webhooks.dialog.secret.remove": "Remove the secret",
  "webhooks.dialog.save": "Save",
  "webhooks.dialog.saving": "Saving…",

  "webhooks.deliveries.title": "Deliveries of {name}",
  "webhooks.deliveries.description": "The last 50, the newest first.",
  "webhooks.deliveries.empty": "Nothing was sent yet.",
  "webhooks.deliveries.hidden": "An issue you can't open",
  "webhooks.deliveries.sent": "Arrived",
  "webhooks.deliveries.failed": "Failed",
  "webhooks.deliveries.waiting": "Waiting",
  "webhooks.deliveries.tries": "{count, plural, one {# try} other {# tries}}",
  "webhooks.deliveries.next": "next try {when}",
  "webhooks.delivery.issue.added": "New issue",
  "webhooks.delivery.issue.status_changed": "Status changed",
  "webhooks.delivery.issue.assigned": "Assigned",
  "webhooks.delivery.issue.commented": "Commented",
  "webhooks.delivery.issue.priority_changed": "Priority changed",
  "webhooks.delivery.issue.due_date_changed": "Due date changed",
  "webhooks.delivery.issue.archived": "Archived",
  "webhooks.delivery.issue.deleted": "Deleted",
  "webhooks.delivery.left_out": "Left out, too many at once",
  "webhooks.delivery.test": "Test",

  // ---- Coming in ----
  "incoming.list": "Coming in",
  "incoming.list.description":
    "A secret address that a monitoring tool, a form, a build or a coding agent posts to. Each message becomes an issue.",
  "incoming.add": "Add incoming webhook",
  "incoming.empty":
    "No addresses yet. Add one to let another service report issues here.",
  "incoming.to": "Adds to {project}",
  "incoming.to.hidden": "Adds to a project you can't open",
  "incoming.signed": "Signed",
  "incoming.last.none": "Nothing came yet",
  "incoming.last": "Last one {when}: {result}",
  "incoming.result.ADDED": "issue added",
  "incoming.result.COMMENTED": "commented",
  "incoming.result.SOLVED": "solved",
  "incoming.result.REOPENED": "opened again",
  "incoming.result.THERE": "already there",
  "incoming.result.NOTHING": "nothing to do",
  "incoming.result.REFUSED": "refused",
  "incoming.stopped.maker":
    "{name} answered for it, who isn't an owner or admin anymore. Take it over, and you answer for what comes in.",
  "incoming.stopped.project":
    "Its project was deleted, archived or restricted. Pick another one.",
  "incoming.stopped.secret":
    "Its secret can't be read anymore, because the key that protects it changed. Enter it again.",
  "incoming.pickProject": "Pick project",
  "incoming.enterSecret": "Enter secret",
  "incoming.howTo": "How to use it",
  "incoming.renew": "New address",

  "incoming.dialog.edit": "Edit {name}",
  "incoming.dialog.description":
    "Whoever has the address can add issues to this one project, comment on those and close them. Nothing else.",
  "incoming.dialog.takesOver":
    "{name} answers for this webhook. When you save, you do.",
  "incoming.dialog.name": "Name",
  "incoming.dialog.name.placeholder": "Monitoring",
  "incoming.dialog.name.hint":
    "Issues say “through the webhook” and this name.",
  "incoming.dialog.project": "Project",
  "incoming.dialog.project.pick": "Pick a project",
  "incoming.dialog.project.none":
    "There is no project it could add to. Restricted ones can't be used.",
  "incoming.dialog.starts": "New issues start with",
  "incoming.dialog.status": "Status",
  "incoming.dialog.status.usual": "The usual one ({status})",
  "incoming.dialog.priority": "Priority",
  "incoming.dialog.assignee": "Assignee",
  "incoming.dialog.assignee.none": "Nobody",
  "incoming.dialog.labels": "Labels",
  "incoming.dialog.secret": "Secret (optional)",
  "incoming.dialog.secret.hint":
    "Only takes what is signed with it in X-Hub-Signature-256, as GitHub signs. Leave it empty if the service can't sign.",
  "incoming.dialog.saving": "Saving…",

  "incoming.address.title": "The address of {name}",
  "incoming.address.description":
    "Copy it now: it's shown only this once. Treat it like a password.",
  "incoming.address": "Address",
  "incoming.address.copy": "Copy address",
  "incoming.address.done": "Done",
  "incoming.address.placeholder": "PUT-THE-ADDRESS-HERE",

  "incoming.guide.title": "Use {name}",
  "incoming.guide.description":
    "Put its address where these say {address}. If you don't have it anymore, make a new one.",
  "incoming.guide.script": "Script",
  "incoming.guide.service": "Service",
  "incoming.guide.agent": "Coding agent",
  "incoming.guide.script.text":
    "Post JSON with a title. With an id of yours, the same thing never becomes two issues.",
  "incoming.guide.script.more":
    "Also: description, priority, labels, link. Plain text works too; its first line is the title.",
  "incoming.guide.service.alerts":
    "Grafana: add a contact point of the type Webhook and paste the address as its URL. Prometheus: put it in Alertmanager's webhook_configs. An alert becomes one issue, which is solved when the alert is over.",
  "incoming.guide.service.chat":
    "Others: paste it where the service asks for the webhook address of Slack or Discord. Each message becomes an issue.",
  "incoming.guide.agent.text":
    "Whatever starts your agents reports each run under one id: when it starts, what it finds, and when it's done.",
  "incoming.guide.sign":
    "This webhook has a secret. Send the HMAC-SHA256 of the body in X-Hub-Signature-256 (in Grafana, set the HMAC header to X-Hub-Signature-256):",
  "incoming.guide.copy": "Copy example",

  "incoming.renew.title": "Make a new address for {name}?",
  "incoming.renew.body":
    "The old address stops working at once, wherever it's in use.",
  "incoming.renew.confirm": "Make new address",
  "incoming.remove.title": "Remove {name}?",
  "incoming.remove.body":
    "Its address stops working at once, and its deliveries are deleted. The issues it added stay.",

  "incoming.deliveries.empty": "Nothing came yet.",
  "incoming.deliveries.count": "{count, plural, one {# time} other {# times}}",
  "incoming.delivery.ADDED": "Added",
  "incoming.delivery.COMMENTED": "Commented",
  "incoming.delivery.SOLVED": "Solved",
  "incoming.delivery.REOPENED": "Opened again",
  "incoming.delivery.THERE": "Already there",
  "incoming.delivery.NOTHING": "Nothing to do",
  "incoming.delivery.REFUSED": "Refused",
} as const;
