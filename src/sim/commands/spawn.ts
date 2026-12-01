import type { Point } from "../core/geometry";
import { isInBounds } from "../core/grid";
import type { TemplateId } from "../core/ids";
import type { GameEvent } from "../events/event";
import { initializeInventory, itemsNeeded } from "../rules/items";
import { tileAt } from "../rules/terrain";
import { initializeActor } from "../state/actor";
import type { SpatialIndex } from "../state/spatial-index";
import type { Entity, GameView } from "../state/state";
import { creatureTemplate } from "../templates";
import type { ContentRegistry } from "../templates";
import type { RejectedCommand } from "./command";

export function spawnActor(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  templateId: TemplateId,
  point: Point,
): { ok: true; events: GameEvent[] } | RejectedCommand {
  const template = creatureTemplate(content, templateId);
  if (!template) {
    return { ok: false, reason: "command.unknownTemplate" };
  }
  const { core, location } = state;
  if (!isInBounds(location, point)) {
    return { ok: false, reason: "command.outsideMap" };
  }
  if (!tileAt(content, location, point)?.passable) {
    return { ok: false, reason: "command.blockedTile" };
  }
  if (spatial.actorAt(point) !== undefined) {
    return { ok: false, reason: "command.occupied" };
  }
  const id = core.nextId;
  const needed =
    1 +
    (template.startingItems ?? []).reduce((count, spec) => count + itemsNeeded(content, spec), 0);
  if (!Number.isSafeInteger(id + needed)) {
    return { ok: false, reason: "command.idExhausted" };
  }
  const position = { ...point };
  const entity: Entity = { id, templateId, position, actor: { nextActAt: core.time } };
  initializeActor(content, entity);
  core.nextId += 1;
  initializeInventory(content, entity, () => core.nextId++);
  location.entities[id] = entity;
  spatial.add(id, position);
  return {
    ok: true,
    events: [{ type: "actorSpawned", actor: id, at: core.time, position: { ...position } }],
  };
}
