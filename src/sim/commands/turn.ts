import { COVER_PENALTY, partialCover } from "../rules/cover";
import { ageOf, isSeized, misfireChance } from "../rules/rust";
import type { Trace } from "../core/diagnostics";
import type { Point } from "../core/geometry";
import { chebyshevDistance, step } from "../core/geometry";
import { isInBounds, neighbors } from "../core/grid";
import type { RngState } from "../core/rng";
import { Rng } from "../core/rng";
import { actionCost, TICKS_PER_MINUTE, TICKS_PER_SECOND } from "../core/time";
import type { Combatant, GameEvent } from "../events/event";
import {
  effectiveStats,
  attackProfile,
  aimedRange,
  effectiveRange,
  farShotLimit,
  hasPerk,
  meleeWeapon,
  partitionWeapon,
  rangePenalty,
  reloadStepCost,
  rollAttack,
  shotsPerAction,
  weaponCost,
  zoneArmor,
} from "../rules/combat";
import { ammoAvailable, heldGun, slotItem } from "../rules/items";
import { isLitFor, lightField } from "../rules/light";
import type { LineOfFire } from "../rules/line-of-fire";
import { lineOfFire, shootsFromCover } from "../rules/line-of-fire";
import { canStandAt, tileAt } from "../rules/terrain";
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
import { shedDebris } from "./debris";
import { bloodFromHit, leaveBloodTrail } from "./blood";
import { damageExplosive, detonate } from "./blast";
import { strikeFixture } from "./discharge";
import { damageTerrain, strikePartition } from "./terrain-damage";
import { damageTerminal } from "./terminal-damage";
import { explosiveAt, explosiveProfile } from "../rules/blast";
import type { ActionObserver, ImpactReaction, ShotFired } from "./blast";
import type { BodyCommand, RejectedCommand, TurnCommand } from "./command";
import { executeInventory } from "./inventory-turn";
import { applyEffect, updateNeedEffects } from "./effects";
import { carriedLoad, walkingFatigue } from "../rules/carrying";
import { prepareInteraction } from "./interact";
import { enterFacilityRoom } from "./facility";
import { changeDoor } from "./doors";
import { spendSkillPoint } from "./progression";
import { retaliate } from "./hostility";
import { prepareUse } from "./use-turn";
import { prepareThrow } from "./throw";
import { applyImpulse } from "./impulse";
import { inflictWound } from "./wounds";
import { bedAt, bodyAt, sleepDuration } from "../rules/rest";
import { areHostile } from "../rules/relations";
import { sameParty } from "../rules/party";
import type { Weather } from "../world/weather";
import { localWeather, weatherModifier } from "../world/weather";
import { companionSpeech } from "./party-turn";
import { noticeMines, prepareDisarm, stepOnMine } from "./mines";
import type { PartySituation } from "../state/state";

interface PreparedAttack {
  readonly from: Combatant;
  readonly to: Combatant;
  readonly defender: Entity;
  readonly health: { hp: number };
  readonly weapon: NaturalWeapon | RangedWeapon;
  readonly zone?: BodyZone;
}

type PreparedAction =
  | { type: "move"; from: Point; to: Point; flee: boolean; push?: { object: Entity; to: Point } }
  | { type: "swap"; from: Point; to: Point; follower: Entity }
  | { type: "toggleLight"; item: ItemInstance }
  | { type: "wait" | "sleep" }
  | { type: "shout"; warning?: string }
  | { type: "rest"; minutes?: number }
  | ({ type: "attack" } & PreparedAttack)
  | { type: "strikePartition"; target: Point; weapon: NaturalWeapon }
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
      gun: ItemInstance;
      weapon: RangedWeapon;
      line: LineOfFire;
      target: Point;
      zone?: BodyZone;
    }
  | {
      type: "reload";
      from: Point;
      gun: ItemInstance;
      weapon: RangedWeapon;
      amount: number;
      finishing: boolean;
    };

export interface NpcTurnPlan {
  readonly rng: RngState;
  readonly memory: BrainMemory;
  readonly frightenedByLight?: boolean;
  readonly evadingBlast?: boolean;
  readonly disturbed?: true;
  readonly habit?: string;
  readonly speech?: PartySituation;
  readonly hostileTo?: number;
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
  fullbright: boolean,
  weather: Weather | undefined,
): { ok: true; action: PreparedAction } | RejectedCommand {
  switch (command.type) {
    case "swap": {
      if (carriedLoad(content, actor).blocked) {
        return { ok: false, reason: "command.overloaded" };
      }
      const follower = location.entities[command.target];
      if (
        !actor.position ||
        !follower?.actor ||
        !follower.position ||
        !sameParty(actor, follower) ||
        chebyshevDistance(actor.position, follower.position) !== 1 ||
        !tileAt(content, location, actor.position)?.passable ||
        !tileAt(content, location, follower.position)?.passable
      ) {
        return { ok: false, reason: "command.noCompanion" };
      }
      return {
        ok: true,
        action: { type: "swap", from: actor.position, to: follower.position, follower },
      };
    }
    case "toggleLight": {
      const item = slotItem(actor, "light");
      return item && content.items?.[item.templateId]?.light
        ? { ok: true, action: { type: "toggleLight", item } }
        : { ok: false, reason: "command.noLight" };
    }
    case "wait": {
      return { ok: true, action: { type: "wait" } };
    }
    case "shout": {
      const warning =
        actor.brain && content.brains?.[actor.brain.profileId]?.tactics?.guardTerritory?.warningKey;
      return {
        ok: true,
        action: { type: "shout", warning: command.warning === warning ? warning : undefined },
      };
    }
    case "rest": {
      const minutes = command.untilRecovered ? (command.minutes ?? 60) : command.minutes;
      if (
        minutes !== undefined &&
        (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 1440)
      ) {
        return { ok: false, reason: "command.invalidTime" };
      }
      return { ok: true, action: { type: "rest", minutes } };
    }
    case "sleep": {
      if (!actor.position || !bedAt(content, location, actor.position)) {
        return { ok: false, reason: "command.noBed" };
      }
      if (bodyAt(content, location, actor.position)) {
        return { ok: false, reason: "command.bedTaken" };
      }
      return { ok: true, action: { type: "sleep" } };
    }
    case "move": {
      if (carriedLoad(content, actor).blocked) {
        return { ok: false, reason: "command.overloaded" };
      }
      const from = actor.position;
      if (!from) {
        return { ok: false, reason: "command.noPosition" };
      }
      const to = step(from, command.direction);
      if (!isInBounds(location, to)) {
        return { ok: false, reason: "command.outsideMap" };
      }
      if (!canStandAt(content, location, to)) {
        return { ok: false, reason: "command.blockedTile" };
      }
      const object = Object.values(location.entities).find(
        (entity) =>
          entity.object &&
          entity.position?.x === to.x &&
          entity.position.y === to.y &&
          content.objects?.[entity.object]?.pushStrength !== undefined,
      );
      if (
        spatial.actorAt(to) !== undefined ||
        (!object && explosiveAt(content, location.entities, to))
      ) {
        return { ok: false, reason: "command.occupied" };
      }
      let push: { object: Entity; to: Point } | undefined;
      if (object?.object) {
        if (
          effectiveStats(content, actor).strength < content.objects![object.object]!.pushStrength!
        ) {
          return { ok: false, reason: "command.pushHeavy" };
        }
        const destination = step(to, command.direction);
        if (
          !tileAt(content, location, destination)?.passable ||
          spatial.actorAt(destination) !== undefined ||
          Object.values(location.entities).some(
            (entity) =>
              (entity.object || entity.terminal) &&
              entity.position?.x === destination.x &&
              entity.position.y === destination.y,
          )
        ) {
          return { ok: false, reason: "command.pushBlocked" };
        }
        push = { object, to: destination };
      }
      return {
        ok: true,
        action: { type: "move", from, to, push, flee: command.intent === "flee" },
      };
    }
    case "aim":
    case "attack": {
      const { position } = actor;
      if (!position) {
        return { ok: false, reason: "command.noPosition" };
      }
      if (typeof command.target !== "number") {
        const { target } = command;
        const breakable = tileAt(content, location, target)?.destructible;
        if (
          command.type !== "attack" ||
          command.zone !== undefined ||
          !(breakable?.partition || breakable?.fragile || breakable?.blow)
        ) {
          return { ok: false, reason: "command.noTarget" };
        }
        if (chebyshevDistance(position, target) !== 1) {
          return { ok: false, reason: "command.outOfReach" };
        }
        const weapon =
          breakable.partition === undefined
            ? meleeWeapon(content, actor)
            : partitionWeapon(content, actor);
        return weapon
          ? { ok: true, action: { type: "strikePartition", target, weapon } }
          : { ok: false, reason: "command.partitionWeapon" };
      }
      const defender = location.entities[command.target];
      if (
        !defender?.health ||
        !defender.position ||
        defender.id === actor.id ||
        (!defender.actor && !explosiveProfile(content, defender))
      ) {
        return { ok: false, reason: "command.noTarget" };
      }
      const distance = chebyshevDistance(position, defender.position);
      if (command.type === "aim") {
        if (!defender.actor) {
          return { ok: false, reason: "command.noTarget" };
        }
        if (
          !seesCombatTarget(content, location, actor, defender.position, at, fullbright, weather)
        ) {
          return { ok: false, reason: "command.notVisible" };
        }
        const gun = heldGun(content, actor);
        if (gun && isSeized(gun.item)) {
          return { ok: false, reason: "command.seized" };
        }
        if (gun && !gun.item.loaded) {
          return { ok: false, reason: "command.emptyMagazine" };
        }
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
        (!zone ||
          !seesCombatTarget(content, location, actor, defender.position, at, fullbright, weather))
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
        const amount = Math.min(
          weapon.capacity - loaded,
          ammoAvailable(actor, weapon.ammo),
          weapon.reloadMode === "single" ? 1 : weapon.capacity,
        );
        const finishing = actor.combat?.reloadItem === gun.id;
        return amount > 0
          ? { ok: true, action: { type: "reload", from, gun, weapon, amount, finishing } }
          : { ok: false, reason: "command.noAmmo" };
      }
      if (isSeized(gun)) {
        return { ok: false, reason: "command.seized" };
      }
      if (loaded === 0) {
        return { ok: false, reason: "command.emptyMagazine" };
      }
      const entity =
        typeof command.target === "number" ? location.entities[command.target] : undefined;
      const target =
        typeof command.target === "number"
          ? entity && (entity.actor || explosiveProfile(content, entity)) && entity.position
          : command.target;
      if (!target || chebyshevDistance(from, target) === 0) {
        return { ok: false, reason: "command.invalidShotTarget" };
      }
      if (!isInBounds(location, target)) {
        return { ok: false, reason: "command.outsideMap" };
      }
      if (chebyshevDistance(from, target) > farShotLimit(weapon)) {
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
          !seesCombatTarget(content, location, actor, target, at, fullbright, weather)
        ) {
          return { ok: false, reason: "command.invalidZone" };
        }
        if (chebyshevDistance(from, target) > aimedRange(weapon)) {
          return { ok: false, reason: "command.tooFarToAim" };
        }
        // The aim taken a turn before makes the shot longer; from cover the hand is steady at once.
        if (
          actor.combat?.aim?.target !== entity?.id &&
          !shootsFromCover(content, location, from, target)
        ) {
          return { ok: false, reason: "command.notAimed" };
        }
      }
      return { ok: true, action: { type: "fire", gun, weapon, line, target, zone } };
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
  const cover =
    "range" in weapon && partialCover(content, state.location, from.position, to.position);
  const profile = attackProfile(
    content,
    actor,
    defender,
    weapon,
    chebyshevDistance(from.position, to.position),
    action.zone,
    "range" in weapon &&
      !isLitFor(
        content,
        state.location,
        lightField(
          content,
          state.location,
          at,
          undefined,
          undefined,
          localWeather(content, state.core, state.location),
        ),
        actor,
        to.position,
        actor.id === state.core.playerId && state.core.fullbright === true,
      ),
    !!cover,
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
    const nameKey = cover && tileAt(content, state.location, cover)?.nameKey;
    return nameKey && rolled.roll <= profile.clean + profile.graze + COVER_PENALTY
      ? [
          { type: "attackMissed", ...participants, cover: { position: cover, nameKey } },
          // The furniture does not hold forever.
          ...strikeFixture(state, content, spatial, actor, cover, rng.roll(...weapon.dice)).filter(
            (event) => event.type !== "fixtureStruck" || event.broken,
          ),
        ]
      : [{ type: "attackMissed", ...participants }];
  }

  damage = defender.invulnerable ? 0 : damage;
  const hpLost = Math.min(health.hp, damage);
  const held = special ? undefined : slotItem(actor, "hand");
  const heldTemplate = held && content.items?.[held.templateId];
  const weaponId =
    held && heldTemplate && "weapon" in heldTemplate && heldTemplate.weapon === weapon
      ? held.templateId
      : undefined;
  health.hp = Math.max(0, health.hp - damage);
  const events: GameEvent[] = [
    {
      type: "damageTaken",
      ...participants,
      amount: damage,
      hpLost,
      ...(weaponId && { weapon: weaponId }),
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
  if ("range" in weapon) {
    shedDebris(state, content, defender.templateId, to.position, from.position, damage, rng);
  }
  if (health.hp === 0) {
    events.push(
      ...removeActor(state, content, spatial, to, rng, actor.id, {
        cause: {
          kind: "attack",
          ...(from.templateId && { creature: from.templateId }),
          ...(weaponId && { weapon: weaponId }),
        },
      }),
    );
  } else {
    const maxHp = zone?.injury && maximumHealth(content, defender);
    const severity =
      maxHp && woundSeverity(quality, damage, maxHp, !!action.zone, zone?.weakness === "weak");
    if (zone && severity && defender.actor && !defender.invulnerable) {
      events.push(...inflictWound(state, content, defender as Actor, zone, severity, actor.id));
      if (!("range" in weapon)) {
        shedDebris(state, content, defender.templateId, to.position, from.position, damage, rng);
      }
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

function applyShot(
  {
    gun,
    weapon,
    line,
    zone,
  }: Pick<Extract<PreparedAction, { type: "fire" }>, "gun" | "weapon" | "line" | "zone">,
  from: Point,
  actor: Actor,
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  rng: Rng,
  trace: Trace | undefined,
  present?: ActionObserver,
  impact?: ImpactReaction,
): GameEvent[] {
  const at = state.core.time;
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
  const shot: ShotFired = {
    type: "shotFired",
    actor: actor.id,
    at,
    shooter,
    weapon: gun.templateId,
    ...line,
  };
  const events: GameEvent[] = [shot];
  function finishShot(): GameEvent[] {
    if (
      events.some(
        (event) =>
          event.actor === actor.id &&
          ((event.type === "damageTaken" && event.target.id !== actor.id) ||
            (event.type === "blastDamage" && event.subject.id !== actor.id && event.amount > 0)),
      )
    ) {
      events[0] = { ...shot, hit: true };
    }
    return events;
  }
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
        impact,
        { shot, cause: { kind: "blast", explosive: weapon.ammo, weapon: gun.templateId } },
      ),
    );
    return finishShot();
  }
  present?.(state.location, { kind: "shot", shot });
  if (content.noise && (line.impact.kind === "terrain" || line.impact.kind === "object")) {
    events.push({
      type: "noiseEmitted",
      actor: actor.id,
      at,
      kind: "impact",
      position: line.impact.position,
      loudness: content.noise.loudness.impact,
    });
  }
  for (const point of line.trajectory) {
    const glass = tileAt(content, state.location, point)?.destructible;
    if (glass?.fragile) {
      events.push(...strikeFixture(state, content, spatial, actor, point, glass.hp, present));
    }
  }
  if (line.impact.kind === "cell") {
    const tile = tileAt(content, state.location, line.impact.position);
    if (tile?.destructible?.shootable && !tile.passable && !tile.destructible.fragile) {
      const { position } = line.impact;
      const damage = rng.roll(...weapon.dice);
      events.push(...strikeFixture(state, content, spatial, actor, position, damage, present));
    } else if (tile?.light && tile.destructible) {
      const destroyed = damageTerrain(
        state,
        content,
        actor.id,
        line.impact.position,
        rng.roll(...weapon.dice),
      );
      if (destroyed) {
        events.push(destroyed);
      }
    }
  }
  if (line.impact.kind === "terrain") {
    const position = line.impact.position;
    const partition = tileAt(content, state.location, position)?.destructible;
    if (partition?.partition) {
      events.push(...strikePartition(state, content, actor.id, position, partition.hp));
    } else if (partition?.shootable) {
      const damage = rng.roll(...weapon.dice);
      events.push(...strikeFixture(state, content, spatial, actor, position, damage, present));
    }
  }
  if (line.impact.kind === "object") {
    const target = state.location.entities[line.impact.target];
    if (target?.terminal) {
      const destroyed = damageTerminal(state, content, actor.id, target, rng.roll(...weapon.dice));
      if (destroyed) {
        events.push(destroyed);
      }
    }
    const damage =
      target?.object && damageExplosive(state, content, actor.id, target, rng.roll(...weapon.dice));
    if (damage) {
      events.push(damage.event);
      if (damage.blast) {
        events.push(
          ...detonate(
            state,
            content,
            spatial,
            actor,
            line.impact.position,
            damage.blast,
            rng,
            present,
            impact,
            { cause: { kind: "blast", explosive: damage.event.object, weapon: gun.templateId } },
          ),
        );
      }
    }
    return finishShot();
  }
  const defender =
    line.impact.kind === "actor" ? state.location.entities[line.impact.target] : undefined;
  if (defender?.health && defender.position) {
    const hit = applyAttack(
      {
        from: shooter,
        to: combatant(defender, defender.position),
        defender,
        health: defender.health,
        weapon,
        zone,
      },
      actor,
      state,
      content,
      spatial,
      rng,
      trace,
    );
    events.push(...(impact?.(hit) ?? hit));
  }
  return finishShot();
}

function apply(
  action: PreparedAction,
  actor: Actor,
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  rng: Rng,
  trace: Trace | undefined,
  present?: ActionObserver,
  impact?: ImpactReaction,
): GameEvent[] {
  const at = state.core.time;
  switch (action.type) {
    case "toggleLight": {
      if (action.item.lit) {
        delete action.item.lit;
      } else {
        action.item.lit = true;
      }
      return [{ type: "lightToggled", actor: actor.id, at, enabled: action.item.lit === true }];
    }
    case "wait": {
      return [{ type: "actorWaited", actor: actor.id, at }];
    }
    case "shout": {
      return action.warning && actor.position
        ? [
            {
              type: "territoryWarned",
              actor: actor.id,
              at,
              subject: combatant(actor, actor.position),
              textKey: action.warning,
            },
          ]
        : [];
    }
    case "rest": {
      return [{ type: "actorRested", actor: actor.id, at }];
    }
    case "sleep": {
      return [{ type: "actorFellAsleep", actor: actor.id, at }];
    }
    case "move": {
      const { from, to, push } = action;
      leaveBloodTrail(state, content, actor, from, rng);
      actor.position = to;
      if (actor.combat) {
        delete actor.combat.aim;
        delete actor.combat.preparation;
      }
      spatial.move(actor.id, from, to);
      const events: GameEvent[] = [
        { type: "actorMoved", actor: actor.id, at, from: { ...from }, to: { ...to }, walked: true },
      ];
      events.push(...enterFacilityRoom(state, actor));
      if (push) {
        push.object.position = push.to;
        events.push({ type: "objectPushed", actor: actor.id, at });
      }
      if (action.flee && actor.combat?.morale !== "flee") {
        events.push({ type: "actorFled", actor: actor.id, at, runner: combatant(actor, to) });
      }
      const surroundings = { state, content, spatial, rng, present, impact };
      events.push(...stepOnMine(surroundings, actor), ...noticeMines(surroundings, actor));
      return events;
    }
    case "swap": {
      const { from, to, follower } = action;
      leaveBloodTrail(state, content, actor, from, rng);
      leaveBloodTrail(state, content, follower, to, rng);
      actor.position = to;
      follower.position = from;
      spatial.add(actor.id, to);
      spatial.add(follower.id, from);
      for (const entity of [actor, follower]) {
        if (entity.combat) {
          delete entity.combat.aim;
          delete entity.combat.preparation;
        }
      }
      const surroundings = { state, content, spatial, rng, present, impact };
      return [
        { type: "actorMoved", actor: actor.id, at, from, to, walked: true },
        { type: "actorMoved", actor: follower.id, at, from: to, to: from },
        ...enterFacilityRoom(state, actor),
        ...stepOnMine(surroundings, actor),
        ...noticeMines(surroundings, actor),
      ];
    }
    case "strikePartition": {
      if (actor.combat) {
        delete actor.combat.aim;
      }
      const fragile = tileAt(content, state.location, action.target)?.destructible;
      if (fragile?.fragile) {
        return strikeFixture(state, content, spatial, actor, action.target, fragile.hp, present);
      }
      if (fragile?.blow) {
        const damage = rng.roll(...action.weapon.dice);
        return [
          {
            type: "noiseEmitted",
            actor: actor.id,
            at,
            kind: "impact",
            position: { ...action.target },
            loudness: fragile.blow.loudness,
          },
          ...strikeFixture(state, content, spatial, actor, action.target, damage, present),
        ];
      }
      return strikePartition(
        state,
        content,
        actor.id,
        action.target,
        rng.roll(...action.weapon.dice),
      );
    }
    case "attack": {
      if (!action.defender.actor) {
        const damage = damageExplosive(
          state,
          content,
          actor.id,
          action.defender,
          rng.roll(...action.weapon.dice),
        );
        return damage
          ? [
              damage.event,
              ...(damage.blast
                ? detonate(
                    state,
                    content,
                    spatial,
                    actor,
                    action.to.position,
                    damage.blast,
                    rng,
                    present,
                    impact,
                    { cause: { kind: "blast", explosive: damage.event.object } },
                  )
                : []),
            ]
          : [];
      }
      return applyAttack(action, actor, state, content, spatial, rng, trace);
    }
    case "aim": {
      (actor.combat ??= {}).aim = {
        target: action.to.id,
        stacks: action.stacks,
        position: { ...action.to.position },
      };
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
      present?.(state.location, { kind: "special", shape: special.shape, subject: from, cells });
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
          if (!canStandAt(content, state.location, point) || spatial.actorAt(point) !== undefined) {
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
      const { gun, weapon, target } = action;
      const rounds = shotsPerAction(weapon, gun.loaded ?? 0);
      const calledTarget =
        action.line.impact.kind === "actor" ? action.line.impact.target : undefined;
      const events: GameEvent[] = [];
      for (let round = 0; round < rounds; round += 1) {
        const from = actor.position;
        if (!from || !state.location.entities[actor.id] || chebyshevDistance(from, target) === 0) {
          break;
        }
        const line =
          round === 0
            ? action.line
            : lineOfFire(content, state.location, (point) => spatial.actorAt(point), from, target);
        const hit =
          line.impact.kind === "actor" ? state.location.entities[line.impact.target] : undefined;
        if (
          round > 0 &&
          actor.id !== state.core.playerId &&
          hit &&
          !areHostile(content, actor, hit, state.core, state.location.entities)
        ) {
          break;
        }
        const zone = hit?.id === calledTarget ? action.zone : undefined;
        const misfire = misfireChance(ageOf(gun));
        if (misfire > 0 && rng.chance(misfire)) {
          // The dud is thrown out of the chamber, and a burst breaks off.
          gun.loaded = (gun.loaded ?? 0) - 1;
          events.push({
            type: "weaponMisfired",
            actor: actor.id,
            at,
            owner: combatant(actor, from),
            item: gun.templateId,
          });
          break;
        }
        events.push(
          ...applyShot(
            { gun, weapon, line, zone },
            from,
            actor,
            state,
            content,
            spatial,
            rng,
            trace,
            present,
            impact,
          ),
        );
      }
      return events;
    }
    case "reload": {
      const { from, gun, weapon, amount, finishing } = action;
      if (weapon.reloadMode === "staged" && !finishing) {
        (actor.combat ??= {}).reloadItem = gun.id;
        return [{ type: "weaponReloadStarted", actor: actor.id, at }];
      }
      if (actor.combat) {
        delete actor.combat.reloadItem;
      }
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
  present?: ActionObserver,
  impact?: ImpactReaction,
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
    delete actor.combat.reloadItem;
    delete actor.combat.evaded;
    actor.actor.nextActAt = scheduledAt(100);
    return { ok: true, events: [{ type: "actorStaggered", actor: actor.id, at: state.core.time }] };
  }
  if (
    actor.combat?.preparation &&
    command.type !== "releaseAttack" &&
    !plan?.frightenedByLight &&
    !plan?.evadingBlast
  ) {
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
    case "throw": {
      const result = prepareThrow(state, content, actor, command, present);
      if (!result.ok) {
        return result;
      }
      nextActAt = scheduledAt(result.cost);
      events = result.apply({ state, content, spatial, rng: new Rng(random), present, impact });
      break;
    }
    case "disarm": {
      const result = prepareDisarm(state, content, actor, command);
      if (!result.ok) {
        return result;
      }
      nextActAt = scheduledAt();
      events = result.apply({ state, content, spatial, rng: new Rng(random), present, impact });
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
    case "shout":
    case "toggleLight":
    case "rest":
    case "sleep":
    case "move":
    case "swap":
    case "attack":
    case "aim":
    case "prepareAttack":
    case "releaseAttack":
    case "fire":
    case "reload": {
      const weather = localWeather(content, state.core, state.location);
      const validation = validate(
        state.location,
        content,
        spatial,
        actor,
        command,
        state.core.time,
        actor.id === state.core.playerId && state.core.fullbright === true,
        weather,
      );
      if (!validation.ok) {
        return validation;
      }
      const { action } = validation;
      nextActAt = scheduledAt(
        action.type === "move" && state.location.id === state.core.world?.overworld
          ? Math.round(
              ((tileAt(content, state.location, action.to)?.travelMinutes ?? 25) *
                TICKS_PER_MINUTE *
                (100 + weatherModifier(content, weather, "travelExtra"))) /
                100,
            )
          : action.type === "strikePartition"
            ? weaponCost(content, actor, action.weapon, "attack")
            : action.type === "fire" || action.type === "attack"
              ? weaponCost(content, actor, action.weapon, "attack") +
                // A shot at a part of the body is paid for by the aim before it.
                (action.zone && action.type === "attack" ? CALLED_ATTACK_COST : 0)
              : action.type === "reload"
                ? reloadStepCost(content, actor, action.weapon, action.finishing)
                : action.type === "aim"
                  ? weaponCost(content, actor, action.weapon, "aim")
                  : action.type === "prepareAttack"
                    ? action.special.prepareCost
                    : action.type === "releaseAttack"
                      ? action.special.recoverCost
                      : action.type === "rest"
                        ? action.minutes === undefined
                          ? content.recovery?.rest
                          : action.minutes * TICKS_PER_MINUTE
                        : action.type === "sleep"
                          ? sleepDuration(new Rng(random))
                          : undefined,
        action.type === "rest" ||
          action.type === "sleep" ||
          (action.type === "move" && state.location.id === state.core.world?.overworld)
          ? 100
          : undefined,
      );
      events = apply(
        action,
        actor,
        state,
        content,
        spatial,
        new Rng(random),
        trace,
        present,
        impact,
      );
      if (actor.needs && (action.type === "move" || action.type === "swap")) {
        const fatigue = walkingFatigue(content, actor, nextActAt - state.core.time);
        if (fatigue > 0) {
          actor.needs.rest = Math.max(0, actor.needs.rest - fatigue);
          events.push(...updateNeedEffects(state, content, actor));
        }
      }
      break;
    }
    case "pickUp":
    case "drop":
    case "equip":
    case "copyBadges":
    case "unequip":
    case "unload":
    case "fit":
    case "unfit": {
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
  if (command.type !== "reload" && actor.combat) {
    delete actor.combat.reloadItem;
  }
  // After a shot the aim is taken anew.
  if (command.type === "fire" && actor.combat) {
    delete actor.combat.aim;
  }
  if (
    command.type === "attack" ||
    command.type === "fire" ||
    command.type === "reload" ||
    command.type === "releaseAttack"
  ) {
    actor.combat ??= {};
    actor.combat.busyUntil = Math.min(Number.MAX_SAFE_INTEGER, nextActAt + TICKS_PER_SECOND);
  } else if (actor.combat && (actor.combat.busyUntil ?? 0) <= state.core.time) {
    delete actor.combat.busyUntil;
  }
  if (actor.combat && nextActAt > previousActAt) {
    delete actor.combat.evaded;
    if (plan?.frightenedByLight || plan?.evadingBlast) {
      delete actor.combat.preparation;
    }
  }
  state.core.rng = random;
  if (actor.brain && plan) {
    actor.brain.memory = plan.memory;
    if (plan.hostileTo !== undefined && !actor.hostileTo?.includes(plan.hostileTo)) {
      (actor.hostileTo ??= []).push(plan.hostileTo);
    }
    if (plan.disturbed) {
      delete actor.activity;
    }
    if (plan.habit) {
      (state.core.flags ??= {})[plan.habit] = true;
    }
  }
  events.push(...companionSpeech(state, content, actor, plan?.speech));
  return { ok: true, events };
}
