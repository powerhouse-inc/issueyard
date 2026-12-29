/**
 * Films that play while they load. A browser's own player gets a film piece by
 * piece, but it can't sign in. So whoever may read the document that holds a
 * film gets a pass for that one film, for some hours, which goes in its
 * address (14 §8).
 *
 * A pass only says who asked for what. The Switchboard decides again for that
 * person at every piece, as at every other read of an attachment: once they
 * may no longer read the document, the pass opens nothing.
 */
import type {
  RouteUser,
  ScopedRouteHandle,
  Subgraph,
} from "@powerhousedao/reactor-api";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export type Viewing = {
  documentId: string;
  /** Of the film's bytes. */
  hash: string;
  user: RouteUser | undefined;
};

/** Longer than any film on an issue, with a long break in it. */
export const PASS_MS = 6 * 60 * 60_000;

const CIPHER = "aes-256-gcm";
const TAG = { authTagLength: 16 };
/** New with every start; the app then asks for another pass. */
const key = randomBytes(32);

/** Sealed, not only signed: whoever learns a hash may use it for good (14 §8). */
export function passFor(viewing: Viewing, now = Date.now()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(CIPHER, key, iv, TAG);
  const text = JSON.stringify({ ...viewing, until: now + PASS_MS });
  const sealed = [cipher.update(text, "utf8"), cipher.final()];
  return Buffer.concat([iv, cipher.getAuthTag(), ...sealed]).toString(
    "base64url",
  );
}

/** What a pass is for; null for one that is over, or that nobody here gave. */
export function viewingOf(pass: string, now = Date.now()): Viewing | null {
  const bytes = Buffer.from(pass, "base64url");
  try {
    const open = createDecipheriv(CIPHER, key, bytes.subarray(0, 12), TAG);
    open.setAuthTag(bytes.subarray(12, 28));
    const text = Buffer.concat([open.update(bytes.subarray(28)), open.final()]);
    const { until, ...viewing } = JSON.parse(text.toString()) as Viewing & {
      until: number;
    };
    return now < until ? viewing : null;
  } catch {
    return null;
  }
}

/** What a player gets, and nothing that could run as a page. */
const FILM = /^video\/(mp4|webm|ogg|quicktime|x-matroska|x-m4v)$/;

/** A single inclusive range, including open ends and suffixes; null for none. */
export function byteRange(range: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
  if (!match || !size) return null;
  const [, first, last] = match;
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

/** The Switchboard only hands out a file from its beginning. */
function sliceStream(
  body: ReadableStream<Uint8Array>,
  start: number,
  stop: number,
) {
  const reader = body.getReader();
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (offset < stop) {
        const { value, done } = await reader.read();
        if (done) return controller.close();
        const before = offset;
        offset += value.length;
        if (offset <= start) continue;
        controller.enqueue(
          value.subarray(Math.max(0, start - before), stop - before),
        );
        if (offset >= stop) {
          controller.close();
          await reader.cancel();
        }
        return;
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
}

/** What the Switchboard throws for whoever may not read a file, or when it has none. */
const REFUSALS = new Set([
  "AttachmentNotFound",
  "AttachmentPending",
  // It asks for a sign-in.
  "GraphQLError",
]);

type Host = Pick<Subgraph, "attachmentsFor" | "http">;
type Context = Parameters<Host["attachmentsFor"]>[0];

/**
 * A film as this person may read it, by the Switchboard's own decision: they
 * may read the document, and it holds this file. Null for everything else.
 */
async function filmFor(host: Host, { documentId, hash, user }: Viewing) {
  try {
    const { header, body } = await host
      .attachmentsFor({ user } as Context)
      .download({ documentId, ref: `attachment://v1:${hash}` });
    const type = header.mimeType.toLowerCase().split(";")[0].trim();
    if (FILM.test(type)) return { type, size: header.sizeBytes, body };
    await body.cancel();
  } catch (error) {
    // Only its name, as the text can hold the hash.
    const { name } = error as Error;
    if (!REFUSALS.has(name))
      console.warn(`[issueyard] a film couldn't be read: ${name}`);
  }
  return null;
}

/** Every refusal looks like a missing file, so none reveals that there is one. */
const missing = () =>
  Response.json({ error: "No such film." }, { status: 404 });

async function serve(host: Host, request: Request): Promise<Response> {
  const pass = new URL(request.url).searchParams.get("pass") ?? "";
  const viewing = viewingOf(pass);
  const film = viewing && (await filmFor(host, viewing));
  if (!film) return missing();
  const { type, size, body } = film;
  const headers = {
    "content-type": type,
    "content-disposition": "inline",
    "accept-ranges": "bytes",
    // The bytes behind a hash never change; the reader may.
    "cache-control": "private, max-age=86400, immutable",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox",
    "cross-origin-resource-policy": "cross-origin",
    "referrer-policy": "no-referrer",
    "access-control-expose-headers": "Content-Range, Accept-Ranges",
  };
  const range = request.headers.get("range");
  if (!range || !/^bytes=/i.test(range))
    return new Response(body, {
      headers: { ...headers, "content-length": String(size) },
    });
  const part = byteRange(range, size);
  if (!part) {
    await body.cancel();
    return new Response(null, {
      status: 416,
      headers: { ...headers, "content-range": `bytes */${size}` },
    });
  }
  const { start, end } = part;
  return new Response(sliceStream(body, start, end + 1), {
    status: 206,
    headers: {
      ...headers,
      "content-range": `bytes ${start}-${end}/${size}`,
      "content-length": String(end - start + 1),
    },
  });
}

/**
 * `POST films/<hash>/pass?documentId=…` with the reader's sign-in, and
 * `GET films/watch?pass=…` for the player.
 */
export function showFilms(host: Host): ScopedRouteHandle[] {
  return [
    host.http.post(
      "films/:hash/pass",
      { auth: "renown-optional", body: "none" },
      async (request, { params, user }) => {
        const documentId = new URL(request.url).searchParams.get("documentId");
        if (!documentId) return missing();
        const viewing = { documentId, hash: params.hash, user };
        const film = await filmFor(host, viewing);
        if (!film) return missing();
        await film.body.cancel();
        return Response.json(
          { pass: passFor(viewing) },
          { headers: { "cache-control": "no-store" } },
        );
      },
    ),
    // Public, as a player can't sign in: the pass says who watches.
    host.http.get("films/watch", { auth: "public", body: "none" }, (request) =>
      serve(host, request),
    ),
  ];
}
