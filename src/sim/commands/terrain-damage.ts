import type { Point } from "../core/geometry";
import { cellIndex } from "../core/grid";
import type { EntityId } from "../core/ids";
import type { GameEvent } from "../events/event";
import { tileAt } from "../rules/terrain";
import type { GameView } from "../state/state";
import type { ContentRegistry } from "../templates";

export function damageTerrain(
  state: GameView,
  content: ContentRegistry,
  actor: EntityId,
  position: Point,
  amount: number,
): GameEvent | undefined {
  const { location } = state;
  const destructible = tileAt(content, location, position)?.destructible;
  if (!destructible || amount <= 0) {
    return;
  }
  const replacement = content.tiles.findIndex(({ id }) => id === destructible.becomes);
  if (replacement < 0) {
    return;
  }
  const index = cellIndex(position, location.width);
  const damage = (location.terrainDamage?.[index] ?? 0) + amount;
  if (damage < destructible.hp) {
    (location.terrainDamage ??= {})[index] = damage;
    return;
  }
  location.tiles[index] = replacement;
  if (location.doors?.[index]) {
    delete location.doors[index];
  }
  if (location.terrainDamage) {
    delete location.terrainDamage[index];
  }
  return { type: "terrainDestroyed", actor, at: state.core.time, position: { ...position } };
}
