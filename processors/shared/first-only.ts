import type { OperationWithContext } from "document-model";

/** Enough for the drives whose processors are behind the first one's. */
const KEPT = 5_000;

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
  private readonly done = new Set<string>();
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
      const fresh = operations.filter((entry) => !this.done.has(keyOf(entry)));
      if (fresh.length === 0) return;
      const failed = new Set(await work(fresh));
      for (const entry of fresh)
        if (!failed.has(entry)) this.done.add(keyOf(entry));
      for (const key of this.done) {
        if (this.done.size <= KEPT) break;
        this.done.delete(key);
      }
    });
    this.turn = mine.catch(() => undefined);
    return mine;
  }

  /** The tables were emptied: all that comes is new to them. */
  forget(): void {
    this.done.clear();
  }
}
