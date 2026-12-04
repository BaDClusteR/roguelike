import { cellIndex } from "../core/grid";
import { TICKS_PER_SECOND } from "../core/time";
import type { GameEvent } from "../events/event";
import type { Entity, GameView } from "../state/state";
import { powered } from "../world/facility";

export const GENERATOR_PERIOD = 12 * TICKS_PER_SECOND;

export function enterFacilityRoom(state: GameView, actor: Entity): GameEvent[] {
  const { core, location } = state;
  if (actor.id !== core.playerId || !actor.position || !location.facility) {
    return [];
  }
  const room =
    location.facility.rooms[
      location.facility.byCell[cellIndex(actor.position, location.width)]! - 1
    ];
  if (!room || room.visited) {
    return [];
  }
  room.visited = true;
  const textKey = room.remark;
  if (!textKey || Object.hasOwn(location.facility.spoken, textKey)) {
    return [];
  }
  location.facility.spoken[textKey] = true;
  return [{ type: "scriptMessage", actor: actor.id, at: core.time, textKey }];
}

export function runningGenerators(state: GameView): Entity[] {
  const { location, core } = state;
  return Object.values(location.entities).filter(
    (entity) =>
      !!entity.position && !!entity.controls && powered(location, entity.controls, core.world),
  );
}

export function generatorNoise(device: Entity, at: number): GameEvent {
  return {
    type: "noiseEmitted",
    actor: device.id,
    position: { ...device.position! },
    kind: "generator",
    loudness: 13,
    at,
  };
}
