import {
  createBrowserHistory,
  type RouterHistory,
} from "@tanstack/react-router";
import { restoreAskedPage } from "./asked-page.js";

/** The app's place in the browser's history: what follows the `#`. */
export function hashHistory() {
  restoreAskedPage();
  const { location, history } = window;
  // A link to another page of the drive, or an edited address, makes an entry
  // without the state both routers keep in each, and they fail on it. This
  // runs before their own listeners and gives it one.
  let index = 0;
  const adopt = () => {
    const state = history.state as { __TSR_index?: number } | null;
    if (typeof state?.__TSR_index === "number") index = state.__TSR_index;
    else
      History.prototype.replaceState.call(
        history,
        { ...state, __TSR_index: index + 1, key: crypto.randomUUID() },
        "",
      );
  };
  window.addEventListener("popstate", adopt, { capture: true });
  let page = location.pathname;
  const hash: RouterHistory = createBrowserHistory({
    parseLocation: () => {
      // Connect moves to another drive before it takes the app down. The app
      // then stays where it was: read as its own, the other address would be
      // the app's start page, whose redirect writes the app's `#` over it.
      const left =
        location.pathname !== page && !location.hash.startsWith("#/");
      if (!left) page = location.pathname;
      const href = left ? hash.location.href : location.hash.slice(1) || "/";
      const { pathname, search, hash: anchor } = new URL(href, location.origin);
      return {
        href,
        pathname,
        search,
        hash: anchor,
        state: history.state as never,
      };
    },
    createHref: (href: string) =>
      `${location.pathname}${location.search}#${href}`,
  });
  const { destroy } = hash;
  hash.destroy = () => {
    window.removeEventListener("popstate", adopt, { capture: true });
    destroy();
  };
  return hash;
}
