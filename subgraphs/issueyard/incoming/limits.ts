/** What keeps strangers from filling the server, in memory: a restart begins anew. */

/** Bytes of one delivery. */
export const MOST_BYTES = 256 * 1024;
/** How long its text may take to arrive. */
export const BODY_MS = 10_000;
/** Things a minute for one webhook. */
export const A_MINUTE = 60;
/** Things a day for one webhook, so that a leaked address can't fill a project. */
export const A_DAY = 2_000;
/** Requests a minute to one webhook, whether they are taken or not. */
export const TRIES_A_MINUTE = 300;
/** Requests a minute from one sender to addresses that aren't known to be right. */
export const SENDER_A_MINUTE = 120;
/** Deliveries at the same time, on all of the server and for one webhook. */
export const MOST_OPEN = 20;
export const MOST_OPEN_EACH = 5;

/** So many senders are told apart; the others share one count. */
const MOST_SENDERS = 10_000;

const MINUTE_MS = 60_000;
export const DAY_MS = 24 * 60 * MINUTE_MS;

/** Counts by name within the running minute, or another stretch of time. */
export class Pace {
  private readonly most: number;
  private readonly stretch: number;
  private readonly counts = new Map<string, number>();
  private running = 0;

  constructor(most: number, stretch = MINUTE_MS) {
    this.most = most;
    this.stretch = stretch;
  }

  /** Whether `count` more are within the limit; they count only then. */
  take(name: string, count = 1, now = Date.now()): boolean {
    const running = Math.floor(now / this.stretch);
    if (running !== this.running) {
      this.running = running;
      this.counts.clear();
    }
    const known =
      this.counts.has(name) || this.counts.size < MOST_SENDERS ? name : "";
    const next = (this.counts.get(known) ?? 0) + count;
    if (next > this.most) return false;
    this.counts.set(known, next);
    return true;
  }
}

/** Places for what is being worked on. */
export class Places {
  private readonly open = new Map<string, number>();
  private all = 0;

  /** A place, to be given back; undefined when there is none. */
  take(name: string): (() => void) | undefined {
    const held = this.open.get(name) ?? 0;
    if (this.all >= MOST_OPEN || held >= MOST_OPEN_EACH) return undefined;
    this.all += 1;
    this.open.set(name, held + 1);
    return () => {
      this.all -= 1;
      const left = this.open.get(name)! - 1;
      if (left > 0) this.open.set(name, left);
      else this.open.delete(name);
    };
  }
}

/** One after the other by name, so that two with one id never cross. */
export class Lines {
  private readonly last = new Map<string, Promise<unknown>>();

  async run<T>(name: string, work: () => Promise<T>): Promise<T> {
    const before = this.last.get(name) ?? Promise.resolve();
    const mine = before.then(work, work);
    const quiet = mine.catch(() => undefined);
    this.last.set(name, quiet);
    try {
      return await mine;
    } finally {
      if (this.last.get(name) === quiet) this.last.delete(name);
    }
  }
}
