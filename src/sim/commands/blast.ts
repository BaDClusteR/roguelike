import type { Point } from "../core/geometry";
import type { CoreState, Entity, GameView, LocationState } from "../state/state";
import type { BlastCause } from "../state/statistics";
import type { Corpse } from "../state/blood";
import { creatureTemplate, DEFAULT_CREATURE_MASS } from "../templates";
import { shedDebris } from "./debris";
import { cellIndex, neighbors } from "../core/grid";
import type { Rng } from "../core/rng";
import type { Combatant, GameEvent } from "../events/event";
import type { SpecialShape } from "../state/combat";
import { blastDamage, blastRings, explosiveProfile } from "../rules/blast";
import { effectiveStats } from "../rules/combat";
import { corpseContainer } from "../rules/corpses";
import { SMOKE_DURATION, SMOKE_MAX_DENSITY, smokeDensity } from "../rules/smoke";
import { tileAt } from "../rules/terrain";
import { placeItem } from "../rules/items";
import { isDead } from "../rules/ordnance";
import type { SpatialIndex } from "../state/spatial-index";
import type { BlastProfile, ContentRegistry } from "../templates";
import { combatant, removeActor } from "./actor-death";
import { bloodFromBlast, bloodProfile, scorchBlood } from "./blood";
import { retaliate } from "./hostility";
import { applyImpulse } from "./impulse";
import type { DeepReadonly } from "../state/readonly";
import { chargeAt, discharge } from "./discharge";
import { damageTerminal } from "./terminal-damage";
import { damageTerrain } from "./terrain-damage";

export function scorchBlastSurfaces(
  content: ContentRegistry,
  location: LocationState,
  points: readonly Point[],
  covered: ReadonlyMap<number, number>,
): void {
  const soot = (location.soot ??= {});
  for (const point of points) {
    const tile = tileAt(content, location, point);
    if (tile?.stainSurface && tile.light?.kind !== "fire") {
      soot[cellIndex(point, location.width)] = true;
    }
    if (tile?.passable) {
      for (const neighbor of neighbors(location, point)) {
        const index = cellIndex(neighbor, location.width);
        if (!covered.has(index) && tileAt(content, location, neighbor)?.stainSurface === "wall") {
          soot[index] = true;
        }
      }
    }
  }
}

export type ShotFired = Extract<GameEvent, { type: "shotFired" }>;

export type ActionVisual =
  | { readonly kind: "shot"; readonly shot: ShotFired; readonly detonates?: true }
  | {
      readonly kind: "blast";
      readonly center: Point;
      readonly ring: readonly Point[];
      readonly distance: number;
      readonly look?: "shrapnel";
    }
  | {
      readonly kind: "special";
      readonly shape: SpecialShape;
      readonly subject: Combatant;
      readonly cells: readonly Point[];
    }
  | { readonly kind: "discharge"; readonly center: Point; readonly cells: readonly Point[] };

export type ActionObserver = (
  location: DeepReadonly<LocationState>,
  visual?: ActionVisual,
  factions?: DeepReadonly<CoreState["factions"]>,
) => void;

export type ImpactReaction = (events: readonly GameEvent[]) => GameEvent[];
const MAX_CHAIN_DEPTH = 32;
const MAX_CHAIN_BLASTS = 128;

export function damageExplosive(
  state: GameView,
  content: ContentRegistry,
  source: number,
  target: Entity,
  amount: number,
): { event: Extract<GameEvent, { type: "objectDamaged" }>; blast?: BlastProfile } | undefined {
  const profile = explosiveProfile(content, target);
  if (!profile || !target.position || !target.health || !target.object || amount <= 0) {
    return;
  }
  target.health.hp -= amount;
  const destroyed = target.health.hp <= 0;
  if (destroyed) {
    delete state.location.entities[target.id];
  }
  return {
    event: {
      type: "objectDamaged",
      actor: source,
      at: state.core.time,
      object: target.object,
      position: target.position,
      destroyed,
    },
    blast: destroyed ? profile.blast : undefined,
  };
}

function destroyedByBlast(
  content: ContentRegistry,
  subject: Pick<Corpse, "templateId">,
  force: number,
  distance: number,
  radius: number,
): boolean {
  const mass = creatureTemplate(content, subject.templateId)?.mass ?? DEFAULT_CREATURE_MASS;
  return mass * (radius + 1) <= force * 10_000 * (radius + 1 - distance);
}

function throwCorpse(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  corpse: Corpse,
  origin: Point,
  force: number,
  rng: Rng,
): void {
  const body: Entity = { id: 0, position: corpse.position, templateId: corpse.templateId };
  applyImpulse(state, content, spatial, body, origin, force * 2, rng);
  corpse.position = body.position!;
  corpse.charred = true;
  delete corpse.leak;
}

export function detonate(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  source: Entity,
  center: Point,
  explosion: BlastProfile,
  rng: Rng,
  present?: ActionObserver,
  impact?: ImpactReaction,
  { shot, cause = { kind: "blast" } }: { shot?: ShotFired; cause?: BlastCause } = {},
): GameEvent[] {
  const { location, core } = state;
  const at = core.time;
  const events: GameEvent[] = [];
  const pending = [{ center, explosion, depth: 0, cause }];
  present?.(location, shot && { kind: "shot", shot, detonates: true });

  for (let index = 0; index < pending.length; index += 1) {
    const { center: origin, explosion: profile, depth, cause } = pending[index]!;
    const enqueue = (point: Point, blast: BlastProfile, explosive: BlastCause["explosive"]) => {
      if (depth < MAX_CHAIN_DEPTH && pending.length < MAX_CHAIN_BLASTS) {
        pending.push({
          center: point,
          explosion: blast,
          depth: depth + 1,
          cause: { ...cause, ...(explosive && { explosive }) },
        });
      }
    };
    const { radius, damage, edgePercent, terrainDamage } = profile;
    const rings = blastRings(content, location, origin, radius);
    const covered = new Map(
      rings.flatMap((ring, distance) =>
        ring.map((point) => [cellIndex(point, location.width), distance] as const),
      ),
    );

    const subjects = Object.values(location.entities).flatMap((entity) => {
      const distance = entity.position && covered.get(cellIndex(entity.position, location.width));
      return distance === undefined ? [] : [{ entity, distance }];
    });
    const corpses = Object.entries(location.corpses ?? {}).flatMap(([id, corpse]) => {
      const distance = covered.get(cellIndex(corpse.position, location.width));
      return distance === undefined ? [] : [{ id: Number(id), corpse, distance }];
    });
    const wave: GameEvent[] = [];
    let destroyed = 0;
    rings.forEach((ring, distance) => {
      const firstEvent = wave.length;
      const force = blastDamage(profile.force, distance, radius, edgePercent);
      const impactDamage = blastDamage(damage, distance, radius, edgePercent);
      const terrainForce = blastDamage(terrainDamage, distance, radius, edgePercent);
      for (const [id, scheduled] of Object.entries(location.scheduled ?? {})) {
        if (covered.get(cellIndex(scheduled.position, location.width)) === distance) {
          delete location.scheduled![Number(id)];
          enqueue(scheduled.position, scheduled.blast, scheduled.item);
        }
      }
      if (location.scheduled && !Object.keys(location.scheduled).length) {
        delete location.scheduled;
      }
      // A laid mine goes off with its neighbour, unless rust has already killed it.
      for (const [id, mine] of Object.entries(location.mines ?? {})) {
        const next = content.items?.[mine.templateId]?.explosion;
        if (
          next &&
          !isDead(content.items?.[mine.templateId], mine) &&
          covered.get(cellIndex(mine.position, location.width)) === distance
        ) {
          delete location.mines![Number(id)];
          enqueue(mine.position, next, mine.templateId);
        }
      }
      if (location.mines && !Object.keys(location.mines).length) {
        delete location.mines;
      }
      for (const point of ring) {
        scorchBlood(location, content, point, origin);
        const charged = chargeAt(state, content, point);
        const change = damageTerrain(state, content, source.id, point, terrainForce);
        if (change) {
          wave.push(change);
          destroyed += 1;
          if (charged) {
            wave.push(...discharge(state, content, spatial, source, point, charged));
          }
        }
      }
      scorchBlastSurfaces(content, location, ring, covered);
      const until = Math.min(Number.MAX_SAFE_INTEGER, at + SMOKE_DURATION);
      for (const point of ring) {
        if (until > at && tileAt(content, location, point)?.passable) {
          const index = cellIndex(point, location.width);
          const smoke = (location.smoke ??= {});
          const emitted = blastDamage(SMOKE_MAX_DENSITY, distance, radius, 38);
          const density = Math.min(SMOKE_MAX_DENSITY, emitted + smokeDensity(smoke[index], at));
          smoke[index] = { density, until };
          if (tileAt(content, location, point)?.light?.kind !== "fire") {
            (location.soot ??= {})[index] = true;
          }
        }
      }
      for (const { entity, distance: band } of subjects) {
        if (band !== distance || !entity.position) {
          continue;
        }
        const point = entity.position;
        const badge = content.traces?.materials.badge;
        if (badge && entity.staff) {
          for (const item of entity.inventory?.items ?? []) {
            if (item.templateId === badge) {
              item.charred = true;
            }
          }
        }
        if (entity.item) {
          const template = content.items?.[entity.item.templateId];
          const next = !isDead(template, entity.item) && template?.explosion;
          if (next) {
            delete location.entities[entity.id];
            enqueue(point, next, entity.item.templateId);
          } else {
            if (distance > Math.floor(radius / 3)) {
              applyImpulse(state, content, spatial, entity, origin, force, rng);
            }
            if (entity.item.templateId === badge) {
              entity.item.charred = true;
            } else if (entity.position === point) {
              delete location.entities[entity.id];
            }
          }
        } else if (entity.terminal) {
          const destroyed = damageTerminal(state, content, source.id, entity, impactDamage);
          if (destroyed) {
            wave.push(destroyed);
          }
        } else if (entity.object) {
          entity.soot = true;
          const result = damageExplosive(state, content, source.id, entity, impactDamage);
          if (result) {
            wave.push(result.event);
            if (result.blast) {
              enqueue(point, result.blast, entity.object);
            }
          }
        } else if (entity.actor && entity.health) {
          const amount = entity.invulnerable
            ? 0
            : Math.max(0, impactDamage - effectiveStats(content, entity).armor);
          if (entity.id !== source.id) {
            retaliate(state, content, source, entity);
          }
          const subject = combatant(entity, point);
          const hpLost = Math.min(entity.health.hp, amount);
          entity.health.hp = Math.max(0, entity.health.hp - amount);
          wave.push({ type: "blastDamage", actor: source.id, at, subject, amount, hpLost, cause });
          if (entity.health.hp === 0) {
            const destroyed = destroyedByBlast(content, entity, force, distance, radius);
            const blood = bloodProfile(content, entity);
            if (blood) {
              bloodFromBlast(
                state,
                content,
                point,
                origin,
                destroyed ? radius : Math.min(radius, 2),
                blood.color,
                destroyed ? blood.volume : Math.ceil(blood.volume / 4),
                rng,
              );
            }
            shedDebris(
              state,
              content,
              entity.templateId,
              point,
              origin,
              destroyed ? amount : Math.ceil(amount / 3),
              rng,
              rings.slice(distance).flat(),
            );
            wave.push(
              ...removeActor(state, content, spatial, subject, rng, source.id, {
                leaveCorpse: !destroyed,
                impulse: { origin, force },
                cause,
              }),
            );
            const corpse = location.corpses?.[entity.id];
            if (corpse) {
              throwCorpse(state, content, spatial, corpse, origin, force, rng);
            }
          } else if (!entity.invulnerable) {
            if (amount && profile.stagger) {
              (entity.combat ??= {}).staggered = true;
            }
            shedDebris(
              state,
              content,
              entity.templateId,
              point,
              origin,
              Math.ceil(amount / 3),
              rng,
              ring,
            );
            wave.push(...applyImpulse(state, content, spatial, entity, origin, force, rng));
          }
        }
      }
      for (const { id, corpse, distance: band } of corpses) {
        if (band !== distance) {
          continue;
        }
        const { position, leak } = corpse;
        const belongings = corpseContainer(location, corpse);
        const destroyed = destroyedByBlast(content, corpse, force, distance, radius);
        if (leak) {
          bloodFromBlast(
            state,
            content,
            position,
            origin,
            destroyed ? radius : Math.min(radius, 2),
            leak.color,
            destroyed ? leak.remaining : Math.ceil(leak.remaining / 4),
            rng,
          );
        }
        if (destroyed) {
          shedDebris(
            state,
            content,
            corpse.templateId,
            position,
            origin,
            impactDamage,
            rng,
            rings.slice(distance).flat(),
          );
          delete location.corpses![id];
          if (belongings) {
            delete location.entities[belongings.id];
            for (const item of belongings.inventory?.items ?? []) {
              placeItem(content, location, position, item);
            }
          }
        } else {
          throwCorpse(state, content, spatial, corpse, origin, force, rng);
          if (belongings) {
            belongings.position = corpse.position;
          }
        }
      }
      if (impact) {
        wave.push(...impact(wave.splice(firstEvent)));
      }
      present?.(location, {
        kind: "blast",
        center: origin,
        ring,
        distance,
        ...(profile.look && { look: profile.look }),
      });
    });
    events.push(
      { type: "explosion", actor: source.id, at, center: origin, rings, destroyed },
      ...wave,
    );
  }
  return events;
}
