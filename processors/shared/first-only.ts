import type { OperationWithContext } from "document-model";

/** Enough for the drives whose processors are behind the first one's. */
const KEPT = 5_000;

/** How long one that hangs holds up the others. */
export const TURN_MS = 60_000;

const keyOf = ({ context, operation }: OperationWithContext) =>
  `${context.ordinal}/${context.documentId}/${context.scope}/${operation.index}/${operation.id}`;

/**
 * One of a processor for all drives of the Switchboard.
 *
 * The host gives every change to an instance for each drive, whichever app's
 * drive it is. Issueyard's instances share their tables, so the first one to
 * get a change does the work, and there is nothing left for the others. The
 * tables still decide after a restart, when this has forgotten everything.
 */
export class FirstOnly {
  /** Each with its place in the order of all changes. */
  private done = new Map<string, number>();
  private turn: Promise<void> = Promise.resolve();

  /**
   * Gives `work` what no instance has done yet. It says what it could not do:
   * the next instance tries that again. One batch after the other, or a drive
   * that is ahead would write a change before the ones that came earlier.
   */
  run(
    operations: readonly OperationWithContext[],
    work: (
      fresh: OperationWithContext[],
    ) => Promise<readonly OperationWithContext[]>,
  ): Promise<void> {
    const mine = this.turn.then(async () => {
      const { done } = this;
      const isNew = (entry: OperationWithContext) => !done.has(keyOf(entry));
      // After a restart the drives go on from different places. What follows a
      // change that comes late is done again after it, or a member who was
      // added and then removed would be one again.
      const first = Math.min(
        ...operations.filter(isNew).map(({ context }) => context.ordinal),
      );
      for (const [key, ordinal] of done) if (ordinal > first) done.delete(key);
      const fresh = operations.filter(isNew);
      if (fresh.length === 0) return;
      const failed = new Set(await work(fresh));
      for (const entry of fresh)
        if (!failed.has(entry)) done.set(keyOf(entry), entry.context.ordinal);
      for (const key of done.keys()) {
        if (done.size <= KEPT) break;
        done.delete(key);
      }
    });
    this.turn = settled(mine);
    return mine;
  }

  /** The tables were emptied: all that comes is new to them, and what is under way was for the old ones. */
  forget(): void {
    this.done = new Map();
  }
}

/** When `work` is over, however it ended, or has taken too long. */
function settled(work: Promise<void>): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, TURN_MS);
    (timer as { unref?: () => void }).unref?.();
    const over = () => {
      clearTimeout(timer);
      resolve();
    };
    work.then(over, over);
  });
}
