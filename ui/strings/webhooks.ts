// Strings of Settings → Webhooks (11 "Webhooks").
export const webhookStrings = {
  "settings.webhooks": "Webhooks",

  "webhooks.description":
    "Post what happens to issues in a chat, or send it to another service.",
  "webhooks.adminsOnly": "Only owners and admins can see and change webhooks.",
  "webhooks.add": "Add webhook",
  "webhooks.list": "Webhooks of this workspace",
  "webhooks.empty":
    "No webhooks yet. Add one to hear of new and finished issues in your chat.",
  "webhooks.loading": "Loading…",
  "webhooks.loadFailed": "Couldn't load the webhooks.",
  "webhooks.retry": "Try again",
  "webhooks.noKey":
    "This server can't keep webhooks yet: it has no key to encrypt their addresses with. Whoever runs it has to set ISSUEYARD_TOKEN_KEY or PH_WORKFLOWS_SECRETS_MASTER_KEY.",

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
    "It worked for {name}, who isn't an owner or admin any more. Take it over, and it sends what you can open.",
  "webhooks.stopped.address":
    "Its address can't be read any more, because the server's key changed. Enter it again.",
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
    "Nothing is sent to {host} any more. Its deliveries are deleted too.",
  "webhooks.remove.confirm": "Remove webhook",

  "webhooks.dialog.add": "Add webhook",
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
} as const;
