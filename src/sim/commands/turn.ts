import type { Trace } from "../core/diagnostics";
import type { Point } from "../core/geometry";
import { chebyshevDistance, step } from "../core/geometry";
import { isInBounds, neighbors } from "../core/grid";
import type { RngState } from "../core/rng";
import { Rng } from "../core/rng";
import { actionCost } from "../core/time";
import type { Combatant, GameEvent } from "../events/event";
import {
  effectiveStats,
  attackProfile,
  effectiveRange,
  hasPerk,
  meleeWeapon,
  rangePenalty,
  rollAttack,
  weaponCost,
  zoneArmor,
} from "../rules/combat";
import { ammoAvailable, heldGun } from "../rules/items";
import type { LineOfFire } from "../rules/line-of-fire";
import { lineOfFire } from "../rules/line-of-fire";
import { tileAt } from "../rules/terrain";
import { seesCombatTarget } from "../rules/vision";
import { specialArea } from "../rules/special-attack";
import {
  bodyZones,
  CALLED_ATTACK_COST,
  chooseZone,
  woundPenalties,
  woundSeverity,
} from "../rules/wounds";
import { maximumHealth } from "../rules/combat";
import type { BodyZone, ZoneId } from "../state/wounds";
import type { SpatialIndex } from "../state/spatial-index";
import type { ItemInstance } from "../state/items";
import type { Actor, BrainMemory, Entity, GameView, LocationState } from "../state/state";
import type { ContentRegistry, NaturalWeapon, RangedWeapon, SpecialAttack } from "../templates";
import { creatureTemplate } from "../templates";
import { combatant, removeActor } from "./actor-death";
import { bloodFromHit, leaveBloodTrail } from "./blood";
import { detonate } from "./blast";
import type { BlastObserver } from "./blast";
import type { BodyCommand, RejectedCommand, TurnCommand } from "./command";
import { executeInventory } from "./inventory-turn";
import { applyEffect } from "./effects";
import { prepareInteraction } from "./interact";
import { changeDoor } from "./doors";
import { spendSkillPoint } from "./progression";
import { retaliate } from "./hostility";
import { prepareUse } from "./use-turn";
import { applyImpulse } from "./impulse";
import { inflictWound } from "./wounds";

interface PreparedAttack {
  readonly from: Combatant;
  readonly to: Combatant;
  readonly defender: Entity;
  readonly health: { hp: number };
  readonly weapon: NaturalWeapon | RangedWeapon;
  readonly zone?: BodyZone;
}

type PreparedAction =
  | { type: "move"; from: Point; to: Point; flee: boolean }
  | { type: "wait" | "rest" }
  | ({ type: "attack" } & PreparedAttack)
  | {
      type: "aim";
      from: Combatant;
      to: Combatant;
      weapon: NaturalWeapon | RangedWeapon;
      stacks: 1 | 2;
    }
  | {
      type: "prepareAttack" | "releaseAttack";
      from: Combatant;
      cells: readonly Point[];
      special: SpecialAttack;
    }
  | {
      type: "fire";
      from: Point;
      gun: ItemInstance;
      weapon: RangedWeapon;
      line: LineOfFire;
      zone?: BodyZone;
    }
  | { type: "reload"; from: Point; gun: ItemInstance; weapon: RangedWeapon; amount: number };

export interface NpcTurnPlan {
  readonly rng: RngState;
  readonly memory: BrainMemory;
}

function calledZone(
  content: ContentRegistry,
  defender: Entity | undefined,
  id: ZoneId,
): BodyZone | undefined {
  const zones = defender ? bodyZones(content, defender) : [];
  return zones.length > 1 ? zones.find((zone) => zone.id === id) : undefined;
}

function validate(
  location: LocationState,
  content: ContentRegistry,
  spatial: SpatialIndex,
  actor: Actor,
  command: BodyCommand,
  at: number,
): { ok: true; action: PreparedAction } | RejectedCommand {
  switch (command.type) {
    case "wait": {
      return { ok: true, action: { type: "wait" } };
    }
    case "rest": {
      return { ok: true, action: { type: "rest" } };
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
    case "aim":
    case "attack": {
      const { position } = actor;
      if (!position) {
        return { ok: false, reason: "command.noPosition" };
      }
      const defender = location.entities[command.target];
      if (!defender?.actor || !defender.health || !defender.position || defender.id === actor.id) {
        return { ok: false, reason: "command.noTarget" };
      }
      const distance = chebyshevDistance(position, defender.position);
      if (command.type === "aim") {
        if (!seesCombatTarget(content, location, actor, defender.position, at)) {
          return { ok: false, reason: "command.notVisible" };
        }
        const gun = heldGun(content, actor);
        if (distance > (gun?.template.weapon.range ?? 1)) {
          return { ok: false, reason: "command.outOfRange" };
        }
        const previous = actor.combat?.aim;
        const stacks = previous?.target === defender.id ? previous.stacks : 0;
        if (stacks === 2) {
          return { ok: false, reason: "command.aimMax" };
        }
        return {
          ok: true,
          action: {
            type: "aim",
            from: combatant(actor, position),
            to: combatant(defender, defender.position),
            stacks: stacks === 0 ? 1 : 2,
            weapon: gun?.template.weapon ?? meleeWeapon(content, actor),
          },
        };
      }
      if (distance !== 1) {
        return { ok: false, reason: "command.outOfReach" };
      }
      const weapon = meleeWeapon(content, actor);
      const zone =
        command.zone === undefined ? undefined : calledZone(content, defender, command.zone);
      if (
        command.zone !== undefined &&
        (!zone || !seesCombatTarget(content, location, actor, defender.position, at))
      ) {
        return { ok: false, reason: "command.invalidZone" };
      }
      return {
        ok: true,
        action: {
          type: "attack",
          from: combatant(actor, position),
          to: combatant(defender, defender.position),
          defender,
          health: defender.health,
          weapon,
          zone,
        },
      };
    }
    case "prepareAttack":
    case "releaseAttack": {
      const from = actor.position;
      const special = creatureTemplate(content, actor.templateId)?.specialAttack;
      if (!from || !special) {
        return { ok: false, reason: "command.noSpecialAttack" };
      }
      if (
        command.type === "prepareAttack" &&
        special.shape === "leap" &&
        woundPenalties(content, actor).some(({ blockedLeap }) => blockedLeap)
      ) {
        return { ok: false, reason: "command.noSpecialAttack" };
      }
      const ready = actor.combat?.preparation;
      if (command.type === "prepareAttack" && ready) {
        return { ok: false, reason: "command.attackPreparing" };
      }
      const cells =
        command.type === "prepareAttack"
          ? specialArea(content, location, from, command.target, special)
          : ready?.cells;
      return cells?.length
        ? { ok: true, action: { type: command.type, from: combatant(actor, from), cells, special } }
        : { ok: false, reason: "command.noSpecialAttack" };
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
      let zone: BodyZone | undefined;
      if (command.zone !== undefined) {
        zone = calledZone(content, entity, command.zone);
        if (
          !zone ||
          line.impact.kind !== "actor" ||
          line.impact.target !== entity?.id ||
          content.items?.[weapon.ammo]?.explosion ||
          !seesCombatTarget(content, location, actor, target, at)
        ) {
          return { ok: false, reason: "command.invalidZone" };
        }
      }
      return { ok: true, action: { type: "fire", from, gun, weapon, line, zone } };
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
  special?: SpecialAttack,
): GameEvent[] {
  const at = state.core.time;
  const { from, to, defender, weapon, health } = action;
  const profile = attackProfile(
    content,
    actor,
    defender,
    weapon,
    chebyshevDistance(from.position, to.position),
    action.zone,
  );
  let zone = action.zone;
  const chooseArmor = () => {
    zone ??= chooseZone(bodyZones(content, defender), rng);
    return zoneArmor(content, defender, zone);
  };
  const rolled = special
    ? {
        roll: 0,
        quality: "clean" as const,
        damage: Math.max(0, special.damage - chooseArmor()),
      }
    : rollAttack(
        profile,
        weapon,
        rng,
        () => profile.modifier + zoneArmor(content, defender, action.zone) - chooseArmor(),
      );
  if (actor.combat?.aim && actor.combat.aim.target !== defender.id) {
    delete actor.combat.aim;
  }
  if (defender.combat?.exposed) {
    delete defender.combat.exposed;
  }
  retaliate(state, content, actor, defender);
  const participants = { actor: actor.id, at, attacker: from, target: to };
  let { quality, damage } = rolled;
  if (
    quality !== "miss" &&
    quality !== "graze" &&
    !("range" in weapon) &&
    !special &&
    !defender.combat?.evaded &&
    hasPerk(content, defender, "sidestep") &&
    neighbors(state.location, to.position).some(
      (point) =>
        tileAt(content, state.location, point)?.passable && spatial.actorAt(point) === undefined,
    )
  ) {
    (defender.combat ??= {}).evaded = true;
    quality = "graze";
    damage = Math.ceil(damage / 2);
  }
  trace?.("combat", () => ({
    key: "dev.trace.combat.roll",
    params: {
      attacker: actor.id,
      target: defender.id,
      roll: rolled.roll,
      critical: profile.critical,
      clean: profile.clean,
      graze: profile.clean + profile.graze,
      quality: `dev.trace.combat.quality.${quality}`,
      damage: defender.invulnerable ? 0 : damage,
    },
  }));
  if (quality === "miss") {
    return [{ type: "attackMissed", ...participants }];
  }

  damage = defender.invulnerable ? 0 : damage;
  health.hp = Math.max(0, health.hp - damage);
  const events: GameEvent[] = [
    {
      type: "damageTaken",
      ...participants,
      amount: damage,
      verbKey: weapon.verbKey,
      quality,
      ...(zone ? { zone: { id: zone.id, nameKey: zone.nameKey } } : {}),
    },
  ];
  if (quality !== "graze" && defender.combat) {
    delete defender.combat.aim;
  }
  if (quality !== "graze" && "range" in weapon) {
    const ammo = content.items?.[weapon.ammo];
    bloodFromHit(
      state,
      content,
      defender,
      to.position,
      from.position,
      damage,
      ammo?.kind === "misc" ? (ammo.bloodSpread ?? 1) : 1,
      rng,
    );
  } else if (quality !== "graze" && "drawsBlood" in weapon && weapon.drawsBlood) {
    bloodFromHit(state, content, defender, to.position, from.position, damage, 1, rng);
  }
  if (health.hp === 0) {
    events.push(...removeActor(state, content, spatial, to, rng, actor.id));
  } else {
    const maxHp = zone?.injury && maximumHealth(content, defender);
    const severity =
      maxHp && woundSeverity(quality, damage, maxHp, !!action.zone, zone?.weakness === "weak");
    if (zone && severity && defender.actor && !defender.invulnerable) {
      events.push(...inflictWound(state, content, defender as Actor, zone, severity, actor.id));
    }
  }
  if (health.hp > 0 && damage > 0 && quality !== "graze") {
    const onHit = !special && "onHit" in weapon ? weapon.onHit : undefined;
    const effect =
      special?.effectId ?? (onHit && rng.chance(onHit.chance) ? onHit.effectId : undefined);
    if (effect) {
      events.push(...applyEffect(state, content, defender, effect, { sourceId: actor.id }));
    }
    if (special?.force) {
      events.push(
        ...applyImpulse(state, content, spatial, defender, from.position, special.force, rng),
      );
    } else if (!special && !("range" in weapon) && hasPerk(content, actor, "heavyHand")) {
      events.push(...applyImpulse(state, content, spatial, defender, from.position, 100, rng, 1));
    }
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
  present?: BlastObserver,
): GameEvent[] {
  const at = state.core.time;
  switch (action.type) {
    case "wait": {
      return [{ type: "actorWaited", actor: actor.id, at }];
    }
    case "rest": {
      return [{ type: "actorRested", actor: actor.id, at }];
    }
    case "move": {
      const { from, to } = action;
      leaveBloodTrail(state, content, actor, from, rng);
      actor.position = to;
      if (actor.combat) {
        delete actor.combat.aim;
        delete actor.combat.preparation;
      }
      spatial.move(actor.id, from, to);
      const events: GameEvent[] = [
        { type: "actorMoved", actor: actor.id, at, from: { ...from }, to: { ...to } },
      ];
      if (action.flee && actor.combat?.morale !== "flee") {
        events.push({ type: "actorFled", actor: actor.id, at, runner: combatant(actor, to) });
      }
      return events;
    }
    case "attack": {
      return applyAttack(action, actor, state, content, spatial, rng, trace);
    }
    case "aim": {
      (actor.combat ??= {}).aim = { target: action.to.id, stacks: action.stacks };
      return [
        {
          type: "attackAimed",
          actor: actor.id,
          at,
          attacker: action.from,
          target: action.to,
          stacks: action.stacks,
        },
      ];
    }
    case "prepareAttack":
    case "releaseAttack": {
      const { cells, from, special } = action;
      const combat = (actor.combat ??= {});
      const targets = cells.flatMap((point) => {
        const id = spatial.actorAt(point);
        return id === undefined || id === actor.id ? [] : [id];
      });
      const event = {
        actor: actor.id,
        at,
        subject: from,
        cells,
        cueKey: special.cueKey,
        threatensPlayer: targets.includes(state.core.playerId),
      };
      if (action.type === "prepareAttack") {
        combat.preparation = { cells };
        delete combat.aim;
        return [{ type: "attackPrepared", ...event }];
      }
      delete combat.preparation;
      const events: GameEvent[] = [{ type: "specialReleased", ...event }];
      const weapon = meleeWeapon(content, actor);
      for (const id of targets) {
        const defender = state.location.entities[id];
        if (defender?.health && defender.position) {
          events.push(
            ...applyAttack(
              {
                from,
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
              special,
            ),
          );
        }
      }
      if (!events.some(({ type }) => type === "damageTaken")) {
        combat.exposed = true;
      }
      if (special.shape === "leap") {
        let to: Point | undefined;
        for (const point of cells) {
          if (
            !tileAt(content, state.location, point)?.passable ||
            spatial.actorAt(point) !== undefined
          ) {
            break;
          }
          to = point;
        }
        if (to) {
          events.push(
            ...apply(
              { type: "move", from: from.position, to, flee: false },
              actor,
              state,
              content,
              spatial,
              rng,
              trace,
            ),
          );
        }
      }
      return events;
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
          penalty: rangePenalty(
            distance,
            effectiveRange(
              effectiveStats(content, actor),
              weapon,
              line.impact.kind === "actor" && actor.combat?.aim?.target === line.impact.target
                ? actor.combat.aim.stacks
                : 0,
            ),
          ),
          bonus: weapon.hitBonus ?? 0,
          impact: `dev.trace.combat.impact.${line.impact.kind}`,
        },
      }));
      const events: GameEvent[] = [{ type: "shotFired", actor: actor.id, at, shooter, ...line }];
      if (
        actor.combat?.aim &&
        (line.impact.kind !== "actor" || actor.combat.aim.target !== line.impact.target)
      ) {
        delete actor.combat.aim;
      }
      const explosion = content.items?.[weapon.ammo]?.explosion;
      if (explosion) {
        events.push(
          ...detonate(
            state,
            content,
            spatial,
            actor,
            line.impact.position,
            explosion,
            rng,
            present,
          ),
        );
        return events;
      }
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
              zone: action.zone,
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
  present?: BlastObserver,
): { ok: true; events: GameEvent[] } | RejectedCommand {
  if (command.actor !== actor.id) {
    return { ok: false, reason: "command.notYourTurn" };
  }

  function scheduledAt(base?: number, speed = effectiveStats(content, actor).speed): number {
    const nextActAt = actor.actor.nextActAt + actionCost(command.type, speed, base);
    if (!Number.isSafeInteger(nextActAt)) {
      throw new RangeError("Turn time exceeds the safe integer range.");
    }
    return nextActAt;
  }
  const random: RngState = plan?.rng ?? [...state.core.rng];
  let events: GameEvent[];
  let nextActAt: number;
  const previousActAt = actor.actor.nextActAt;
  if (actor.combat?.staggered) {
    delete actor.combat.staggered;
    delete actor.combat.evaded;
    actor.actor.nextActAt = scheduledAt(100);
    return { ok: true, events: [{ type: "actorStaggered", actor: actor.id, at: state.core.time }] };
  }
  if (actor.combat?.preparation && command.type !== "releaseAttack") {
    return { ok: false, reason: "command.attackPreparing" };
  }
  switch (command.type) {
    case "interact": {
      const result = prepareInteraction(actor, command, {
        state,
        content,
        spatial,
        subject: actor,
        rng: new Rng(random),
        trace,
      });
      if (!result.ok) {
        return result;
      }
      nextActAt = scheduledAt(result.cost);
      events = result.apply();
      break;
    }
    case "openDoor":
    case "closeDoor":
    case "forceDoor": {
      nextActAt = scheduledAt();
      const result = changeDoor(state, content, spatial, actor, command);
      if (!result.ok) {
        return result;
      }
      events = result.events;
      break;
    }
    case "spendSkillPoint": {
      nextActAt = scheduledAt();
      const result = spendSkillPoint(content, actor, state.core.time, command.attribute);
      if (!result.ok) {
        return result;
      }
      events = result.events;
      break;
    }
    case "use":
    case "usePsi": {
      const result = prepareUse(state, content, spatial, actor, command);
      if (!result.ok) {
        return result;
      }
      nextActAt = scheduledAt(result.cost);
      events = result.apply(new Rng(random));
      break;
    }
    case "wait":
    case "rest":
    case "move":
    case "attack":
    case "aim":
    case "prepareAttack":
    case "releaseAttack":
    case "fire":
    case "reload": {
      const validation = validate(
        state.location,
        content,
        spatial,
        actor,
        command,
        state.core.time,
      );
      if (!validation.ok) {
        return validation;
      }
      const { action } = validation;
      nextActAt = scheduledAt(
        action.type === "fire" || action.type === "attack"
          ? weaponCost(content, actor, action.weapon, "attack") +
              (action.zone ? CALLED_ATTACK_COST : 0)
          : action.type === "reload"
            ? weaponCost(content, actor, action.weapon, "reload")
            : action.type === "aim"
              ? weaponCost(content, actor, action.weapon, "aim")
              : action.type === "prepareAttack"
                ? action.special.prepareCost
                : action.type === "releaseAttack"
                  ? action.special.recoverCost
                  : action.type === "rest"
                    ? content.recovery?.rest
                    : undefined,
        action.type === "rest" ? 100 : undefined,
      );
      events = apply(action, actor, state, content, spatial, new Rng(random), trace, present);
      break;
    }
    case "pickUp":
    case "drop":
    case "equip":
    case "unequip":
    case "unload": {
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
  if (actor.combat && nextActAt > previousActAt) {
    delete actor.combat.evaded;
  }
  state.core.rng = random;
  if (actor.brain && plan) {
    actor.brain.memory = plan.memory;
  }
  return { ok: true, events };
}
