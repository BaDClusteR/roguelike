import { distanceSquared } from "../core/geometry";
import type { Point } from "../core/geometry";
import type { Corpse } from "../state/blood";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";

export function corpseAt(location: DeepReadonly<LocationState>, point: Point) {
  const match = Object.entries(location.corpses ?? {})
    .reverse()
    .find(([, { position }]) => distanceSquared(position, point) === 0);
  return match && { id: Number(match[0]), corpse: match[1] };
}

export function corpseContainer(location: LocationState, corpse: Readonly<Corpse>) {
  return Object.values(location.entities).find(
    ({ container, templateId, position }) =>
      container &&
      templateId === corpse.templateId &&
      position &&
      distanceSquared(position, corpse.position) === 0,
  );
}
