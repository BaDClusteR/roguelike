import { cellIndex } from "../core/grid";
import type { Point } from "../core/geometry";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";

/** The doors that levers of this place have moved since the hero last saw them. */
export function leverDoorChanges(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
): ReadonlyMap<number, boolean> {
  const changes = new Map<number, boolean>();
  const remembered = location.rememberedTiles;
  if (!remembered) {
    return changes;
  }
  const tags = new Set<string>();
  for (const { object } of Object.values(location.entities)) {
    const template = object && content.objects?.[object];
    for (const effect of (template && template.lever && template.do) || []) {
      if (effect.type === "setDoor" || effect.type === "toggleDoor") {
        tags.add(effect.tag);
      }
    }
  }
  for (const [key, door] of Object.entries(location.doors ?? {})) {
    const cell = Number(key);
    const before = door.open ? door.closedTile : door.openTile;
    if (
      door.tag !== undefined &&
      tags.has(door.tag) &&
      location.explored[cell] &&
      remembered[cell] === before
    ) {
      changes.set(cell, door.open);
    }
  }
  return changes;
}

/** Whether the hero has something new to learn from a floor plan, or a lever to pull, here. */
export function handledByStep(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  point: Point,
): number | undefined {
  return Object.values(location.entities).find(
    ({ object, schematic, position }) =>
      position &&
      cellIndex(position, location.width) === cellIndex(point, location.width) &&
      ((schematic && !location.facility?.revealed[schematic]) ||
        (object && content.objects?.[object]?.lever)),
  )?.id;
}
