import type { Command } from "./commands/command";
import type { Game } from "./game";

export interface Replay {
  readonly version: 1;
  readonly seed: string;
  readonly commands: readonly Command[];
}

export function playReplay(game: Game, replay: Replay): void {
  for (const [index, command] of replay.commands.entries()) {
    const result = game.execute(command);
    if (!result.ok) {
      throw new Error(`Replay command ${index + 1} rejected (${result.reason}).`);
    }
  }
}
