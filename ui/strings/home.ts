// Strings of the home Switchboard settings screens (owner: lane L4). A key lives in one area file only (areas.test.ts).
export const homeStrings = {
  "home.title": "Home",
  "home.description":
    "The home server keeps your account: your workspaces, devices and preferences.",
  "home.thisDeviceOnly": "This device only",
  "home.copy": "Copy home address",
  "home.change": "Change home",
  "home.change.title": "Change home",
  "home.change.body":
    "Your account, preferences and workspace list move to the new home. Your workspaces stay where they are.",
  "home.change.url": "Home server URL",
  "home.change.urlHint": "A home server is one you or your team run.",
  "home.change.invalidUrl": "Use an https address, or one on this device.",
  "home.change.submit": "Change home",
  "home.change.working": "Moving your account…",
  "home.change.cancel": "Cancel",
  "home.change.tooOld":
    "That home server needs Issueyard {minimum} or later. Update this app first.",
  "home.change.notAllowed":
    "That home server doesn't accept new accounts. Ask whoever looks after it to add your address.",
  "home.change.done": "Your home is now {domain}.",
  "home.change.oldUnreachable":
    "We couldn't reach the old home, so your other devices don't know about the new one yet. Point each of them at it below.",
  "home.change.ownersUnreached":
    "We couldn't reach {hosts}. Your workspace list is checked again the next time Issueyard starts.",
  "home.pointHere.title": "Use a different home server on this device",
  "home.pointHere.body":
    "For a device whose old home server is gone. Reload Issueyard afterwards.",
  "home.pointHere.submit": "Use this home",
  "home.pointHere.done": "Reload Issueyard to use {domain}.",
} as const;
