import type { Point } from "../core/geometry";
import { cellIndex } from "../core/grid";
import type { EntityId } from "../core/ids";
import type { GameEvent } from "../events/event";
import { Rng } from "../core/rng";
import { tileAt } from "../rules/terrain";
import { spendLock } from "../security/codes";
import { bloodFacing } from "../state/blood";
import type { GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { scatterPieces, startLeak } from "./leaks";

export function damageTerrain(
  state: GameView,
  content: ContentRegistry,
  actor: EntityId,
  position: Point,
  amount: number,
): GameEvent | undefined {
  const { location } = state;
  const tile = tileAt(content, location, position);
  const destructible = tile?.destructible;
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
  if (destructible.scatter) {
    scatterPieces(content, location, position, destructible.scatter, new Rng(state.core.rng));
  }
  startLeak(content, location, position, state.core.time);
  // Boards that blocked the way fall together with it.
  const barricade = content.traces?.materials.barricade;
  for (const { id, object, position: at } of Object.values(location.entities)) {
    if (object && object === barricade && at && cellIndex(at, location.width) === index) {
      delete location.entities[id];
    }
  }
  const blood = location.blood;
  const stain = blood?.[index];
  if (blood && stain && content.tiles[replacement]?.stainSurface !== "wall") {
    const residue = bloodFacing(stain, position);
    if (residue && content.tiles[replacement]?.stainSurface === "floor") {
      blood[index] = { ...residue };
    } else {
      delete blood[index];
    }
  }
  if (location.doors?.[index]) {
    spendLock(state.core, location.doors[index].codeLock, "broken");
    delete location.doors[index];
  }
  if (location.terrainDamage) {
    delete location.terrainDamage[index];
  }
  return {
    type: "terrainDestroyed",
    actor,
    at: state.core.time,
    position: { ...position },
    ...(destructible.loudness && { loudness: destructible.loudness }),
  };
}

export function strikePartition(
  state: GameView,
  content: ContentRegistry,
  actor: EntityId,
  position: Point,
  amount: number,
): GameEvent[] {
  const destroyed = damageTerrain(state, content, actor, position, amount);
  const hit: GameEvent = {
    type: "partitionStruck",
    actor,
    at: state.core.time,
    position,
    broken: !!destroyed,
  };
  return destroyed ? [hit, destroyed] : [hit];
}
