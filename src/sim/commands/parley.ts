import type { GameEvent } from "../events/event";
import { carryingCapacity, maximumHealth } from "../rules/combat";
import { inventoryWeight, itemWeight, stashItem } from "../rules/items";
import type { ScriptContext } from "../script/effects";
import type { Entity } from "../state/state";
import type { ContentRegistry } from "../templates";
import { TICKS_PER_SECOND } from "../core/time";

export const PARLEY_RECOVERY = 24 * 60 * 60 * TICKS_PER_SECOND;

export function releaseSurrender(entity: Entity, at: number): void {
  const combat = entity.combat;
  if (combat?.morale === "surrender") {
    combat.parley = { since: combat.parley?.since ?? at, ...combat.parley, spared: true };
    delete combat.morale;
  }
}

export function recoverSurrendered(
  content: ContentRegistry,
  entity: Entity,
  departedAt: number,
  now: number,
): void {
  const combat = entity.combat;
  if (
    !combat ||
    combat.parley?.recovered ||
    (combat.morale !== "surrender" && !combat.parley?.spared) ||
    now - Math.max(combat.parley?.since ?? departedAt, departedAt) < PARLEY_RECOVERY
  ) {
    return;
  }
  combat.parley = {
    since: combat.parley?.since ?? departedAt,
    ...(combat.parley?.searched ? { searched: true } : {}),
    spared: true,
    recovered: true,
  };
  delete combat.morale;
  if (entity.effects) {
    entity.effects = entity.effects.filter(({ wound }) => !wound);
  }
  delete entity.bleeding;
  if (entity.health) {
    entity.health.hp = maximumHealth(content, entity) ?? entity.health.hp;
  }
}

export function searchSurrendered(
  context: ScriptContext,
  found: string,
  empty: string,
): GameEvent[] {
  const {
    state: { core, location },
    content,
    subject,
    rng,
  } = context;
  const dialog = core.interaction;
  const npc = dialog?.kind === "dialog" ? location.entities[dialog.npcId] : undefined;
  const combat = npc?.combat;
  if (
    !dialog ||
    dialog.kind !== "dialog" ||
    combat?.morale !== "surrender" ||
    subject?.id !== core.playerId
  ) {
    return [];
  }
  const parley = (combat.parley ??= { since: core.time });
  let next = empty;
  const events: GameEvent[] = [];
  if (!parley.searched) {
    parley.searched = true;
    const stock = npc?.inventory?.items;
    const equipped = Object.values(npc?.equipment ?? {});
    const options = stock?.filter(({ id }) => !equipped.includes(id)) ?? [];
    if (stock && options.length && rng.chance(75)) {
      const item = rng.pick(options);
      const count = Math.max(1, Math.floor(item.count / 2));
      const taken = { ...item, count };
      const fits =
        carryingCapacity(content, subject) >=
        inventoryWeight(content, subject) + itemWeight(content, taken);
      if (fits && (count === item.count || Number.isSafeInteger(core.nextId + 1))) {
        if (count === item.count) {
          stock.splice(stock.indexOf(item), 1);
        } else {
          taken.id = core.nextId++;
          item.count -= count;
        }
        stashItem(content, (subject.inventory ??= { items: [] }).items, taken);
        next = found;
        events.push({
          type: "parleyHandover",
          actor: subject.id,
          at: core.time,
          giver: dialog.npcId,
          items: [{ id: item.templateId, count }],
        });
        events.push({
          type: "scriptItemChanged",
          actor: subject.id,
          at: core.time,
          item: item.templateId,
          delta: count,
        });
      }
    }
  }
  core.interaction = { ...dialog, nodeId: next };
  return events;
}
