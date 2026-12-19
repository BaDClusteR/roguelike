import { standsInWay } from "../sim/rules/terrain";
import type { Point } from "../sim/core/geometry";
import { cellIndex, cellPoint } from "../sim/core/grid";
import type { Game } from "../sim/game";
import { areHostile } from "../sim/rules/relations";
import { seededDoorCode } from "../sim/security/rules";
import { BLOOD_POOL_MIN, bloodFacing } from "../sim/state/blood";
import type { DeepReadonly } from "../sim/state/readonly";
import type { Entity } from "../sim/state/state";
import { creatureTemplate } from "../sim/templates";
import type { ContentRegistry } from "../sim/templates";
import { isRoomLightCircuit, MAIN_CIRCUIT } from "../sim/world/facility";
import type { DungeonPreviewFloor } from "../sim/world/generators/preview";
import { RETURN_VISIT } from "../sim/world/generators/route";
import { reachableCells } from "../sim/world/generators/sections";
import type { ExitKind } from "../sim/world/world";
import type { ColorId } from "../ui/terminal";
import { facilitySwitchAppearance } from "../ui/facility-switch";
import { bloodTones, isColorId } from "../ui/theme";
import { remainsGlyph } from "../ui/remains";
import { terrainGlyph } from "../ui/screens/terrain-glyph";

export interface MapCell {
  readonly ch: string;
  readonly color: ColorId;
  readonly background?: ColorId;
  readonly label: string;
  readonly priority: number;
  readonly actor?: true;
}

export interface MapEndpoint {
  readonly floor: number;
  readonly cell: number;
}

export interface MapLink {
  readonly method: "badge" | "code" | "key" | "power" | "lever";
  readonly target: MapEndpoint;
  readonly holder: MapEndpoint;
  readonly clue?: MapEndpoint;
  readonly code?: string;
  readonly circuit?: string;
}

export function sameEndpoint(a: MapEndpoint | undefined, b: MapEndpoint): boolean {
  return a?.floor === b.floor && a.cell === b.cell;
}

export function linkEndpoints(link: MapLink): MapEndpoint[] {
  return [...(link.clue ? [link.clue] : []), link.holder, link.target];
}

const exitGlyphs: Record<ExitKind, string> = {
  exit: "→",
  up: "<",
  down: ">",
  overworld: "↗",
  site: "◆",
  lift: "⇳",
};

function placedEntity(
  content: ContentRegistry,
  entity: DeepReadonly<Entity>,
  hostile: boolean,
  live: boolean,
): MapCell {
  const creature = creatureTemplate(content, entity.templateId);
  const item = entity.item && content.items?.[entity.item.templateId];
  const object = entity.object && content.objects?.[entity.object];
  const terminal = entity.terminal && content.terminals?.[entity.terminal];
  const template = creature || object || item;
  const glyph =
    object && entity.object === content.traces?.materials.remains
      ? remainsGlyph(content, entity, entity)
      : template && template.glyph;
  const color = glyph ? glyph.fg : undefined;
  const toggle =
    entity.controls && facilitySwitchAppearance(live, isRoomLightCircuit(entity.controls.circuit));
  const label = terminal
    ? terminal.nameKey
    : (toggle?.nameKey ?? ((template && template.nameKey) || "dev.inspect.entity"));
  return {
    ch: terminal ? "¤" : (toggle?.ch ?? ((glyph && glyph.ch) || "?")),
    color: terminal
      ? live
        ? "terminalLight"
        : "powerOff"
      : (toggle?.fg ??
        ((item && item.tone) ||
          (isColorId(color) ? color : entity.actor ? (hostile ? "hostile" : "neutral") : "text"))),
    label,
    priority: entity.controls || entity.schematic || terminal ? 4 : 3,
    ...(entity.actor && { actor: true }),
  };
}

export function inspectFloor(content: ContentRegistry, floor: DungeonPreviewFloor, game?: Game) {
  const { definition, plan } = floor;
  const location = game?.locations.get(definition.id);
  const { tiles, entities, power, facility } = location ?? floor;
  const doors = location?.doors ?? floor.doors;
  const core = game?.state.core;
  const hero = game?.state.location.entities[game.state.core.playerId];
  const livePlan = plan && core?.world?.facilities?.[plan.id];
  const {
    source: { width, height, depth },
    entry,
    exits,
  } = definition;
  const grid = { width, height, tiles };
  const at = (point: Point) => cellIndex(point, width);
  const on = (cell: number): MapEndpoint => ({ floor: depth, cell });
  const hasPower = (circuit: string) =>
    circuit === MAIN_CIRCUIT
      ? (livePlan?.mainOn ?? plan?.mainOn) === true
      : power?.[circuit] === true;
  const departure = facility?.traces?.departure;
  const badgeLocations = new Map<number, number>();
  const entitiesByCell = new Map<number, DeepReadonly<Entity>>();
  for (const entity of Object.values(entities)) {
    if (entity.id === core?.playerId || !entity.position) {
      continue;
    }
    const cell = at(entity.position);
    for (const item of entity.item ? [entity.item] : (entity.inventory?.items ?? [])) {
      if (item.protectedBadge && item.staff && item.staff.facility === facility?.id) {
        const person = (livePlan ?? plan)?.traces?.staff.find((p) => p.id === item.staff!.id);
        if (person?.work.level === definition.id) {
          badgeLocations.set(person.work.room, cell);
        }
      }
    }
    const prior = entitiesByCell.get(cell);
    if (!prior || entity.actor || (!prior.actor && !prior.object && !prior.terminal)) {
      entitiesByCell.set(cell, entity);
    }
  }
  const bodies = location ? Object.values(location.corpses ?? {}) : (floor.corpses ?? []);
  const corpses = new Map(bodies.map((body) => [at(body.position), body]));
  const blood = location ? location.blood : floor.blood;
  const soot = location ? location.soot : floor.soot;
  const exitsByCell = new Map(
    (location?.exits ? Object.values(location.exits) : exits).map((exit) => [
      at(exit.position),
      exit,
    ]),
  );
  const entryCell = at(entry);
  const cells = Array.from(tiles, (id, cell): MapCell => {
    const tile = content.tiles[id];
    const entity = entitiesByCell.get(cell);
    const exit = exitsByCell.get(cell);
    const door = doors[cell];
    if (cell === entryCell && !exit) {
      return { ch: "@", color: "hero", label: "dev.inspect.entry", priority: 6 };
    }
    if (exit || cell === departure) {
      return {
        ch: exitGlyphs[exit?.kind ?? "overworld"],
        color: exit?.powered && !hasPower(exit.powered.circuit) ? "powerOff" : "hero",
        label: `dev.inspect.exit.${exit?.kind ?? "overworld"}`,
        priority: 6,
      };
    }
    if (door) {
      const unpowered = door.powered && !hasPower(door.powered.circuit);
      return {
        ch: door.open ? "/" : "+",
        color: unpowered
          ? "powerOff"
          : door.badgeLock
            ? "badgeLock"
            : door.locked
              ? "warn"
              : "door",
        label: door.open
          ? "dev.inspect.openDoor"
          : door.badgeLock
            ? "ui.reader.door"
            : door.locked
              ? "dev.inspect.lockedDoor"
              : unpowered
                ? "dev.inspect.unpoweredDoor"
                : "dev.inspect.door",
        priority: door.locked || unpowered ? 5 : 2,
      };
    }
    const position = cellPoint(cell, width);
    const stain = bloodFacing(blood?.[cell], position);
    const tone = stain && (bloodTones[stain.color] ?? bloodTones["blood.red"]);
    const stained = tone && (stain?.scorched ? tone.residue : tone.fg);
    const background =
      stain && tile?.stainSurface === "floor" && stain.amount >= BLOOD_POOL_MIN
        ? tone?.bg
        : undefined;
    if (
      entity &&
      !(
        corpses.has(cell) &&
        entity.container &&
        (entity.templateId || entity.object === content.traces?.materials.corpse)
      )
    ) {
      const hostile = !!hero && !!entity.actor && areHostile(content, entity, hero, core, entities);
      const supply = entity.controls ?? entity.powered;
      return {
        ...placedEntity(content, entity, hostile, !supply || hasPower(supply.circuit)),
        background,
      };
    }
    const corpse = corpses.get(cell);
    if (corpse) {
      const glyph = remainsGlyph(content, corpse, entity);
      return {
        ch: glyph.ch,
        color: glyph.fg,
        background,
        label: "dev.inspect.corpse",
        priority: 2,
      };
    }
    const cache = id === floor.theme.cache?.wall;
    return {
      ch: (tile && terrainGlyph(content, grid, position, tile, () => true)) ?? " ",
      color:
        stained ??
        (soot?.[cell]
          ? "soot"
          : cache
            ? "warn"
            : isColorId(tile?.glyph?.fg)
              ? tile.glyph.fg
              : tile?.passable
                ? "floor"
                : "wall"),
      background,
      label: tile?.nameKey ?? "dev.inspect.terrain",
      priority: cache || stained || soot?.[cell] ? 2 : tile?.passable ? 1 : 0,
    };
  });
  const reachable = reachableCells(grid, entry, (cell) => {
    const door = doors[cell];
    if (door) {
      return door.open || (!door.locked && (!door.powered || hasPower(door.powered.circuit)));
    }
    const entity = entitiesByCell.get(cell);
    return (
      content.tiles[tiles[cell]!]?.passable === true &&
      !standsInWay(content, entity?.object) &&
      !entity?.terminal
    );
  });
  return {
    ...floor,
    tiles,
    doors,
    facility,
    power,
    width,
    height,
    depth,
    at,
    on,
    cells,
    entitiesByCell,
    badgeLocations,
    exitsByCell,
    reachable,
    hasPower,
  };
}

export type InspectedFloor = ReturnType<typeof inspectFloor>;

export function dungeonLinks(
  content: ContentRegistry,
  floors: readonly InspectedFloor[],
  seed: string,
): MapLink[] {
  const controls = floors.flatMap((floor) =>
    [...floor.entitiesByCell].flatMap(([cell, entity]) =>
      entity.controls ? [{ point: floor.on(cell), circuit: entity.controls.circuit }] : [],
    ),
  );
  return floors.flatMap((floor) => {
    const { doors, entitiesByCell, exitsByCell, facility, locks, on } = floor;
    const traced = (facility?.traces?.patterns ?? []).flatMap(({ dependency }) =>
      dependency ? [dependency] : [],
    );
    const links: MapLink[] = traced.map(({ method, barrier, holder, clue, code }) => ({
      method,
      target: on(barrier),
      holder: on(holder),
      clue: on(clue),
      code,
      circuit: method === "power" ? doors[barrier]?.powered?.circuit : undefined,
    }));
    for (const { door, control } of locks) {
      const codeKey = doors[door]?.codeLock?.codeKey;
      const code = codeKey && content.doorCodes?.[codeKey];
      links.push({
        method: codeKey ? "code" : "lever",
        target: on(door),
        holder: on(control),
        code: code && codeKey ? seededDoorCode(seed, codeKey, code) : undefined,
      });
    }
    function addPowerLink(cell: number, circuit: string): void {
      const target = on(cell);
      if (links.some((link) => sameEndpoint(link.target, target) && link.circuit === circuit)) {
        return;
      }
      const control = controls.find(
        (switchAt) =>
          switchAt.circuit === circuit &&
          (switchAt.point.floor === floor.depth || circuit === MAIN_CIRCUIT),
      );
      if (control) {
        links.push({ method: "power", target, holder: control.point, circuit });
      }
    }
    for (const [cell, door] of Object.entries(doors)) {
      if (door.badgeLock) {
        const key = floor.badgeLocations.get(door.badgeLock.room);
        if (key !== undefined) {
          links.push({ method: "badge", target: on(Number(cell)), holder: on(key) });
        }
      }
      if (door.powered) {
        addPowerLink(Number(cell), door.powered.circuit);
      }
    }
    for (const [cell, entity] of entitiesByCell) {
      if (entity.powered) {
        addPowerLink(cell, entity.powered.circuit);
      }
    }
    for (const [cell, exit] of exitsByCell) {
      if (exit.powered) {
        addPowerLink(cell, exit.powered.circuit);
      }
    }
    if (facility?.traces?.departure !== undefined) {
      addPowerLink(facility.traces.departure, MAIN_CIRCUIT);
    }
    return links;
  });
}

const heat = [
  "routeNear",
  "routeLime",
  "routeYellow",
  "routeGold",
  "routeOrange",
  "routeEmber",
  "routeFar",
] as const;

export function routeColor(cost: number, maximum: number): ColorId {
  if (cost === RETURN_VISIT) {
    return "routeReturn";
  }
  if (cost < 0) {
    return "faint";
  }
  if (cost === 0) {
    return "routeMain";
  }
  return heat[
    Math.min(heat.length - 1, Math.floor(Math.sqrt(cost / Math.max(1, maximum)) * heat.length))
  ]!;
}
