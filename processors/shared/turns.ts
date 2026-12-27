/** The last one to wait for, by the tables it sets up. */
const last = new Map<string, Promise<void>>();

/**
 * Sets up the tables of a namespace, one drive after the other. Drives made
 * at the same moment would otherwise create the same table twice, which
 * PostgreSQL refuses even with `if not exists`, and the drive that lost goes
 * without that processor until the server restarts.
 */
export function inTurn(
  namespace: string,
  setUp: () => Promise<void>,
): Promise<void> {
  const turn = (last.get(namespace) ?? Promise.resolve()).then(setUp, setUp);
  last.set(namespace, turn);
  return turn;
}
