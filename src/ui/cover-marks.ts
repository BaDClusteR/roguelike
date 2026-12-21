import type { Translator } from "../i18n";
import type { Point } from "../sim/core/geometry";
import { bresenhamLine, chebyshevDistance } from "../sim/core/geometry";
import { cellIndex, cellPoint, isInBounds } from "../sim/core/grid";
import type { EntityId } from "../sim/core/ids";
import type { Game } from "../sim/game";
import { coverFrom } from "../sim/rules/cover";
import { heldGun } from "../sim/rules/items";
import { distanceMap } from "../sim/rules/pathfinding";
import { isSeized } from "../sim/rules/rust";
import { tileAt } from "../sim/rules/terrain";
import type { DeepReadonly } from "../sim/state/readonly";
import type { Entity } from "../sim/state/state";
import type { ContentRegistry } from "../sim/templates";
import { creatureTemplate } from "../sim/templates";
import { activityOf } from "../sim/rules/activity";
import type { ColorId } from "./theme";
import type { LookLine } from "./screens/look-card";

/** Marks appear this many steps around the hero: farther ones will not be reached in time. */
export const COVER_REACH = 3;

interface CoverContext {
  readonly game: Game;
  readonly content: ContentRegistry;
  readonly isThreat: (id: EntityId) => boolean;
}

export interface Shooter {
  readonly id: EntityId;
  readonly position: Point;
  readonly nameKey: string;
}

export interface CoverMark {
  readonly point: Point;
  /** "hidden": none of them sees the cell; "safe": covered from all; "partly": from some. */
  readonly kind: "hidden" | "safe" | "partly";
}

export const coverTone: Readonly<Record<CoverMark["kind"], ColorId>> = {
  hidden: "hero",
  safe: "ok",
  partly: "warn",
};

/** The enemies in sight who can shoot. Without them cover is of no use and nothing is marked. */
export function shootersInSight({ game, content, isThreat }: CoverContext): Shooter[] {
  const { location, core } = game.state;
  return Object.values(location.entities).flatMap((entity) => {
    const morale = entity.combat?.morale;
    return entity.position &&
      entity.actor &&
      entity.health &&
      entity.id !== core.playerId &&
      hasGun(content, entity) &&
      morale !== "surrender" &&
      morale !== "flee" &&
      isThreat(entity.id) &&
      game.isVisible(entity.position) &&
      activityOf(content, entity, core.time, location) !== "sleep"
      ? [
          {
            id: entity.id,
            position: entity.position,
            nameKey:
              creatureTemplate(content, entity.templateId)?.nameKey ?? "creature.unknown.name",
          },
        ]
      : [];
  });
}

/** A calm one keeps the gun in a holster, but it will not stay there. */
function hasGun(content: ContentRegistry, entity: DeepReadonly<Entity>): boolean {
  const held = heldGun(content, entity);
  const guns = held
    ? [held.item]
    : (entity.inventory?.items ?? []).filter(
        ({ templateId, loaded }) => loaded && content.items?.[templateId]?.kind === "ranged",
      );
  return guns.some((item) => !isSeized(item));
}

/** From how many of the shooters the cell is covered. */
export function coverCount(
  { game, content }: CoverContext,
  shooters: readonly Shooter[],
  cell: Point,
): number {
  const { location } = game.state;
  return shooters.filter(
    ({ position }) => coverFrom(content, location, position, cell).kind !== "none",
  ).length;
}

/** Places worth running to: next to something to hide behind and only a few steps away. */
export function coverMarks(context: CoverContext, shooters: readonly Shooter[]): CoverMark[] {
  const { game, content } = context;
  const { location, core } = game.state;
  const from = location.entities[core.playerId]?.position;
  if (!from || !shooters.length) {
    return [];
  }
  const known = (point: Point) =>
    isInBounds(location, point) && !!location.explored[cellIndex(point, location.width)];
  const open = (point: Point) =>
    known(point) &&
    !!tileAt(content, location, point)?.passable &&
    game.actorAt(point) === undefined;
  return [...distanceMap(location, from, open, COVER_REACH).keys()].flatMap((index) => {
    const point = cellPoint(index, location.width);
    const kinds = shooters.map(
      ({ position }) => coverFrom(content, location, position, point).kind,
    );
    const covered = kinds.filter((kind) => kind !== "none").length;
    if (!covered || !besideCover(context, point)) {
      return [];
    }
    return [
      {
        point,
        kind:
          covered < kinds.length
            ? "partly"
            : kinds.every((kind) => kind === "full")
              ? "hidden"
              : "safe",
      } as const,
    ];
  });
}

function besideCover({ game, content }: CoverContext, { x, y }: Point): boolean {
  const { location } = game.state;
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      const tile = tileAt(content, location, { x: x + dx, y: y + dy });
      if (tile && !tile.passable && (tile.cover || !tile.transparent)) {
        return true;
      }
    }
  }
  return false;
}

export interface CoverLine {
  /** Cells the bullet flies over on its way to the examined cell. */
  readonly cells: readonly Point[];
  readonly covered: boolean;
  readonly by?: Point;
}

export function coverLines(
  { game, content }: CoverContext,
  shooters: readonly Shooter[],
  cell: Point,
): CoverLine[] {
  const { location } = game.state;
  return shooters
    .filter(({ position }) => chebyshevDistance(position, cell) > 0)
    .map(({ position }) => {
      const cover = coverFrom(content, location, position, cell);
      const path = bresenhamLine(position, cell).slice(1, -1);
      const stop = cover.kind === "full" ? cover.by : undefined;
      const end = stop ? path.findIndex(({ x, y }) => x === stop.x && y === stop.y) : path.length;
      return {
        cells: path.slice(0, end),
        covered: cover.kind !== "none",
        ...(cover.by && { by: cover.by }),
      };
    });
}

/** The same answer in words, for the card of the examined cell. */
export function coverWords(
  { game, content }: CoverContext,
  text: Translator,
  shooters: readonly Shooter[],
  cell: Point,
): LookLine[] {
  const { location } = game.state;
  return shooters.flatMap(({ position, nameKey }) => {
    const { kind, by } = coverFrom(content, location, position, cell);
    const name = by && tileAt(content, location, by)?.nameKey;
    return [
      { text: text.t("look.cover.from", { name: nameKey }), tone: "hostile" },
      {
        text:
          kind === "partial" && name
            ? text.t("look.cover.partial", { name })
            : text.t(`look.cover.${kind === "partial" ? "some" : kind}`),
        tone: kind === "none" ? "danger" : kind === "full" ? "hero" : "ok",
      },
    ] satisfies LookLine[];
  });
}
