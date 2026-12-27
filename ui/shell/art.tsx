// The artwork of 12 §4.6: spot illustrations for empty, failure and
// not-found states, and the wallpaper of the first-run, invite, 404 and About
// screens. Every image is decorative; the text beside it says what it means.
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { cn } from "../lib/utils.js";

/**
 * Fetched when it is shown: the package's bundle has every image as text, which
 * was half of what opening Issueyard loaded.
 */
type Load = () => Promise<{ default: string }>;
type Themed = { light: Load; dark: Load };

const SPOTS = {
  start: {
    light: () => import("../assets/art/spot-start-light.webp"),
    dark: () => import("../assets/art/spot-start-dark.webp"),
  },
  done: {
    light: () => import("../assets/art/spot-done-light.webp"),
    dark: () => import("../assets/art/spot-done-dark.webp"),
  },
  cycles: {
    light: () => import("../assets/art/spot-cycles-light.webp"),
    dark: () => import("../assets/art/spot-cycles-dark.webp"),
  },
  initiatives: {
    light: () => import("../assets/art/spot-initiatives-light.webp"),
    dark: () => import("../assets/art/spot-initiatives-dark.webp"),
  },
  rest: {
    light: () => import("../assets/art/spot-rest-light.webp"),
    dark: () => import("../assets/art/spot-rest-dark.webp"),
  },
  search: {
    light: () => import("../assets/art/spot-search-light.webp"),
    dark: () => import("../assets/art/spot-search-dark.webp"),
  },
  lost: {
    light: () => import("../assets/art/spot-lost-light.webp"),
    dark: () => import("../assets/art/spot-lost-dark.webp"),
  },
  empty: {
    light: () => import("../assets/art/spot-empty-light.webp"),
    dark: () => import("../assets/art/spot-empty-dark.webp"),
  },
  offline: {
    light: () => import("../assets/art/spot-offline-light.webp"),
    dark: () => import("../assets/art/spot-offline-dark.webp"),
  },
  locked: {
    light: () => import("../assets/art/spot-locked-light.webp"),
    dark: () => import("../assets/art/spot-locked-dark.webp"),
  },
  error: {
    light: () => import("../assets/art/spot-error-light.webp"),
    dark: () => import("../assets/art/spot-error-dark.webp"),
  },
  mail: {
    light: () => import("../assets/art/spot-mail-light.webp"),
    dark: () => import("../assets/art/spot-mail-dark.webp"),
  },
} as const satisfies Record<string, Themed>;

const loaded = new Map<Load, string>();

/** The image's address; undefined until it is there, or when it can't be had. */
function useImage(load: Load): string | undefined {
  const [src, setSrc] = useState(() => loaded.get(load));
  useEffect(() => {
    let live = true;
    load().then(
      ({ default: address }) => {
        loaded.set(load, address);
        if (live) setSrc(address);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [load]);
  return src;
}

export type SpotName = keyof typeof SPOTS;

/** lg 168 px: a screen's own state. md 120 px: a card, panel or pane, and not found. sm 80 px: a widget, settings list or the palette. */
export type SpotSize = "lg" | "md" | "sm";

const SPOT_SIZE: Record<SpotSize, string> = {
  lg: "size-42",
  md: "size-30",
  sm: "size-20",
};

/** A spot illustration, transparent around its cobble patch. */
export function Spot(props: {
  name: SpotName;
  size: SpotSize;
  className?: string;
}) {
  const light = useImage(SPOTS[props.name].light);
  const dark = useImage(SPOTS[props.name].dark);
  const image = cn("shrink-0 select-none", SPOT_SIZE[props.size]);
  return (
    <span
      data-art={`spot-${props.name}`}
      className={cn("flex", props.className)}
    >
      <img
        src={light}
        alt=""
        aria-hidden
        loading="lazy"
        decoding="async"
        draggable={false}
        className={cn(image, "dark:hidden")}
      />
      <img
        src={dark}
        alt=""
        aria-hidden
        loading="lazy"
        decoding="async"
        draggable={false}
        className={cn(image, "hidden dark:block")}
      />
    </span>
  );
}

const WALLS: Record<"light" | "dark", { small: Load; large: Load }> = {
  light: {
    small: () => import("../assets/art/wall-light-1280.webp"),
    large: () => import("../assets/art/wall-light-2560.webp"),
  },
  dark: {
    small: () => import("../assets/art/wall-dark-1280.webp"),
    large: () => import("../assets/art/wall-dark-2560.webp"),
  },
};

const isDark = () => document.documentElement.classList.contains("dark");

function onThemeClass(change: () => void) {
  const observer = new MutationObserver(change);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });
  return () => observer.disconnect();
}

/**
 * The courtyard wallpaper, one image for the current theme so the first run
 * fetches one file. `className` places, sizes and fades it.
 */
export function Scenery(props: {
  className?: string;
  /** The image's displayed width, for `srcset`. */
  sizes?: string;
  /** The page's first image: eager, fetched first. */
  priority?: boolean;
}) {
  const wall =
    WALLS[
      useSyncExternalStore(onThemeClass, isDark, () => false) ? "dark" : "light"
    ];
  const small = useImage(wall.small);
  const large = useImage(wall.large);
  return (
    <img
      data-art="wall"
      src={small}
      srcSet={small && large && `${small} 1280w, ${large} 2560w`}
      sizes={props.sizes ?? "100vw"}
      alt=""
      aria-hidden
      loading={props.priority ? "eager" : "lazy"}
      fetchPriority={props.priority ? "high" : "auto"}
      decoding="async"
      draggable={false}
      className={cn(
        "pointer-events-none object-cover select-none",
        props.className,
      )}
    />
  );
}

/**
 * A full page without the shell (first run, invite) over the courtyard:
 * full-bleed from 700 px with the card left over the open sky from 900 px,
 * a band across the top below 700 px.
 */
export function SceneryPage(props: {
  banner?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="relative flex min-h-svh flex-col bg-background text-foreground">
      <Scenery
        priority
        className="absolute inset-x-0 top-0 h-[42svh] w-full [mask-image:linear-gradient(to_bottom,#000_50%,transparent)] min-[700px]:h-full min-[700px]:[mask-image:none]"
      />
      {props.banner && <div className="relative">{props.banner}</div>}
      <div className="relative flex flex-1 items-center justify-center px-4 pt-[28svh] pb-8 min-[700px]:p-8">
        <div data-slot="scenery-card" className="relative w-full max-w-md p-6">
          <div
            aria-hidden
            className="absolute inset-0 rounded-xl border bg-background/80 shadow-lg backdrop-blur-md"
          />
          <div className="relative">{props.children}</div>
        </div>
      </div>
    </main>
  );
}

/** The spot for a failure's catalog code (17 "Error catalog"). */
export function spotForError(code: string): SpotName {
  if (code === "NETWORK") return "offline";
  if (
    code === "DENIED" ||
    code === "UNAUTHENTICATED" ||
    code === "FORBIDDEN" ||
    code.endsWith("_NOT_ALLOWED")
  )
    return "locked";
  if (code === "NOT_FOUND" || code.endsWith("_NOT_FOUND")) return "lost";
  return "error";
}
