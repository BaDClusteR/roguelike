import type { Point } from "../core/geometry";
import { cellIndex, isInBounds } from "../core/grid";
import type { DeepReadonly } from "../state/readonly";
import type { Entity, LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { locationVision } from "../rules/vision";

export const CAMERA_TURN_DEGREES = 15;
export const CAMERA_RANGE = 12;

export function cameraFeeds(location: DeepReadonly<Pick<LocationState, "entities">>) {
  return Object.values(location.entities)
    .flatMap((entity) =>
      entity.camera && entity.position
        ? [{ id: entity.id, position: entity.position, channel: entity.camera.channel }]
        : [],
    )
    .sort((a, b) => a.channel - b.channel);
}

export function surveillanceVision(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  camera: DeepReadonly<Entity>,
  at: number,
) {
  if (!camera.position || !camera.camera) {
    return;
  }
  const origin = camera.position;
  const angle = camera.camera.angle;
  const vision = locationVision(content, location, origin, CAMERA_RANGE, at);
  return {
    origin,
    distanceAt: vision.distanceAt,
    remembered: (point: Point) =>
      isInBounds(location, point)
        ? camera.camera?.seen?.[cellIndex(point, location.width)]
        : undefined,
    canSee(point: Point) {
      if (!vision.canSee(point)) {
        return false;
      }
      const x = point.x - origin.x;
      const y = point.y - origin.y;
      if (x === 0 && y === 0) {
        return true;
      }
      const direction = (Math.atan2(x, -y) * 180) / Math.PI;
      const separation = ((direction - angle + 540) % 360) - 180;
      return Math.abs(separation) <= 45;
    },
  };
}

export function rememberSurveillance(
  content: ContentRegistry,
  location: LocationState,
  source: Entity,
  at: number,
): void {
  const view = surveillanceVision(content, location, source, at);
  if (!view || !source.camera) {
    return;
  }
  const seen = (source.camera.seen ??= {});
  for (let y = view.origin.y - CAMERA_RANGE; y <= view.origin.y + CAMERA_RANGE; y += 1) {
    for (let x = view.origin.x - CAMERA_RANGE; x <= view.origin.x + CAMERA_RANGE; x += 1) {
      if (view.canSee({ x, y })) {
        const cell = cellIndex({ x, y }, location.width);
        seen[cell] = location.tiles[cell]!;
      }
    }
  }
}

export type SurveillanceView = NonNullable<ReturnType<typeof surveillanceVision>>;
