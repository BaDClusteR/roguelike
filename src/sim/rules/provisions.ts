import type { ItemInstance } from "../state/items";
import type { DeepReadonly } from "../state/readonly";
import type { Actor } from "../state/state";
import type { Consumable, ContentRegistry, ItemTemplate } from "../templates";
import { maximumHealth } from "./combat";
import { needStage } from "./needs";
import { canTreat } from "./wounds";

interface Provision {
  readonly item: DeepReadonly<ItemInstance>;
  readonly use: Consumable;
}

export type ProvisionChoice =
  { readonly item: DeepReadonly<ItemInstance> } | { readonly reason: string };

function provisions(content: ContentRegistry, actor: DeepReadonly<Actor>): Provision[] {
  return (actor.inventory?.items ?? []).flatMap((item) => {
    const template: ItemTemplate | undefined = content.items?.[item.templateId];
    return template?.kind === "misc" && template.use ? [{ item, use: template.use }] : [];
  });
}

/**
 * The food to eat first: the most filling of what does not go to waste. What fills more than there
 * is room for is eaten only by the hungry and only when nothing smaller is left.
 */
export function foodToEat(content: ContentRegistry, actor: DeepReadonly<Actor>): ProvisionChoice {
  const { needs } = actor;
  const food = provisions(content, actor)
    .filter(({ use }) => use.satiety)
    .sort((a, b) => b.use.satiety! - a.use.satiety! || a.item.id - b.item.id);
  if (!food.length) {
    return { reason: "command.noFood" };
  }
  const rules = content.needs;
  if (!rules || !needs) {
    return { reason: "command.notHungry" };
  }
  const room = rules.satiety.maximum - needs.satiety;
  const fitting = food.find(({ use }) => use.satiety! <= room);
  const choice = fitting ?? (needStage(rules, needs, "satiety") && food.at(-1));
  return choice ? { item: choice.item } : { reason: "command.notHungry" };
}

const healing = ({ use }: Provision) =>
  use.effects.reduce((sum, effect) => sum + (effect.type === "heal" ? effect.amount : 0), 0);

/** The remedy to reach for: blood is stopped first, then health is mended, then heavy wounds. */
export function cureToUse(content: ContentRegistry, actor: DeepReadonly<Actor>): ProvisionChoice {
  const remedies = provisions(content, actor).filter(({ use }) => !use.satiety);
  const treating = remedies.filter(
    ({ use }) => use.treatment && canTreat(content, actor, use.treatment),
  );
  const bandage = actor.bleeding && treating.find(({ use }) => use.treatment === "bandage");
  if (bandage) {
    return { item: bandage.item };
  }
  const lost = (maximumHealth(content, actor) ?? 0) - (actor.health?.hp ?? 0);
  const kits = remedies.filter((entry) => healing(entry) > 0);
  if (lost > 0 && kits.length) {
    const [kit] = kits.sort((a, b) => {
      const waste = (entry: Provision) => Math.max(0, healing(entry) - lost);
      return waste(a) - waste(b) || healing(b) - healing(a) || a.item.id - b.item.id;
    });
    return { item: kit!.item };
  }
  if (treating[0]) {
    return { item: treating[0].item };
  }
  const hurt =
    lost > 0 || canTreat(content, actor, "bandage") || canTreat(content, actor, "splint");
  return { reason: hurt ? "command.noRemedy" : "command.notHurt" };
}
