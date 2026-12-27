/**
 * The address that others post to: `hooks/<secret>` under the package's API
 * (18 "What a webhook takes"). It is open to the internet, so nothing here
 * trusts anything, the order of the checks is the point, and no error may
 * leave this file: the platform would log it with the address in it.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import {
  addArrival,
  incomingAt,
  kindOf,
  logWebhooks,
  takesDeliveries,
  urlOf,
  webhookDb,
  type Incoming,
} from "../../../processors/webhooks/index.js";
import { Refusal } from "../bots/agreement.js";
import { numbered } from "../bots/changes.js";
import { afresh } from "../bots/yard.js";
import { CarryOut, yardFor, type Outcome, type World } from "./carry-out.js";
import {
  A_DAY,
  A_MINUTE,
  BODY_MS,
  DAY_MS,
  Lines,
  MOST_BYTES,
  Pace,
  Places,
  SENDER_A_MINUTE,
  TRIES_A_MINUTE,
} from "./limits.js";
import { read, Unreadable } from "./read.js";

/** An answer that isn't about an issue. */
class Refused extends Error {
  readonly status: number;
  readonly headers: Record<string, string>;
  /** Written down in the webhook's deliveries, in these words. */
  readonly isNoted: boolean;
  constructor(
    status: number,
    message: string,
    options: { headers?: Record<string, string>; isNoted?: boolean } = {},
  ) {
    super(message);
    this.status = status;
    this.headers = options.headers ?? {};
    this.isNoted = options.isNoted ?? true;
  }
}

const LATER = { "retry-after": "60" };
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

const header = (req: IncomingMessage, name: string): string => {
  const value = req.headers[name];
  return (Array.isArray(value) ? value[0] : value) ?? "";
};

const isLocal = (address: string) =>
  /^(?:::ffff:)?(?:127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)|^(?:::1$|f[cd]|fe[89ab])/i.test(
    address,
  );

/**
 * Who sends it, for the limit. Behind a proxy that is the last address it
 * wrote down: those before it are what the sender claims.
 */
export function senderOf(req: IncomingMessage): string {
  const direct = req.socket.remoteAddress ?? "";
  const last = header(req, "x-forwarded-for").split(",").at(-1)!.trim();
  return isLocal(direct) && isIP(last) ? last : direct;
}

/** The whole body, unless it is too much or takes too long. */
function bodyOf(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const tooMuch = () =>
      new Refused(413, `A delivery has up to ${MOST_BYTES / 1024} KB.`);
    if (Number(header(req, "content-length")) > MOST_BYTES) {
      reject(tooMuch());
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    const end = (error?: Refused) => {
      clearTimeout(timer);
      req.off("data", onData).off("end", onEnd).off("close", onClose);
      if (error) reject(error);
      else resolve(Buffer.concat(chunks));
    };
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size > MOST_BYTES) {
        req.pause();
        end(tooMuch());
      } else chunks.push(chunk);
    };
    const onEnd = () => end();
    const onClose = () =>
      end(new Refused(400, "It broke off.", { isNoted: false }));
    const timer = setTimeout(
      () => end(new Refused(408, "It took too long to arrive.")),
      BODY_MS,
    );
    req.on("data", onData).on("end", onEnd).on("close", onClose);
    req.on("error", onClose);
  });
}

/** HMAC-SHA256 of the body in hex, as GitHub signs; with or without its `sha256=`. */
function isSigned(body: Buffer, secret: string, given: string): boolean {
  const wanted = createHmac("sha256", secret).update(body).digest();
  const hex = given.trim().replace(/^sha256=/i, "");
  return (
    /^[0-9a-f]{64}$/i.test(hex) &&
    timingSafeEqual(Buffer.from(hex, "hex"), wanted)
  );
}

function answer(
  res: ServerResponse,
  status: number,
  body: object,
  headers: Record<string, string> = {},
): void {
  if (res.headersSent || res.destroyed) return;
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    // What is left of a refused body isn't worth reading.
    ...(status >= 400 && { connection: "close" }),
    ...headers,
  });
  res.end(`${JSON.stringify(body)}\n`);
}

const NOT_HERE = "There is no webhook at this address.";

export class IncomingRoute {
  /** What asks and writes in the name of `address`. */
  private readonly worldFor: (address: string) => Omit<World, "signal">;
  private readonly senders = new Pace(SENDER_A_MINUTE);
  private readonly tries = new Pace(TRIES_A_MINUTE);
  private readonly hooks = new Pace(A_MINUTE);
  private readonly days = new Pace(A_DAY, DAY_MS);
  /**
   * Digests of addresses that were right last time. Who knows one isn't held
   * up by others who seem to come from the same place, as everybody does
   * behind two proxies.
   */
  private readonly right = new Set<string>();
  private readonly places = new Places();
  private readonly lines = new Lines();

  constructor(worldFor: (address: string) => Omit<World, "signal">) {
    this.worldFor = worldFor;
  }

  async handle(
    req: IncomingMessage,
    res: ServerResponse,
    token: string,
  ): Promise<void> {
    let hook: Incoming | undefined;
    let give: (() => void) | undefined;
    try {
      const digest = createHash("sha256").update(token).digest("hex");
      if (!this.right.has(digest) && !this.senders.take(senderOf(req)))
        throw new Refused(429, "Too many deliveries. Try again in a minute.", {
          headers: LATER,
        });
      if (!takesDeliveries())
        throw new Refused(503, "The server is just starting.", {
          headers: { "retry-after": "10" },
        });
      hook = TOKEN.test(token) ? await incomingAt(token) : undefined;
      if (!hook) {
        this.right.delete(digest);
        throw new Refused(404, NOT_HERE);
      }
      this.right.add(digest);
      if (!this.tries.take(hook.row.id))
        throw new Refused(429, "Too many deliveries. Try again in a minute.", {
          headers: LATER,
          isNoted: false,
        });
      give = this.places.take(hook.row.id);
      if (!give)
        throw new Refused(429, "Too many deliveries at the same time.", {
          headers: { "retry-after": "5" },
          isNoted: false,
        });
      answer(res, 200, await this.taken(hook, req, res));
    } catch (error) {
      await this.refused(res, hook, error);
    } finally {
      give?.();
    }
  }

  private async taken(
    hook: Incoming,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<object> {
    const { row } = hook;
    if (header(req, "x-issueyard-delivery"))
      throw new Refused(
        422,
        "This is Issueyard's own news. It would go round in circles.",
      );
    if (hook.closed)
      throw new Refused(
        403,
        hook.closed === "PAUSED"
          ? "This webhook is paused."
          : "This webhook is stopped. Its page in Issueyard says why.",
      );
    const body = await bodyOf(req);
    if (
      hook.secret !== null &&
      !isSigned(body, hook.secret, header(req, "x-hub-signature-256"))
    )
      throw new Refused(
        401,
        "The signature in X-Hub-Signature-256 is missing or wrong.",
      );
    const tooMany = () =>
      new Refused(429, `This webhook takes ${A_MINUTE} a minute.`, {
        headers: LATER,
      });
    if (!this.hooks.take(row.id)) throw tooMany();
    const text = body.toString("utf8");
    const items = read(text, header(req, "content-type"));
    if (items.length > 1 && !this.hooks.take(row.id, items.length - 1))
      throw tooMany();
    if (!this.days.take(row.id, items.length))
      throw new Refused(429, `This webhook takes ${A_DAY} a day.`, {
        headers: { "retry-after": "3600" },
      });

    const gone = new AbortController();
    res.once("close", () => gone.abort());
    const world = { ...this.worldFor(row.made_by), signal: gone.signal };
    const outcomes: Outcome[] = [];
    const yarded = await this.lines.run(row.id, async () => {
      const found = await yardFor(hook, world);
      const carry = new CarryOut(hook, world, text, found);
      for (const item of items) {
        const outcome = await carry.item(item);
        outcomes.push(outcome);
        await addArrival(
          webhookDb(),
          row,
          {
            result: outcome.result,
            reason: outcome.note,
            issueId: outcome.issueId,
          },
          new Date(),
        );
      }
      return found;
    });
    const [only] = outcomes;
    if (outcomes.length === 1 && only.result === "REFUSED")
      throw new Refused(422, only.note ?? "", { isNoted: false });

    const ids = outcomes.flatMap(({ issueId }) => (issueId ? [issueId] : []));
    const ctx = afresh(yarded.ctx);
    const issues = await numbered(ctx, yarded.yard, [...new Set(ids)]);
    const results = await Promise.all(
      outcomes.map(async ({ result, issueId, note }) => {
        const issue = issues.find(({ id }) => id === issueId);
        const number = issue?.state.number ?? null;
        return {
          result: result.toLowerCase(),
          ...(issue && {
            issue: {
              id: issue.id,
              key: number === null ? null : issue.key,
              number,
              url:
                number === null
                  ? null
                  : await urlOf(row.workspace_id, issue.key),
            },
          }),
          ...(note && { note }),
        };
      }),
    );
    return results.length === 1 ? results[0] : { results };
  }

  private async refused(
    res: ServerResponse,
    hook: Incoming | undefined,
    error: unknown,
  ): Promise<void> {
    const isKnown =
      error instanceof Refused ||
      error instanceof Unreadable ||
      error instanceof Refusal;
    const reason = isKnown
      ? error.message
      : "Issueyard's server couldn't write it. Try again.";
    if (!isKnown)
      logWebhooks(
        "incoming_failed",
        { webhookId: hook?.row.id ?? null, error: kindOf(error) },
        "warn",
      );
    answer(
      res,
      error instanceof Refused || error instanceof Unreadable
        ? error.status
        : error instanceof Refusal
          ? 422
          : 500,
      { error: reason },
      error instanceof Refused ? error.headers : {},
    );
    if (!hook || (error instanceof Refused && !error.isNoted)) return;
    try {
      await addArrival(
        webhookDb(),
        hook.row,
        { result: "REFUSED", reason, issueId: null },
        new Date(),
      );
    } catch (failure) {
      logWebhooks(
        "incoming_not_noted",
        { webhookId: hook.row.id, error: kindOf(failure) },
        "warn",
      );
    }
  }
}
