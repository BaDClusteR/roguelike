import { chebyshevDistance } from "../core/geometry";
import type { Point } from "../core/geometry";
import { isInBounds } from "../core/grid";
import type { Rng } from "../core/rng";
import type { GameEvent } from "../events/event";
import { effectiveStats } from "../rules/combat";
import { placeItem } from "../rules/items";
import {
  disarmBlastChance,
  disarmChance,
  dudChance,
  knowsMine,
  mineAt,
  noticeChance,
  NOTICE_REACH,
  ordnanceOf,
  sidestepChance,
  spoilChance,
} from "../rules/ordnance";
import { SEIZED_AGE } from "../rules/rust";
import { canStandAt, hasLineOfSight, tileAt } from "../rules/terrain";
import { bodyZones } from "../rules/wounds";
import type { ItemTemplateId } from "../state/items";
import type { SpatialIndex } from "../state/spatial-index";
import type { Actor, Entity, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { combatant } from "./actor-death";
import { detonate } from "./blast";
import type { ActionObserver, ImpactReaction } from "./blast";
import type { DisarmCommand, RejectedCommand } from "./command";
import { applyImpulse } from "./impulse";
import { inflictWound } from "./wounds";

interface Surroundings {
  readonly state: GameView;
  readonly content: ContentRegistry;
  readonly spatial: SpatialIndex;
  readonly rng: Rng;
  readonly present?: ActionObserver;
  readonly impact?: ImpactReaction;
}

const NORTH: Point = { x: 0, y: -1 };
const DIRECTIONS: readonly Point[] = [
  { x: 0, y: -1 },
  { x: 1, y: -1 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
  { x: -1, y: 1 },
  { x: -1, y: 0 },
  { x: -1, y: -1 },
];

/** The torn limb: the arms of whoever held the charge, the legs of whoever stepped on it. */
function tearLimb(
  { state, content }: Surroundings,
  victim: Entity,
  limb: "hands" | "feet",
  source: Entity,
): GameEvent[] {
  if (!victim.actor || !victim.health || victim.health.hp <= 0 || !victim.position) {
    return [];
  }
  const zone = bodyZones(content, victim).find((candidate) => candidate.limb === limb);
  return zone ? inflictWound(state, content, victim as Actor, zone, "heavy", source.id) : [];
}

/** A blast right where someone stands, which throws them the given way. */
function blastUnder(
  surroundings: Surroundings,
  victim: Entity,
  source: Entity,
  item: ItemTemplateId,
  away: Point | undefined,
  limb: "hands" | "feet",
): GameEvent[] {
  const { state, content, spatial, rng, present, impact } = surroundings;
  const center = victim.position;
  const blast = content.items?.[item]?.explosion;
  if (!center || !blast) {
    return [];
  }
  const events = detonate(state, content, spatial, source, center, blast, rng, present, impact, {
    cause: { kind: "blast", explosive: item },
  });
  if (victim.position && victim.health && victim.health.hp > 0) {
    if (away) {
      const origin = { x: victim.position.x - away.x, y: victim.position.y - away.y };
      events.push(...applyImpulse(state, content, spatial, victim, origin, blast.force, rng));
    }
    events.push(...tearLimb(surroundings, victim, limb, source));
  }
  return events;
}

/**
 * A charge going off in the right hand throws its holder to the left and back, or straight back
 * when there is a wall on the left.
 */
export function burstInHand(
  surroundings: Surroundings,
  holder: Actor,
  item: ItemTemplateId,
  facing: Point,
): GameEvent[] {
  const { state, content } = surroundings;
  const at = state.core.time;
  const from = holder.position;
  if (!from) {
    return [];
  }
  const ahead = facing.x || facing.y ? { x: Math.sign(facing.x), y: Math.sign(facing.y) } : NORTH;
  const back = { x: -ahead.x, y: -ahead.y };
  // To the left of someone who looks north is the west.
  const left = { x: ahead.y, y: -ahead.x };
  const leftBack = { x: Math.sign(back.x + left.x), y: Math.sign(back.y + left.y) };
  const clear = (direction: Point) => {
    const point = { x: from.x + direction.x, y: from.y + direction.y };
    return isInBounds(state.location, point) && canStandAt(content, state.location, point);
  };
  const away = clear(leftBack) ? leftBack : back;
  return [
    {
      type: "ordnanceFailed",
      actor: holder.id,
      at,
      item,
      failure: "inHand",
      position: { ...from },
    },
    ...blastUnder(surroundings, holder, holder, item, away, "hands"),
  ];
}

function removeMine({ location }: GameView, id: number): void {
  delete location.mines![id];
  if (!Object.keys(location.mines!).length) {
    delete location.mines;
  }
}

/** With every step the Courier may make out the mines ahead: the closer, the likelier. */
export function noticeMines({ state, content, rng }: Surroundings, walker: Actor): GameEvent[] {
  const { location, core } = state;
  const from = walker.position;
  if (walker.id !== core.playerId || !from || !location.mines) {
    return [];
  }
  const attention = effectiveStats(content, walker).attention ?? 0;
  const events: GameEvent[] = [];
  for (const mine of Object.values(location.mines)) {
    const distance = chebyshevDistance(from, mine.position);
    if (
      distance <= NOTICE_REACH &&
      !knowsMine(core.playerId, mine) &&
      hasLineOfSight(
        from,
        mine.position,
        (point) => !tileAt(content, location, point)?.transparent,
      ) &&
      rng.chance(noticeChance(attention, distance))
    ) {
      mine.noticed = true;
      events.push({
        type: "mineNoticed",
        actor: walker.id,
        at: core.time,
        position: { ...mine.position },
      });
    }
  }
  return events;
}

/** Someone has stepped into a cell with a mine. */
export function stepOnMine(surroundings: Surroundings, walker: Actor): GameEvent[] {
  const { state, rng } = surroundings;
  const { location, core } = state;
  const at = core.time;
  const position = walker.position;
  const found = position && mineAt(location, position);
  if (!found || !position) {
    return [];
  }
  const { id, mine } = found;
  // Whoever has laid a mine knows where not to press.
  if (mine.owner === walker.id) {
    return [];
  }
  // Beasts and those who run for their lives do not look under their feet.
  if (walker.id === core.playerId) {
    const dexterity = effectiveStats(surroundings.content, walker).dexterity;
    if (rng.chance(sidestepChance(dexterity, !!mine.noticed))) {
      const noticed = !!mine.noticed;
      location.mines![id]!.noticed = true;
      return [
        { type: "mineSidestepped", actor: walker.id, at, position: { ...position }, noticed },
      ];
    }
  }
  removeMine(state, id);
  const age = mine.age ?? 0;
  if (rng.chance(dudChance(age))) {
    // It only clicks: what is left of it lies there as rusty iron.
    placeItem(surroundings.content, location, position, {
      id,
      templateId: mine.templateId,
      count: 1,
      age: Math.max(age, SEIZED_AGE),
    });
    return [
      {
        type: "ordnanceFailed",
        actor: walker.id,
        at,
        item: mine.templateId,
        failure: "click",
        position: { ...position },
      },
    ];
  }
  const owner = (mine.owner !== undefined && location.entities[mine.owner]) || walker;
  const free = DIRECTIONS.filter((direction) => {
    const point = { x: position.x + direction.x, y: position.y + direction.y };
    return (
      isInBounds(location, point) &&
      canStandAt(surroundings.content, location, point) &&
      surroundings.spatial.actorAt(point) === undefined
    );
  });
  const away = free.length ? rng.pick(free) : undefined;
  return [
    {
      type: "mineTriggered",
      actor: walker.id,
      at,
      item: mine.templateId,
      subject: combatant(walker, position),
    },
    ...blastUnder(surroundings, walker, owner, mine.templateId, away, "feet"),
  ];
}

export function prepareDisarm(
  state: GameView,
  content: ContentRegistry,
  actor: Actor,
  command: DisarmCommand,
): { ok: true; apply: (surroundings: Surroundings) => GameEvent[] } | RejectedCommand {
  const { location } = state;
  const from = actor.position;
  if (!from || !isInBounds(location, command.target)) {
    return { ok: false, reason: "command.noTarget" };
  }
  if (chebyshevDistance(from, command.target) > 1) {
    return { ok: false, reason: "command.outOfReach" };
  }
  const found = mineAt(location, command.target);
  if (!found || ordnanceOf(content.items?.[found.mine.templateId]) !== "mine") {
    return { ok: false, reason: "command.noMine" };
  }
  return {
    ok: true,
    apply(surroundings) {
      const { rng } = surroundings;
      const at = state.core.time;
      const { id, mine } = found;
      const technique = effectiveStats(content, actor).technique ?? 0;
      const position = { ...mine.position };
      const report = (outcome: "safe" | "spoiled" | "held"): GameEvent => ({
        type: "mineDisarmed",
        actor: actor.id,
        at,
        item: mine.templateId,
        position,
        outcome,
      });
      // The hands of whoever has laid the mine remember how it was done.
      const own = mine.owner === actor.id;
      if (own || rng.chance(disarmChance(technique, mine.age ?? 0))) {
        const spoiled = !own && rng.chance(spoilChance(technique));
        const age = spoiled ? Math.max(mine.age ?? 0, SEIZED_AGE) : mine.age;
        removeMine(state, id);
        placeItem(content, location, position, {
          id,
          templateId: mine.templateId,
          count: 1,
          ...(age && { age }),
        });
        return [report(spoiled ? "spoiled" : "safe")];
      }
      if (!rng.chance(disarmBlastChance(technique, mine.tries ?? 0))) {
        // Whoever works on a mine knows where it is by now.
        const left = location.mines![id]!;
        left.tries = (left.tries ?? 0) + 1;
        if (actor.id === state.core.playerId) {
          left.noticed = true;
        }
        return [report("held")];
      }
      removeMine(state, id);
      const blast = content.items?.[mine.templateId]?.explosion;
      if (!blast) {
        return [];
      }
      const events: GameEvent[] = [
        {
          type: "ordnanceFailed",
          actor: actor.id,
          at,
          item: mine.templateId,
          failure: "disarm",
          position,
        },
        ...detonate(
          state,
          content,
          surroundings.spatial,
          actor,
          position,
          blast,
          rng,
          surroundings.present,
          surroundings.impact,
          { cause: { kind: "blast", explosive: mine.templateId } },
        ),
      ];
      events.push(...tearLimb(surroundings, actor, "hands", actor));
      return events;
    },
  };
}

/** The step from a cell towards a point: where someone who throws there looks. */
export function facingTo(from: Point, to: Point): Point {
  const direction = { x: Math.sign(to.x - from.x), y: Math.sign(to.y - from.y) };
  return direction.x || direction.y ? direction : NORTH;
}

export type { Surroundings as MineSurroundings };
