import type { Game } from "../game";
import type { Replay } from "../replay";
import { playReplay } from "../replay";
import { stateHash } from "./scenario";

export function replayScenario(create: (seed: string) => Game, replay: Replay) {
  const game = create(replay.seed);
  playReplay(game, replay);
  return { state: game.state, hash: stateHash(game.state) };
}
