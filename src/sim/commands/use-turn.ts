import { chebyshevDistance } from "../core/geometry";
import { isKnownFaction } from "../rules/reputation";
import type { Point } from "../core/geometry";
import type { Rng } from "../core/rng";
import { psiCost } from "../rules/psi";
import { canTreat, treatmentCost } from "../rules/wounds";
import { effectiveStats } from "../rules/combat";
import { treatWounds } from "./wounds";
import { isInBounds } from "../core/grid";
import type { GameEvent } from "../events/event";
import { hasLineOfSight, tileAt } from "../rules/terrain";
import type { SpatialIndex } from "../state/spatial-index";
import type { Actor, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { creatureTemplate } from "../templates";
import { combatant } from "./actor-death";
import type { RejectedCommand, UseItemCommand, UsePsiCommand } from "./command";
import { applyActionEffects } from "./effects";
import { applyImpulse } from "./impulse";
import { retaliate } from "./hostility";

export function prepareUse(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  actor: Actor,
  command: UseItemCommand | UsePsiCommand,
): { ok: true; cost: number; apply: (rng: Rng) => GameEvent[] } | RejectedCommand {
  const { position, inventory, psi } = actor;
  if (!position) {
    return { ok: false, reason: "command.noPosition" };
  }
  const at = state.core.time;
  const subject = combatant(actor, position);
  if (command.type === "use") {
    const item = inventory?.items.find(({ id }) => id === command.item);
    if (!inventory || !item) {
      return { ok: false, reason: "command.noItem" };
    }
    const template = content.items?.[item.templateId];
    const use = template?.kind === "misc" ? template.use : undefined;
    if (!use) {
      return { ok: false, reason: "command.notConsumable" };
    }
    const treatment = use.treatment;
    if (treatment && !canTreat(content, actor, treatment)) {
      return { ok: false, reason: "command.noTreatment" };
    }
    return {
      ok: true,
      cost: treatment
        ? treatmentCost(use.time, effectiveStats(content, actor).intelligence)
        : use.time,
      apply(rng) {
        item.count -= 1;
        if (item.count === 0) {
          inventory.items.splice(inventory.items.indexOf(item), 1);
        }
        return [
          {
            type: "itemUsed",
            at,
            actor: actor.id,
            owner: subject,
            item: item.templateId,
            count: 1,
          },
          ...applyActionEffects(
            state,
            content,
            spatial,
            actor,
            actor.id,
            position,
            use.effects,
            item.templateId,
            rng,
          ),
          ...(treatment ? treatWounds(state, content, actor, treatment) : []),
        ];
      },
    };
  }
  const ability = content.psiAbilities?.[command.ability];
  if (
    !ability ||
    !creatureTemplate(content, actor.templateId)?.psiAbilities?.includes(command.ability)
  ) {
    return { ok: false, reason: "command.unknownAbility" };
  }
  const cost = psiCost(content, actor, ability.cost);
  if (!psi || psi.points < cost) {
    return { ok: false, reason: "command.lowPsi" };
  }
  let target: Actor | undefined = actor;
  let point: Point | undefined;
  if (ability.aim.kind === "self") {
    if (command.target !== undefined && command.target !== actor.id) {
      return { ok: false, reason: "command.invalidPsiTarget" };
    }
  } else {
    const { location } = state;
    const selected = command.target;
    if (ability.aim.kind === "actor" && typeof selected === "number") {
      const entity = location.entities[selected];
      point = entity?.actor && entity.id !== actor.id ? entity.position : undefined;
    } else if (typeof selected === "object") {
      point = selected;
    }
    if (!point || !isInBounds(location, point)) {
      return { ok: false, reason: "command.invalidPsiTarget" };
    }
    if (chebyshevDistance(position, point) > ability.aim.range) {
      return { ok: false, reason: "command.outOfRange" };
    }
    if (!hasLineOfSight(position, point, (cell) => !tileAt(content, location, cell)?.transparent)) {
      return { ok: false, reason: "command.psiBlocked" };
    }
    const id = spatial.actorAt(point);
    const entity = id === undefined ? undefined : location.entities[id];
    target = entity?.actor ? (entity as Actor) : undefined;
  }
  return {
    ok: true,
    cost: ability.time,
    apply(rng) {
      psi.points -= cost;
      const events: GameEvent[] = [
        {
          type: "psiUsed",
          at,
          actor: actor.id,
          subject,
          ability: command.ability,
          ...(point ? { target: { ...point } } : {}),
        },
      ];
      if (point) {
        for (const entity of Object.values(state.location.entities)) {
          if (entity.item && entity.position?.x === point.x && entity.position.y === point.y) {
            for (const effect of ability.effects) {
              if (effect.type === "push") {
                applyImpulse(state, content, spatial, entity, position, effect.force, rng);
              }
            }
          }
        }
      }
      if (target) {
        if (
          target.id !== actor.id &&
          ability.effects.some(({ type }) => type === "damage" || type === "push")
        ) {
          retaliate(state, content, actor, target);
          if (
            actor.id === state.core.playerId &&
            isKnownFaction(content, target.faction) &&
            target.position
          ) {
            events.push({
              type: "aggression",
              actor: actor.id,
              at,
              subject: combatant(target, target.position),
            });
          }
        }
        events.push(
          ...applyActionEffects(
            state,
            content,
            spatial,
            target,
            actor.id,
            position,
            ability.effects,
            command.ability,
            rng,
          ),
        );
      }
      return events;
    },
  };
}
