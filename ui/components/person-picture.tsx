/** People's pictures: the ones they have at Renown, as Power Chat and Connect show them. */
import { useRenown, useRenownUrl } from "@powerhousedao/reactor-browser";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { type Pictures, picturesAt } from "../lib/pictures.js";
import { cn } from "../lib/utils.js";
import { Identicon } from "./identicon.js";

const PicturesContext = createContext<Pictures | null>(null);
const ADDRESS = /^0x[0-9a-f]{40}$/;

/** Gives the pictures of the Renown this Connect uses to everything in it. */
export function PicturesProvider(props: { children: ReactNode }) {
  const renown = useRenown();
  const configured = useRenownUrl();
  const base =
    (renown && typeof renown === "object" ? renown.baseUrl : undefined) ??
    configured;
  const pictures = useMemo(() => (base ? picturesAt(base) : null), [base]);
  // Somebody who comes back may have changed theirs in the meantime.
  useEffect(() => {
    const seen = () => {
      if (document.visibilityState === "visible") pictures?.refresh();
    };
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, [pictures]);
  return (
    <PicturesContext.Provider value={pictures}>
      {props.children}
    </PicturesContext.Provider>
  );
}

const nothing = () => undefined;

/** Somebody's picture at Renown, once it has loaded. */
function usePicture(address: string): string | null | undefined {
  const pictures = useContext(PicturesContext);
  const watched = pictures && ADDRESS.test(address) ? pictures : null;
  return useSyncExternalStore(
    useMemo(
      () => (changed: () => void) =>
        watched ? watched.watch(address, changed) : nothing,
      [watched, address],
    ),
    () => watched?.of(address),
  );
}

/**
 * A person's picture: theirs at Renown, else the one in their profile here,
 * else drawn from their address. `seed` is the address, or any stable id.
 */
export function PersonPicture(props: {
  seed: string;
  size?: number;
  className?: string;
  /** The one in their profile here. */
  picture?: string | null;
}) {
  const { size = 24, className } = props;
  const url = usePicture(props.seed.toLowerCase()) ?? props.picture;
  const [broken, setBroken] = useState<string>();
  if (!url || url === broken)
    return <Identicon seed={props.seed} size={size} className={className} />;
  return (
    <img
      src={url}
      alt=""
      aria-hidden
      width={size}
      height={size}
      referrerPolicy="no-referrer"
      draggable={false}
      onError={() => setBroken(url)}
      className={cn("shrink-0 rounded-full object-cover", className)}
      style={{ width: size, height: size }}
    />
  );
}
