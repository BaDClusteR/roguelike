import { isSeized } from "../rules/rust";
import type { TurnCommand } from "../commands/command";
import { chebyshevDistance, DIRECTIONS, step } from "../core/geometry";
import type { Point } from "../core/geometry";
import { carryingCapacity } from "../rules/combat";
import { heldGun, inventoryWeight, itemWeight } from "../rules/items";
import { canGrip } from "../rules/wounds";
import type { DeepReadonly } from "../state/readonly";
import type { Actor, LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";

export function resupplyInCombat(
  content: ContentRegistry,
  map: DeepReadonly<LocationState>,
  actor: DeepReadonly<Actor>,
  leader: Point,
  threat: Point,
  safe: (point: Point) => boolean,
): TurnCommand | undefined {
  const from = actor.position;
  if (!from || chebyshevDistance(from, threat) <= 1) {
    return;
  }
  const hand = heldGun(content, actor);
  const weapon = hand?.template.weapon;
  const room = carryingCapacity(content, actor) - inventoryWeight(content, actor);
  const candidates = Object.values(map.entities).flatMap(({ id, item, position }) => {
    if (
      !item ||
      !position ||
      chebyshevDistance(from, position) > 1 ||
      chebyshevDistance(leader, position) === 0 ||
      chebyshevDistance(leader, position) > (content.party?.distance ?? 2) ||
      chebyshevDistance(position, threat) <= 1 ||
      !safe(position)
    ) {
      return [];
    }
    const template = content.items?.[item.templateId];
    if (weapon && item.templateId === weapon.ammo && template?.stackable) {
      const count = Math.min(
        item.count,
        weapon.capacity,
        template.weight > 0 ? Math.floor(room / template.weight) : item.count,
      );
      return count > 0 ? [{ id, position, count, priority: 0 }] : [];
    }
    if (
      template?.kind === "ranged" &&
      !content.items?.[template.weapon.ammo]?.explosion &&
      !!item.loaded &&
      !isSeized(item) &&
      canGrip(content, actor, template.weapon) &&
      itemWeight(content, item) <= room
    ) {
      return [{ id, position, count: 1, priority: 1 }];
    }
    return [];
  });
  const pick = candidates.sort(
    (a, b) =>
      a.priority - b.priority ||
      chebyshevDistance(from, a.position) - chebyshevDistance(from, b.position) ||
      a.id - b.id,
  )[0];
  if (!pick) {
    return;
  }
  if (chebyshevDistance(from, pick.position) === 0) {
    return { type: "pickUp", actor: actor.id, item: pick.id, count: pick.count };
  }
  const direction = DIRECTIONS.find((value) => {
    const point = step(from, value);
    return point.x === pick.position.x && point.y === pick.position.y;
  });
  return direction && { type: "move", actor: actor.id, direction };
}
