type Answer = { data?: unknown; errors?: unknown[] };

/** What the Switchboard answered to a request that failed, if it did. */
export const answerOf = (error: unknown): Answer | undefined =>
  (error as { response?: Answer } | null | undefined)?.response;

/**
 * Whether a request got no answer from the Switchboard: no connection, no
 * answer in time, or a page of the proxy before it while it restarts. A
 * Switchboard that says no has answered.
 */
export function isUnreachable(error: unknown): boolean {
  const answer = answerOf(error);
  if (answer) return !answer.errors?.length;
  if (!(error instanceof Error)) return false;
  return (
    error.name === "TimeoutError" ||
    (error instanceof TypeError &&
      /fetch|network|load failed|connection/i.test(error.message))
  );
}
