/** What a player plays: a film while it loads, and anything else once it is here. */
import { useDefaultDrivesUrl } from "@powerhousedao/reactor-browser";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { switchboardOrigin } from "../../lib/use-index-api.js";
import { hasFile } from "../files.js";
import { kindOfAttachment, type ShownAttachment } from "./attachment.js";
import { heldOf } from "./bytes.js";
import { filmAddress, isFilmThere } from "./film.js";
import { useAddress, type Address } from "./use-file.js";

/** An address that fails so soon after the last one won't do; all of the film may. */
const SOON_MS = 60_000;
/** `MediaError.MEDIA_ERR_NETWORK` */
const NETWORK = 2;

export type Playable = Address & {
  /** After the player failed: whether it goes on another way. */
  retry: (player: HTMLMediaElement) => Promise<boolean>;
  /** Puts a player where the one before failed. */
  resume: (player: HTMLMediaElement) => void;
};

export function usePlayable(
  documentId: string,
  attachment: ShownAttachment,
  near: boolean,
): Playable {
  const origin = switchboardOrigin(useDefaultDrivesUrl());
  const { ref } = attachment;
  const isFilm = kindOfAttachment(attachment) === "video";
  const film = useMemo(
    () => (isFilm && origin ? { origin, documentId, ref } : null),
    [isFilm, origin, documentId, ref],
  );
  const [got, setGot] = useState<{
    film: typeof film;
    address: string | null;
  }>();
  /** Unknown at first, and null where only all of it will do. */
  const address = !film ? null : got?.film === film ? got.address : undefined;
  const asks = near && address === undefined;
  useEffect(() => {
    if (!asks || !film) return;
    let live = true;
    const isHere = hasFile(film.ref) || heldOf(film.ref)?.is === "ready";
    void (isHere ? Promise.resolve(null) : filmAddress(film)).then(
      (address) => live && setGot({ film, address }),
    );
    return () => {
      live = false;
    };
  }, [asks, film]);
  const whole = useAddress(documentId, attachment, near && address === null);

  const from = useRef(0);
  const renewed = useRef(0);
  const retry = useCallback(
    async (player: HTMLMediaElement) => {
      if (!film || !address) return false;
      const { currentTime, error } = player;
      // It is there and came through, so this browser can't play it.
      if (error?.code !== NETWORK && (await isFilmThere(address))) return false;
      const soon = Date.now() - renewed.current < SOON_MS;
      const next = soon ? null : await filmAddress(film, true);
      renewed.current = Date.now();
      from.current = currentTime;
      setGot({ film, address: next });
      return true;
    },
    [film, address],
  );
  const resume = useCallback((player: HTMLMediaElement) => {
    if (from.current) player.currentTime = from.current;
    from.current = 0;
  }, []);
  return {
    ...whole,
    ...(address && { url: address, error: undefined }),
    ...(asks && { bytes: { is: "loading", tries: 0 } }),
    retry,
    resume,
  };
}
