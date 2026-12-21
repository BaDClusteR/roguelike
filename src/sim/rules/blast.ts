import { distanceSquared } from "../core/geometry";
import type { Point } from "../core/geometry";
import type { EntityId } from "../core/ids";
import type { DeepReadonly } from "../state/readonly";
import type { Entity, LocationState } from "../state/state";
import type { ItemTemplateId } from "../state/items";
import type { BlastProfile, ContentRegistry } from "../templates";
import { hasLineOfSight, tileAt } from "./terrain";

type Terrain = DeepReadonly<Pick<LocationState, "width" | "height" | "tiles">>;

export interface ScheduledExplosion {
  readonly type: "explode";
  readonly at: number;
  readonly position: Point;
  readonly source: EntityId;
  readonly blast: BlastProfile;
  readonly item?: ItemTemplateId;
  /** The fuse burns down, but the charge stays silent. */
  readonly dud?: true;
  readonly age?: number;
}

export const MAX_BLAST_RADIUS = 24;

export function explosiveAt(
  content: ContentRegistry,
  entities: DeepReadonly<LocationState["entities"]>,
  position: Point,
) {
  return Object.values(entities).find(
    ({ object, position: where, health }) =>
      !!object &&
      !!content.objects?.[object]?.explosive &&
      !!health &&
      where?.x === position.x &&
      where.y === position.y,
  );
}

export function explosiveProfile(content: ContentRegistry, entity: DeepReadonly<Entity>) {
  return entity.object ? content.objects?.[entity.object]?.explosive : undefined;
}

export function validBlast(profile: BlastProfile): boolean {
  return (
    Number.isSafeInteger(profile.radius) &&
    profile.radius >= 0 &&
    profile.radius <= MAX_BLAST_RADIUS &&
    Number.isSafeInteger(profile.damage) &&
    profile.damage >= 1 &&
    Number.isSafeInteger(profile.force) &&
    profile.force >= 0 &&
    Number.isSafeInteger(profile.terrainDamage) &&
    profile.terrainDamage >= 0 &&
    Number.isSafeInteger(profile.edgePercent) &&
    profile.edgePercent >= 0 &&
    profile.edgePercent <= 100 &&
    (profile.stagger === undefined || profile.stagger === true) &&
    (profile.look === undefined || profile.look === "shrapnel")
  );
}

export function blastRings(
  content: ContentRegistry,
  terrain: Terrain,
  center: Point,
  radius: number,
): Point[][] {
  const rings = Array.from(
    { length: Math.min(radius, terrain.width + terrain.height - 2) + 1 },
    (): Point[] => [],
  );
  for (
    let y = Math.max(0, center.y - radius);
    y <= Math.min(terrain.height - 1, center.y + radius);
    y += 1
  ) {
    for (
      let x = Math.max(0, center.x - radius);
      x <= Math.min(terrain.width - 1, center.x + radius);
      x += 1
    ) {
      const point = { x, y };
      const squared = distanceSquared(center, point);
      if (
        squared > radius * radius ||
        !hasLineOfSight(
          center,
          point,
          (cell) => tileAt(content, terrain, cell)?.transparent !== true,
        )
      ) {
        continue;
      }
      let ring = 0;
      while (ring * ring < squared) {
        ring += 1;
      }
      rings[ring]!.push(point);
    }
  }
  return rings;
}

export function blastDamage(
  base: number,
  distance: number,
  radius: number,
  edgePercent: number,
): number {
  return radius === 0
    ? base
    : Math.round((base * (100 - ((100 - edgePercent) * distance) / radius)) / 100);
}
