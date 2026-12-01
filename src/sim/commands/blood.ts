import { bresenhamLine, DIRECTIONS, step } from "../core/geometry";
import type { Point } from "../core/geometry";
import { cellIndex, neighbors } from "../core/grid";
import { Rng } from "../core/rng";
import { TICKS_PER_SECOND } from "../core/time";
import { blastRings } from "../rules/blast";
import { maximumHealth } from "../rules/combat";
import { tileAt } from "../rules/terrain";
import { BLOOD_CELL_CAPACITY } from "../state/blood";
import type { BloodColor, Corpse } from "../state/blood";
import type { Entity, GameView, LocationState } from "../state/state";
import { creatureTemplate, DEFAULT_CREATURE_MASS } from "../templates";
import type { ContentRegistry } from "../templates";

function bloodProfile(content: ContentRegistry, entity: Entity) {
  const template = creatureTemplate(content, entity.templateId);
  const blood = template?.blood;
  return (
    blood && {
      color: blood.color,
      volume:
        blood.volume ?? Math.max(2, Math.round((template.mass ?? DEFAULT_CREATURE_MASS) / 3600)),
    }
  );
}

function stain(
  location: LocationState,
  content: ContentRegistry,
  point: Point,
  color: BloodColor,
  amount: number,
  rng: Rng,
): void {
  const surface = tileAt(content, location, point)?.stainSurface;
  if (!surface || amount <= 0) {
    return;
  }
  const blood = (location.blood ??= {});
  function add(cell: Point, quantity: number): number {
    const index = cellIndex(cell, location.width);
    const previous = blood[index];
    const deposited = Math.min(quantity, BLOOD_CELL_CAPACITY - (previous?.amount ?? 0));
    if (deposited > 0) {
      blood[index] = { color, amount: (previous?.amount ?? 0) + deposited };
    }
    return quantity - deposited;
  }
  let remaining = add(point, amount);
  if (surface !== "floor" || remaining === 0) {
    return;
  }
  const nearby = neighbors(location, point).filter(
    (cell) =>
      tileAt(content, location, cell)?.stainSurface === "floor" &&
      (blood[cellIndex(cell, location.width)]?.amount ?? 0) < BLOOD_CELL_CAPACITY,
  );
  while (remaining > 0 && nearby.length > 0) {
    const offset = rng.int(0, nearby.length - 1);
    const [cell] = nearby.splice(offset, 1);
    remaining = add(cell!, remaining);
  }
}

export function bloodFromHit(
  state: GameView,
  content: ContentRegistry,
  victim: Entity,
  position: Point,
  source: Point,
  damage: number,
  spread: number,
  rng: Rng,
): void {
  const profile = bloodProfile(content, victim);
  if (!profile || damage <= 0) {
    return;
  }
  const previous = bresenhamLine(source, position).at(-2) ?? source;
  const dx = position.x - previous.x;
  const dy = position.y - previous.y;
  const direction = DIRECTIONS.findIndex((value) => {
    const forward = step(position, value);
    return forward.x === position.x + dx && forward.y === position.y + dy;
  });
  const amount = Math.min(profile.volume, Math.ceil(damage / 2));
  const lanes = Math.min(3, spread, amount);
  const offsets = [0, 1, -1];
  for (let lane = 0; lane < lanes; lane += 1) {
    const index = (direction + (offsets[lane] ?? 0) + DIRECTIONS.length) % DIRECTIONS.length;
    const forward = direction >= 0 ? step(position, DIRECTIONS[index]!) : position;
    const point = tileAt(content, state.location, forward)?.stainSurface ? forward : position;
    const drops = Math.floor(amount / lanes) + Number(lane < amount % lanes);
    stain(state.location, content, point, profile.color, drops, rng);
  }

  const at = state.core.time;
  if (victim.health?.hp && damage >= 2) {
    startBleeding(victim, at, (2 + Math.min(damage, 6)) * TICKS_PER_SECOND);
  }
}

export function startBleeding(entity: Entity, at: number, duration: number): void {
  if (at === Number.MAX_SAFE_INTEGER) {
    return;
  }
  const until = Math.min(Number.MAX_SAFE_INTEGER, at + duration);
  entity.bleeding = {
    until: Math.max(until, entity.bleeding?.until ?? at),
    nextAt: entity.bleeding?.nextAt ?? Math.min(until, at + TICKS_PER_SECOND),
  };
}

export function leaveBloodTrail(
  state: GameView,
  content: ContentRegistry,
  entity: Entity,
  from: Point,
  rng: Rng,
): void {
  const template = creatureTemplate(content, entity.templateId);
  if (!template?.blood || !entity.health) {
    return;
  }
  const critical = entity.health.hp * 4 <= (maximumHealth(content, entity) ?? entity.health.hp);
  const bleeding = (entity.bleeding?.until ?? 0) > state.core.time;
  const woundedFlee =
    entity.combat?.morale === "flee" && entity.effects?.some(({ wound }) => !!wound);
  if (critical || woundedFlee || (bleeding && rng.chance(25))) {
    stain(state.location, content, from, template.blood.color, 1, rng);
  }
}

export function bloodFromBlast(
  state: GameView,
  content: ContentRegistry,
  victim: Entity,
  position: Point,
  rng: Rng,
): void {
  const profile = bloodProfile(content, victim);
  if (!profile) {
    return;
  }
  const { location } = state;
  const rings = blastRings(content, location, position, profile.volume >= 15 ? 3 : 2);
  const acceptsBlood = (point: Point) => !!tileAt(content, location, point)?.stainSurface;
  const close = rings.slice(0, 2).flat().filter(acceptsBlood);
  const distant = rings.slice(2).flat().filter(acceptsBlood);
  const spray = rng.shuffle(distant).slice(0, Math.min(profile.volume, 3));
  const dots = Math.min(profile.volume, 8);
  const rest = rng.shuffle([...close, ...distant.filter((point) => !spray.includes(point))]);
  for (const point of [...spray, ...rest].slice(0, dots)) {
    stain(location, content, point, profile.color, profile.volume >= 15 ? rng.int(2, 3) : 1, rng);
  }
}
export function recordCorpse(
  state: GameView,
  content: ContentRegistry,
  entity: Entity,
  position: Point,
): void {
  const template = creatureTemplate(content, entity.templateId);
  if (!template) {
    return;
  }
  const corpse: Corpse = { position: { ...position }, templateId: template.id };
  const at = state.core.time;
  const profile = bloodProfile(content, entity);
  if (profile && at < Number.MAX_SAFE_INTEGER) {
    corpse.leak = {
      color: profile.color,
      remaining: profile.volume,
      nextAt: Math.min(Number.MAX_SAFE_INTEGER, at + TICKS_PER_SECOND),
    };
  }
  (state.location.corpses ??= {})[entity.id] = corpse;
}

export function nextBloodTick(location: LocationState): number {
  let next = Infinity;
  for (const entity of Object.values(location.entities)) {
    if (entity.bleeding) {
      next = Math.min(next, entity.bleeding.nextAt);
    }
  }
  for (const corpse of Object.values(location.corpses ?? {})) {
    if (corpse.leak) {
      next = Math.min(next, corpse.leak.nextAt);
    }
  }
  return next;
}

export function advanceBlood(state: GameView, content: ContentRegistry): void {
  const { location, core } = state;
  const at = core.time;
  const rng = new Rng(core.rng);
  for (const entity of Object.values(location.entities)) {
    const wound = entity.bleeding;
    if (!wound || wound.nextAt > at) {
      continue;
    }
    const profile = creatureTemplate(content, entity.templateId)?.blood;
    if (profile && entity.position) {
      stain(location, content, entity.position, profile.color, 1, rng);
    }
    if (at >= wound.until || !profile) {
      delete entity.bleeding;
    } else {
      wound.nextAt = Math.min(wound.until, at + TICKS_PER_SECOND);
    }
  }
  for (const corpse of Object.values(location.corpses ?? {})) {
    const leak = corpse.leak;
    if (!leak || leak.nextAt > at) {
      continue;
    }
    const amount = Math.min(3, leak.remaining);
    stain(location, content, corpse.position, leak.color, amount, rng);
    leak.remaining -= amount;
    if (leak.remaining === 0 || at === Number.MAX_SAFE_INTEGER) {
      delete corpse.leak;
    } else {
      leak.nextAt = Math.min(Number.MAX_SAFE_INTEGER, at + TICKS_PER_SECOND);
    }
  }
}
