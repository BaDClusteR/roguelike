import { createRngState, deriveSeed, Rng } from "../core/rng";
import type { GameEvent } from "../events/event";
import type { EventContext } from "../events/log";
import { addStack, itemsNeeded } from "../rules/items";
import { merchantTemplate } from "../rules/trade";
import type { Entity, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { creatureTemplate } from "../templates";

export function restock(
  state: GameView,
  content: ContentRegistry,
  npc: Entity,
  force = false,
): GameEvent[] {
  const { core } = state;
  const spec = merchantTemplate(content, npc);
  const id = npc.merchant?.templateId ?? creatureTemplate(content, npc.templateId)?.merchant;
  const currency = content.trade?.currency;
  if (!id || !spec || !currency || !npc.actor) {
    return [];
  }
  const period = Math.floor(core.time / spec.period);
  if (!force && npc.merchant?.stockedPeriod === period) {
    return [];
  }
  const rng = new Rng(
    createRngState(deriveSeed(core.meta.worldSeed, "merchant", String(npc.id), String(period))),
  );
  const stacks = spec.stock.map(({ item, minimum, maximum }) => ({
    templateId: item,
    count: rng.int(minimum, maximum),
  }));
  stacks.push({ templateId: currency, count: spec.wallet });
  const equipped = Object.values(npc.equipment ?? {});
  const items = npc.inventory?.items.filter(({ id }) => equipped.includes(id)) ?? [];
  const needed = stacks.reduce(
    (total, stack) => total + (stack.count ? itemsNeeded(content, stack) : 0),
    0,
  );
  if (!Number.isSafeInteger(core.nextId + needed)) {
    return [
      {
        type: "scriptError",
        actor: core.playerId,
        at: core.time,
        reason: "effect",
        detail: "restock",
      },
    ];
  }
  for (const stack of stacks) {
    if (stack.count) {
      addStack(content, items, stack, () => core.nextId++);
    }
  }
  npc.inventory = { items };
  npc.merchant = { templateId: id, stockedPeriod: period };
  return [{ type: "merchantRestocked", actor: npc.id, at: core.time }];
}

export function merchantEvents(
  state: GameView,
  event: GameEvent,
  { content }: EventContext,
): GameEvent[] {
  return event.type === "locationEntered"
    ? Object.values(state.location.entities).flatMap((npc) => restock(state, content, npc))
    : [];
}
