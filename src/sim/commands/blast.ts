import type { Point } from "../core/geometry";
import { cellIndex, neighbors } from "../core/grid";
import type { Rng } from "../core/rng";
import type { GameEvent } from "../events/event";
import { blastDamage, blastRings } from "../rules/blast";
import { effectiveStats } from "../rules/combat";
import { SMOKE_DURATION, SMOKE_MAX_DENSITY, smokeDensity } from "../rules/smoke";
import { tileAt } from "../rules/terrain";
import type { SpatialIndex } from "../state/spatial-index";
import type { Actor, GameView, LocationState } from "../state/state";
import type { BlastProfile, ContentRegistry } from "../templates";
import { combatant, removeActor } from "./actor-death";
import { bloodFromBlast } from "./blood";
import { retaliate } from "./hostility";
import { applyImpulse } from "./impulse";
import type { DeepReadonly } from "../state/readonly";
import { damageTerrain } from "./terrain-damage";

function scorch(
  content: ContentRegistry,
  location: LocationState,
  points: readonly Point[],
  covered: ReadonlyMap<number, number>,
): void {
  const soot = (location.soot ??= {});
  for (const point of points) {
    const tile = tileAt(content, location, point);
    if (tile?.stainSurface) {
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

export type BlastObserver = (
  location: DeepReadonly<LocationState>,
  ring?: readonly Point[],
) => void;

export function detonate(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  source: Actor,
  center: Point,
  explosion: BlastProfile,
  rng: Rng,
  present?: BlastObserver,
): GameEvent[] {
  const { location, core } = state;
  const at = core.time;
  const events: GameEvent[] = [];
  const pending = [{ center, explosion }];
  present?.(location);

  for (let index = 0; index < pending.length; index += 1) {
    const { center: origin, explosion: profile } = pending[index]!;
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
    const wave: GameEvent[] = [];
    let destroyed = 0;
    rings.forEach((ring, distance) => {
      const force = blastDamage(profile.force, distance, radius, edgePercent);
      const impactDamage = blastDamage(damage, distance, radius, edgePercent);
      const terrainForce = blastDamage(terrainDamage, distance, radius, edgePercent);
      for (const point of ring) {
        const change = damageTerrain(state, content, source.id, point, terrainForce);
        if (change) {
          wave.push(change);
          destroyed += 1;
        }
      }
      scorch(content, location, ring, covered);
      const until = Math.min(Number.MAX_SAFE_INTEGER, at + SMOKE_DURATION);
      for (const point of ring) {
        if (until > at && tileAt(content, location, point)?.passable) {
          const index = cellIndex(point, location.width);
          const smoke = (location.smoke ??= {});
          const emitted = blastDamage(SMOKE_MAX_DENSITY, distance, radius, 38);
          const density = Math.min(SMOKE_MAX_DENSITY, emitted + smokeDensity(smoke[index], at));
          smoke[index] = { density, until };
        }
      }
      for (const { entity, distance: band } of subjects) {
        if (band !== distance || !entity.position) {
          continue;
        }
        const point = entity.position;
        if (entity.item) {
          const next = content.items?.[entity.item.templateId]?.explosion;
          if (next) {
            delete location.entities[entity.id];
            pending.push({ center: point, explosion: next });
          } else {
            if (distance > Math.floor(radius / 3)) {
              applyImpulse(state, content, spatial, entity, origin, force, rng);
            }
            if (entity.position === point) {
              delete location.entities[entity.id];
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
          entity.health.hp = Math.max(0, entity.health.hp - amount);
          wave.push({ type: "blastDamage", actor: source.id, at, subject, amount });
          if (entity.health.hp === 0) {
            bloodFromBlast(state, content, entity, point, rng);
            wave.push(...removeActor(state, content, spatial, subject, rng, source.id));
          } else if (!entity.invulnerable) {
            wave.push(...applyImpulse(state, content, spatial, entity, origin, force, rng));
          }
        }
      }
      for (const corpse of Object.values(location.corpses ?? {})) {
        if (covered.get(cellIndex(corpse.position, location.width)) === distance) {
          corpse.charred = true;
        }
      }
      present?.(location, ring);
    });
    events.push(
      { type: "explosion", actor: source.id, at, center: origin, rings, destroyed },
      ...wave,
    );
  }
  return events;
}
