type Player = Pick<HTMLMediaElement, "pause" | "paused">;
let current: Player | undefined;

let request = 0;

/** A slow download mustn't take over from something chosen later. */
export function requestPlay() {
  const turn = ++request;
  return () => turn === request;
}

/** A late play event can arrive after a pause. */
export function playing(player: Player) {
  if (player.paused || current === player) return;
  ++request;
  current?.pause();
  current = player;
}

export function stopped(player: Player) {
  if (current === player && player.paused) current = undefined;
}
