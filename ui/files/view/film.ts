/**
 * Where the browser's own player loads a film from, piece by piece, while it
 * plays. The player can't sign in, so the server gives an address for some
 * hours (`subgraphs/issueyard/films.ts`). Asked again meanwhile, it is the
 * same one, so that the browser finds what it has already loaded.
 */
import { ambientRenownTokenProvider } from "@powerhousedao/reactor-browser";
import { PACKAGE_API } from "../../../packages/agent-client/src/api-path.js";

export type Film = { origin: string; documentId: string; ref: string };

const FRESH_MS = 60 * 60_000;
const MOST = 200;
const films = new Map<
  string,
  { at: number; address: Promise<string | null> }
>();

async function ask({ origin, documentId, ref }: Film): Promise<string | null> {
  const token = await ambientRenownTokenProvider();
  const hash = ref.slice(ref.lastIndexOf(":") + 1);
  const response = await fetch(
    `${origin}${PACKAGE_API}/films/${encodeURIComponent(hash)}/pass?documentId=${encodeURIComponent(documentId)}`,
    {
      method: "POST",
      headers: token ? { authorization: `Bearer ${token}` } : {},
    },
  );
  if (!response.ok) return null;
  const { pass } = (await response.json()) as { pass?: string };
  return pass
    ? `${origin}${PACKAGE_API}/films/watch?pass=${encodeURIComponent(pass)}`
    : null;
}

/** Null where the server has none: then all of the film is loaded first. */
export function filmAddress(
  film: Film,
  /** The address before is over, as after some hours or a new start of the server. */
  anew = false,
): Promise<string | null> {
  const key = `${film.origin} ${film.documentId} ${film.ref}`;
  const known = films.get(key);
  if (known && !anew && Date.now() - known.at < FRESH_MS) return known.address;
  const entry = { at: Date.now(), address: ask(film).catch(() => null) };
  films.delete(key);
  films.set(key, entry);
  void entry.address.then((address) => {
    if (!address && films.get(key) === entry) films.delete(key);
  });
  const [oldest] = films.keys();
  if (films.size > MOST) films.delete(oldest);
  return entry.address;
}

/** Whether a player gets anything there, asking as it does. */
export async function isFilmThere(address: string): Promise<boolean> {
  try {
    const response = await fetch(address, {
      headers: { range: "bytes=0-0" },
      cache: "no-store",
    });
    await response.body?.cancel();
    return response.status === 206;
  } catch {
    return false;
  }
}

async function pieceOf(
  address: string,
  start: number,
  end: number,
  size: number,
  signal: AbortSignal,
): Promise<Blob> {
  const response = await fetch(address, {
    headers: { range: `bytes=${start}-${end - 1}` },
    cache: "no-store",
    signal,
  });
  const range = `bytes ${start}-${end - 1}/${size}`;
  if (
    response.status === 206 &&
    response.headers.get("content-range") === range
  )
    return response.blob();
  await response.body?.cancel();
  throw new Error(`The piece didn't come: ${response.status}`);
}

/** Reads a film in pieces; null where the server has no address for it. */
export async function piecesOf(film: Film, size: number, signal: AbortSignal) {
  let address = await filmAddress(film);
  if (!address) return null;
  return async (start: number, end: number): Promise<Blob> => {
    try {
      return await pieceOf(address!, start, end, size, signal);
    } catch (error) {
      signal.throwIfAborted();
      address = await filmAddress(film, true);
      if (!address) throw error;
      return pieceOf(address, start, end, size, signal);
    }
  };
}
