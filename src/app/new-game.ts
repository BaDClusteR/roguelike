import { depot, depotContent } from "../content/depot";
import { depotWorld } from "../content/world";
import type { CreateGameOptions } from "../sim/game";
import { createGame } from "../sim/game";
import { buildStart } from "../sim/world/build-location";

export function createDepotGame(
  seed = "depot",
  options: Pick<CreateGameOptions, "profiler" | "debug" | "allowDevCommands"> = {},
) {
  return createGame({
    ...options,
    content: depotContent,
    seed,
    start: buildStart(depot),
    world: depotWorld,
  });
}
