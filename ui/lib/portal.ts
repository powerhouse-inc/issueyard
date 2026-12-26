// Where menus, dialogs, tooltips and drag previews render. In our own Connect
// that is <body>. In a Connect that loads the package it is a box of ours at
// the end of <body>: the package's classes apply only inside `.iy-app`
// (scripts/package-style.ts).
import { isEmbedded } from "./mount.js";

let box: HTMLElement | undefined;

/** The `container` for a Radix portal; undefined means <body>. */
export function portalContainer(): HTMLElement | undefined {
  if (!isEmbedded()) return undefined;
  if (!box?.isConnected) {
    box = document.createElement("div");
    box.className = "iy-app";
    document.body.append(box);
  }
  return box;
}
