import type { Trace } from "../core/diagnostics";
import type { Point } from "../core/geometry";
import { chebyshevDistance, step } from "../core/geometry";
import { isInBounds } from "../core/grid";
import type { RngState } from "../core/rng";
import { Rng } from "../core/rng";
import { actionCost } from "../core/time";
import type { Combatant, GameEvent } from "../events/event";
import {
  effectiveStats,
  meleeWeapon,
  rangePenalty,
  resolveMelee,
  resolveShot,
} from "../rules/combat";
import { ammoAvailable, heldGun } from "../rules/items";
import type { LineOfFire } from "../rules/line-of-fire";
import { lineOfFire } from "../rules/line-of-fire";
import { attitude } from "../rules/relations";
import { tileAt } from "../rules/terrain";
import type { SpatialIndex } from "../state/spatial-index";
import type { ItemInstance } from "../state/items";
import type { Actor, BrainMemory, Entity, GameView, LocationState } from "../state/state";
import type { ContentRegistry, NaturalWeapon, RangedWeapon } from "../templates";
import { creatureSpeed } from "../templates";
import { combatant, removeActor } from "./actor-death";
import type { BodyCommand, RejectedCommand, TurnCommand } from "./command";
import { executeInventory } from "./inventory-turn";

interface PreparedAttack {
  readonly from: Combatant;
  readonly to: Combatant;
  readonly defender: Entity;
  readonly health: { hp: number };
  readonly weapon: NaturalWeapon | RangedWeapon;
}

type PreparedAction =
  | { type: "move"; from: Point; to: Point; flee: boolean }
  | { type: "wait" }
  | ({ type: "attack" } & PreparedAttack)
  | { type: "fire"; from: Point; gun: ItemInstance; weapon: RangedWeapon; line: LineOfFire }
  | { type: "reload"; from: Point; gun: ItemInstance; weapon: RangedWeapon; amount: number };

export interface NpcTurnPlan {
  readonly rng: RngState;
  readonly memory: BrainMemory;
}

function validate(
  location: LocationState,
  content: ContentRegistry,
  spatial: SpatialIndex,
  actor: Actor,
  command: BodyCommand,
): { ok: true; action: PreparedAction } | RejectedCommand {
  switch (command.type) {
    case "wait": {
      return { ok: true, action: { type: "wait" } };
    }
    case "move": {
      const from = actor.position;
      if (!from) {
        return { ok: false, reason: "command.noPosition" };
      }
      const to = step(from, command.direction);
      if (!isInBounds(location, to)) {
        return { ok: false, reason: "command.outsideMap" };
      }
      if (!tileAt(content, location, to)?.passable) {
        return { ok: false, reason: "command.blockedTile" };
      }
      if (spatial.actorAt(to) !== undefined) {
        return { ok: false, reason: "command.occupied" };
      }
      return { ok: true, action: { type: "move", from, to, flee: command.intent === "flee" } };
    }
    case "attack": {
      const { position } = actor;
      if (!position) {
        return { ok: false, reason: "command.noPosition" };
      }
      const defender = location.entities[command.target];
      if (!defender?.actor || !defender.health || !defender.position || defender.id === actor.id) {
        return { ok: false, reason: "command.noTarget" };
      }
      if (chebyshevDistance(position, defender.position) !== 1) {
        return { ok: false, reason: "command.outOfReach" };
      }
      const weapon = meleeWeapon(content, actor);
      return {
        ok: true,
        action: {
          type: "attack",
          from: combatant(actor, position),
          to: combatant(defender, defender.position),
          defender,
          health: defender.health,
          weapon,
        },
      };
    }
    case "fire":
    case "reload": {
      const from = actor.position;
      if (!from) {
        return { ok: false, reason: "command.noPosition" };
      }
      const equipped = heldGun(content, actor);
      if (!equipped) {
        return { ok: false, reason: "command.noRangedWeapon" };
      }
      const {
        item: gun,
        template: { weapon },
      } = equipped;
      const loaded = gun.loaded ?? 0;
      if (command.type === "reload") {
        if (loaded >= weapon.capacity) {
          return { ok: false, reason: "command.magazineFull" };
        }
        const amount = Math.min(weapon.capacity - loaded, ammoAvailable(actor, weapon.ammo));
        return amount > 0
          ? { ok: true, action: { type: "reload", from, gun, weapon, amount } }
          : { ok: false, reason: "command.noAmmo" };
      }
      if (loaded === 0) {
        return { ok: false, reason: "command.emptyMagazine" };
      }
      const entity =
        typeof command.target === "number" ? location.entities[command.target] : undefined;
      const target =
        typeof command.target === "number" ? entity?.actor && entity.position : command.target;
      if (!target || chebyshevDistance(from, target) === 0) {
        return { ok: false, reason: "command.invalidShotTarget" };
      }
      if (!isInBounds(location, target)) {
        return { ok: false, reason: "command.outsideMap" };
      }
      if (chebyshevDistance(from, target) > weapon.range) {
        return { ok: false, reason: "command.outOfRange" };
      }
      const line = lineOfFire(content, location, (point) => spatial.actorAt(point), from, target);
      return { ok: true, action: { type: "fire", from, gun, weapon, line } };
    }
  }
}

function retaliate(
  state: GameView,
  content: ContentRegistry,
  actor: Actor,
  defender: Entity,
): void {
  if (attitude(content, defender, actor) !== "neutral") {
    return;
  }
  for (const entity of Object.values(state.location.entities)) {
    const sameFaction = defender.faction && entity.faction === defender.faction;
    if (!entity.actor || entity.id === actor.id || (!sameFaction && entity.id !== defender.id)) {
      continue;
    }
    if (!entity.hostileTo?.includes(actor.id)) {
      (entity.hostileTo ??= []).push(actor.id);
    }
  }
}

function applyAttack(
  action: PreparedAttack,
  actor: Actor,
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  rng: Rng,
  trace: Trace | undefined,
): GameEvent[] {
  const at = state.core.time;
  const { from, to, defender, weapon, health } = action;
  const attacker = effectiveStats(content, actor);
  const target = effectiveStats(content, defender);
  const reportRoll =
    trace &&
    ((roll: number, chance: number, damage: number | undefined) =>
      trace("combat", () => ({
        key: damage === undefined ? "dev.trace.combat.miss" : "dev.trace.combat.hit",
        params: {
          attacker: actor.id,
          target: defender.id,
          roll,
          chance,
          damage: defender.invulnerable ? 0 : (damage ?? 0),
        },
      })));
  const rolledDamage =
    "range" in weapon
      ? resolveShot(
          attacker,
          target,
          weapon,
          chebyshevDistance(from.position, to.position),
          rng,
          reportRoll,
        )
      : resolveMelee(attacker, target, weapon, rng, reportRoll);
  retaliate(state, content, actor, defender);
  const participants = { actor: actor.id, at, attacker: from, target: to };
  if (rolledDamage === undefined) {
    return [{ type: "attackMissed", ...participants }];
  }

  const damage = defender.invulnerable ? 0 : rolledDamage;
  health.hp = Math.max(0, health.hp - damage);
  const events: GameEvent[] = [
    { type: "damageTaken", ...participants, amount: damage, verbKey: weapon.verbKey },
  ];
  if (health.hp === 0) {
    events.push(...removeActor(state, content, spatial, to));
  }
  return events;
}

function apply(
  action: PreparedAction,
  actor: Actor,
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  rng: Rng,
  trace: Trace | undefined,
): GameEvent[] {
  const at = state.core.time;
  switch (action.type) {
    case "wait": {
      return [{ type: "actorWaited", actor: actor.id, at }];
    }
    case "move": {
      const { from, to } = action;
      actor.position = to;
      spatial.move(actor.id, from, to);
      const events: GameEvent[] = [
        { type: "actorMoved", actor: actor.id, at, from: { ...from }, to: { ...to } },
      ];
      if (action.flee) {
        events.push({ type: "actorFled", actor: actor.id, at, runner: combatant(actor, to) });
      }
      return events;
    }
    case "attack": {
      return applyAttack(action, actor, state, content, spatial, rng, trace);
    }
    case "fire": {
      const { gun, weapon, from, line } = action;
      gun.loaded = (gun.loaded ?? 0) - 1;
      const shooter = combatant(actor, from);
      const distance = chebyshevDistance(from, line.impact.position);
      trace?.("combat", () => ({
        key: "dev.trace.combat.shot",
        params: {
          actor: actor.id,
          path: line.trajectory.map(({ x, y }) => `(${x},${y})`).join(" › "),
          distance,
          penalty: rangePenalty(distance),
          bonus: weapon.hitBonus ?? 0,
          impact: `dev.trace.combat.impact.${line.impact.kind}`,
        },
      }));
      const events: GameEvent[] = [{ type: "shotFired", actor: actor.id, at, shooter, ...line }];
      const defender =
        line.impact.kind === "actor" ? state.location.entities[line.impact.target] : undefined;
      if (defender?.health && defender.position) {
        events.push(
          ...applyAttack(
            {
              from: shooter,
              to: combatant(defender, defender.position),
              defender,
              health: defender.health,
              weapon,
            },
            actor,
            state,
            content,
            spatial,
            rng,
            trace,
          ),
        );
      }
      return events;
    }
    case "reload": {
      const { from, gun, weapon, amount } = action;
      const inventory = actor.inventory!;
      let remaining = amount;
      for (const stack of inventory.items) {
        if (stack.templateId === weapon.ammo && remaining > 0) {
          const taken = Math.min(stack.count, remaining);
          stack.count -= taken;
          remaining -= taken;
        }
      }
      inventory.items = inventory.items.filter((item) => item.count > 0);
      gun.loaded = (gun.loaded ?? 0) + amount;
      return [
        {
          type: "weaponReloaded",
          actor: actor.id,
          at,
          owner: combatant(actor, from),
          item: gun.templateId,
          count: amount,
          loaded: gun.loaded,
        },
      ];
    }
  }
}

export function executeTurn(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  actor: Actor,
  command: TurnCommand,
  plan?: NpcTurnPlan,
  trace?: Trace,
): { ok: true; events: GameEvent[] } | RejectedCommand {
  if (command.actor !== actor.id) {
    return { ok: false, reason: "command.notYourTurn" };
  }

  function scheduledAt(base?: number): number {
    const nextActAt =
      actor.actor.nextActAt +
      actionCost(command.type, creatureSpeed(content, actor.templateId), base);
    if (!Number.isSafeInteger(nextActAt)) {
      throw new RangeError("Turn time exceeds the safe integer range.");
    }
    return nextActAt;
  }
  const random: RngState = plan?.rng ?? [...state.core.rng];
  let events: GameEvent[];
  let nextActAt: number;
  switch (command.type) {
    case "wait":
    case "move":
    case "attack":
    case "fire":
    case "reload": {
      const validation = validate(state.location, content, spatial, actor, command);
      if (!validation.ok) {
        return validation;
      }
      const { action } = validation;
      nextActAt = scheduledAt(
        action.type === "fire"
          ? action.weapon.fireCost
          : action.type === "reload"
            ? action.weapon.reloadCost
            : undefined,
      );
      events = apply(action, actor, state, content, spatial, new Rng(random), trace);
      break;
    }
    case "pickUp":
    case "drop":
    case "equip":
    case "unequip": {
      nextActAt = scheduledAt();
      const result = executeInventory(state, content, actor, command);
      if (!result.ok) {
        return result;
      }
      events = result.events;
      break;
    }
  }
  actor.actor.nextActAt = nextActAt;
  state.core.rng = random;
  if (actor.brain && plan) {
    actor.brain.memory = plan.memory;
  }
  return { ok: true, events };
}
