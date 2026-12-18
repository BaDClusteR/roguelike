import { distanceSquared } from "../core/geometry";
import type { Point } from "../core/geometry";
import { cellIndex, cellPoint, neighbors } from "../core/grid";
import type { GridSize } from "../core/grid";
import type { FactionId, LocationId, TemplateId } from "../core/ids";
import { createRngState, deriveSeed, Rng } from "../core/rng";
import type { LocationState } from "../state/state";
import type { DeepReadonly } from "../state/readonly";
import type { ContentRegistry } from "../templates";
import { tileAt } from "../rules/terrain";
import type { DayPeriod } from "./schedule";
import type { GeneratorParams, LocationDefinition, LocationExit, WorldIndex } from "./world";
import { buildLocation } from "./build-location";

export const landscapeKinds = [
  "plain",
  "forest",
  "hill",
  "water",
  "ruins",
  "road",
  "mountain",
] as const;
export type LandscapeKind = (typeof landscapeKinds)[number];
export const siteKinds = ["settlement", "ruins", "wastes", "cave", "laboratory"] as const;
export type SiteKind = (typeof siteKinds)[number];
export type SiteId = `site.${string}`;

export interface Site {
  readonly id: SiteId;
  readonly kind: SiteKind;
  readonly position: Point;
  readonly location: LocationId;
  readonly faction?: FactionId;
  readonly population: number;
  known?: true;
}

export interface HistoryFact {
  readonly site: SiteId;
  readonly year: number;
  readonly key: string;
}

type SiteAnchor = Omit<Site, "position" | "known"> & {
  readonly near: Point;
  readonly exit: Point;
  readonly land: LandscapeKind;
  readonly shore?: true;
  readonly local?: { readonly nameKey: string; readonly entry: Point };
};

export interface OverworldRules extends GridSize {
  readonly id: LocationId;
  readonly nameKey: string;
  readonly landscape: Readonly<Record<LandscapeKind, number>>;
  readonly sites: readonly SiteAnchor[];
  readonly additionalSites?: readonly SiteAnchor[];
  readonly generators: Readonly<
    Partial<
      Record<
        SiteKind,
        {
          readonly default: GeneratorParams;
          readonly nearby?: Readonly<Partial<Record<LandscapeKind, GeneratorParams>>>;
        }
      >
    >
  >;
  readonly encounters: Readonly<
    Partial<
      Record<
        LandscapeKind,
        {
          readonly chance: number;
          readonly creature: TemplateId;
          readonly floor: number;
          readonly obstacle: number;
          /** At night somebody may be sleeping by a fire there instead of the usual guest. */
          readonly camp?: {
            readonly percent: number;
            readonly creature: TemplateId;
            readonly fire: number;
          };
        }
      >
    >
  >;
}

export function isSiteId(value: unknown): value is SiteId {
  return typeof value === "string" && /^site\.[\w.]+$/u.test(value);
}

export function siteAt(world: DeepReadonly<WorldIndex> | undefined, position: Point) {
  return Object.values(world?.sites ?? {}).find(
    (site) => distanceSquared(site.position, position) === 0,
  );
}

function reachable(size: GridSize, from: Point, passable: (point: Point) => boolean) {
  const frontier = [from];
  const previous = new Map([[cellIndex(from, size.width), -1]]);
  for (const point of frontier) {
    for (const next of neighbors(size, point)) {
      const index = cellIndex(next, size.width);
      if (!previous.has(index) && passable(next)) {
        previous.set(index, cellIndex(point, size.width));
        frontier.push(next);
      }
    }
  }
  return { frontier, previous };
}

function valueField({ width, height }: GridSize, spacing: number, rng: Rng): number[] {
  const columns = Math.ceil(width / spacing) + 1;
  const grid = Array.from({ length: columns * (Math.ceil(height / spacing) + 1) }, () =>
    rng.int(0, 100),
  );
  return Array.from({ length: width * height }, (_, index) => {
    const { x, y } = cellPoint(index, width);
    const corner = Math.floor(y / spacing) * columns + Math.floor(x / spacing);
    const dx = x % spacing;
    const dy = y % spacing;
    const a = grid[corner]! * (spacing - dx) + grid[corner + 1]! * dx;
    const b = grid[corner + columns]! * (spacing - dx) + grid[corner + columns + 1]! * dx;
    return Math.floor((a * (spacing - dy) + b * dy) / (spacing * spacing));
  });
}

const isLand = (kind: LandscapeKind) => kind !== "water" && kind !== "mountain";

function generateLandscape(size: GridSize, rng: Rng): LandscapeKind[] {
  const elevation = valueField(size, 6, rng);
  const moisture = valueField(size, 5, rng);
  const landscape: LandscapeKind[] = elevation.map((height, index) => {
    const { x, y } = cellPoint(index, size.width);
    const coast = Math.min(x, y, size.width - 1 - x, size.height - 1 - y);
    if (coast < 2 || height < 24 + Math.max(0, 18 - coast * 7)) {
      return "water";
    }
    if (height >= 79) {
      return "mountain";
    }
    if (height >= 62) {
      return "hill";
    }
    return moisture[index]! > 64 ? "forest" : "plain";
  });
  const at = (point: Point) => cellIndex(point, size.width);
  const land = (point: Point) => isLand(landscape[at(point)]!);
  const checked = new Set<number>();
  let largest: Point[] = [];
  for (let index = 0; index < landscape.length; index += 1) {
    if (!isLand(landscape[index]!) || checked.has(index)) {
      continue;
    }
    const { frontier } = reachable(size, cellPoint(index, size.width), land);
    for (const point of frontier) {
      checked.add(at(point));
    }
    if (frontier.length > largest.length) {
      largest = frontier;
    }
  }
  const keep = new Set(largest.map(at));
  return landscape.map((kind, index) => (isLand(kind) && !keep.has(index) ? "water" : kind));
}

function placeSites(rules: OverworldRules, landscape: LandscapeKind[], rng: Rng): Site[] {
  const at = (point: Point) => cellIndex(point, rules.width);
  const land = landscape.flatMap((kind, index) =>
    isLand(kind) ? [cellPoint(index, rules.width)] : [],
  );
  const sites: Site[] = [];
  for (const {
    id,
    kind,
    location,
    faction,
    population,
    near,
    land: preferred,
    shore,
  } of rules.sites) {
    const anchor = { x: near.x + rng.int(-3, 3), y: near.y + rng.int(-2, 2) };
    const open = land.filter((point) =>
      sites.every((site) => distanceSquared(site.position, point) >= 9),
    );
    const coast = (point: Point) =>
      !shore || neighbors(rules, point).some((cell) => landscape[at(cell)] === "water");
    const candidates = open.filter(coast);
    const preferredLand = candidates.filter((point) => landscape[at(point)] === preferred);
    const choices = preferredLand.length ? preferredLand : candidates.length ? candidates : open;
    const position = choices.reduce<Point | undefined>(
      (best, point) =>
        !best || distanceSquared(point, anchor) < distanceSquared(best, anchor) ? point : best,
      undefined,
    );
    if (!position) {
      throw new Error(`No overworld cell is available for ${id}.`);
    }
    landscape[at(position)] = preferred;
    sites.push({ id, kind, location, position, population, ...(faction && { faction }) });
  }
  return sites;
}

export function generateHistory(
  _landscape: readonly LandscapeKind[],
  sites: readonly Site[],
): { readonly sites: readonly Site[]; readonly facts: readonly HistoryFact[] } {
  return { sites, facts: [] };
}

export function installOverworld(
  world: WorldIndex,
  rules: OverworldRules,
  seed: string,
  start: LocationId,
): void {
  if (world.overworld || !rules.sites.some((site) => site.location === start)) {
    return;
  }
  const rng = new Rng(createRngState(deriveSeed(seed, "overworld")));
  const landscape = generateLandscape(rules, rng);
  const { sites, facts } = generateHistory(landscape, placeSites(rules, landscape, rng));
  const home = sites.find((site) => site.location === start)!;
  const generatorFor = ({ kind, position }: Site) => {
    const profiles = rules.generators[kind];
    if (!profiles) {
      return;
    }
    const nearby = neighbors(rules, position).map(
      (point) => landscape[cellIndex(point, rules.width)]!,
    );
    const alternate = landscapeKinds.find(
      (terrain) =>
        profiles.nearby?.[terrain] && nearby.filter((tile) => tile === terrain).length >= 3,
    );
    return (alternate && profiles.nearby?.[alternate]) ?? profiles.default;
  };
  const generators = new Map(sites.map((site) => [site.id, generatorFor(site)]));
  home.known = true;
  const at = (point: Point) => cellIndex(point, rules.width);
  const occupied = new Set(sites.map(({ position }) => at(position)));
  // The roads follow existing dry routes and retain the terrain at the destinations.
  for (let i = 1; i < sites.length; i += 1) {
    const previous = reachable(rules, sites[i - 1]!.position, (point) =>
      isLand(landscape[at(point)]!),
    ).previous;
    let cursor = at(sites[i]!.position);
    while (cursor >= 0) {
      if (!occupied.has(cursor)) {
        landscape[cursor] = "road";
      }
      cursor = previous.get(cursor) ?? -1;
    }
  }

  const exits: LocationExit[] = [];
  for (const site of sites) {
    const anchor = rules.sites.find(({ id }) => id === site.id)!;
    const source = generators.get(site.id);
    const target =
      world.locations[site.location] ??
      (anchor.local &&
        source && {
          ...anchor.local,
          source,
          id: site.location,
          kind: "outdoor" as const,
          lighting: "outdoor" as const,
          exits: [],
          revision: 0,
          generated: false,
        });
    if (!target) {
      throw new Error(`Missing local map for ${site.id}.`);
    }
    world.locations[site.location] = {
      ...target,
      exits: [
        ...target.exits,
        {
          kind: "overworld",
          position: anchor.exit,
          destination: rules.id,
          arrival: site.position,
        },
      ],
    };
    exits.push({
      kind: "site",
      position: site.position,
      destination: site.location,
      arrival: anchor.exit,
    });
  }
  const features = landscape.flatMap((kind, index) =>
    kind === "water" ? [] : [{ ...cellPoint(index, rules.width), tile: rules.landscape[kind] }],
  );
  world.locations[rules.id] = {
    id: rules.id,
    nameKey: rules.nameKey,
    kind: "overworld",
    lighting: "outdoor",
    source: {
      kind: "map",
      map: {
        id: rules.id,
        width: rules.width,
        height: rules.height,
        background: rules.landscape.water,
        areas: [],
        features,
      },
    },
    entry: home.position,
    exits,
    generated: false,
    revision: 0,
  };
  world.overworld = rules.id;
  world.sites = Object.fromEntries(sites.map((site) => [site.id, site]));
  world.history = [...facts];
  appendOverworldSites(world, rules);
}

export function appendOverworldSites(
  world: WorldIndex,
  rules: OverworldRules,
): readonly LocationExit[] {
  const atlas = world.locations[rules.id];
  if (world.overworld !== rules.id || atlas?.source.kind !== "map") {
    return [];
  }
  const { width, tiles } = buildLocation(atlas.source.map);
  const occupied = new Set(atlas.exits.map(({ position }) => cellIndex(position, width)));
  const sites = { ...world.sites };
  const exits: LocationExit[] = [];
  for (const {
    id,
    kind,
    location,
    faction,
    population,
    near,
    land,
    exit,
  } of rules.additionalSites ?? []) {
    const target = world.locations[location];
    if (
      sites[id] ||
      !target ||
      target.exits.some(({ position }) => distanceSquared(position, exit) === 0)
    ) {
      continue;
    }
    const candidates = Array.from(tiles.keys()).filter(
      (cell) =>
        !occupied.has(cell) &&
        tiles[cell] !== rules.landscape.water &&
        tiles[cell] !== rules.landscape.mountain,
    );
    const requested = candidates.filter((cell) => tiles[cell] === rules.landscape[land]);
    const best = (requested.length > 0 ? requested : candidates)
      .map((cell) => cellPoint(cell, width))
      .sort((a, b) => distanceSquared(a, near) - distanceSquared(b, near))[0];
    if (!best) {
      continue;
    }
    occupied.add(cellIndex(best, width));
    sites[id] = { id, kind, location, population, position: best, ...(faction ? { faction } : {}) };
    exits.push({ kind: "site", position: best, destination: location, arrival: exit });
    world.locations[location] = {
      ...target,
      exits: [
        ...target.exits,
        { kind: "overworld", position: exit, destination: rules.id, arrival: best },
      ],
    };
  }
  if (exits.length > 0) {
    world.locations[rules.id] = { ...atlas, exits: [...atlas.exits, ...exits] };
    world.sites = sites;
  }
  return exits;
}

export function installOverworldExit(
  world: WorldIndex,
  location: LocationState,
  content: ContentRegistry,
): void {
  const entry = world.locations[location.id];
  const exit = entry?.exits.find(({ kind }) => kind === "overworld");
  if (
    !entry ||
    !exit ||
    Object.values(location.exits ?? {}).some(({ kind }) => kind === "overworld")
  ) {
    return;
  }
  const candidates = [
    exit.position,
    ...neighbors(location, exit.position),
    entry.entry,
    ...neighbors(location, entry.entry),
  ];
  const position =
    candidates.find(
      (point) =>
        tileAt(content, location, point)?.passable &&
        !location.exits?.[cellIndex(point, location.width)],
    ) ??
    Array.from(location.tiles, (_, i) => cellPoint(i, location.width)).find(
      (point) =>
        tileAt(content, location, point)?.passable &&
        !location.exits?.[cellIndex(point, location.width)],
    );
  if (!position) {
    return;
  }
  const replacement = { ...exit, position };
  (location.exits ??= {})[cellIndex(position, location.width)] = replacement;
  if (distanceSquared(position, exit.position) !== 0 && world.overworld) {
    world.locations[location.id] = {
      ...entry,
      exits: entry.exits.map((other) => (other === exit ? replacement : other)),
    };
    const atlas = world.locations[world.overworld]!;
    world.locations[world.overworld] = {
      ...atlas,
      exits: atlas.exits.map((other) =>
        other.destination === location.id ? { ...other, arrival: position } : other,
      ),
    };
  }
}

export function encounterLocation(
  rules: OverworldRules,
  location: LocationState,
  at: Point,
  period: DayPeriod,
  time: number,
  seed: string,
  force: boolean,
): LocationDefinition | undefined {
  const terrain = landscapeKinds.find(
    (kind) => rules.landscape[kind] === location.tiles[cellIndex(at, location.width)],
  );
  const profile = (terrain && rules.encounters[terrain]) ?? (force && rules.encounters.plain);
  if (!profile) {
    return;
  }
  const rng = new Rng(createRngState(deriveSeed(seed, "overworld-encounter", String(time))));
  const night = period === "night" || period === "evening";
  if (!force && rng.int(1, 100) > profile.chance * (night ? 2 : 1)) {
    return;
  }
  const camp =
    period === "night" && profile.camp && rng.int(1, 100) <= profile.camp.percent
      ? profile.camp
      : undefined;
  const id = `location.encounter.${time}`;
  const entry = { x: 2, y: 7 };
  const guest = { x: rng.int(15, 19), y: rng.int(6, 8) };
  return {
    id,
    nameKey: "location.encounter.name",
    kind: "outdoor",
    lighting: "outdoor",
    entry,
    temporary: true,
    exits: [{ kind: "overworld", position: entry, destination: rules.id, arrival: at }],
    source: {
      kind: "map",
      map: {
        id,
        width: 24,
        height: 16,
        background: profile.obstacle,
        areas: [{ x: 1, y: 1, width: 22, height: 14, tile: profile.floor }],
        features: [
          ...Array.from({ length: 12 }, () => ({
            x: rng.int(5, 19),
            y: rng.int(2, 13),
            tile: profile.obstacle,
          })).filter(({ y }) => y < 6 || y > 8),
          ...(camp ? [{ x: guest.x - 1, y: guest.y, tile: camp.fire }] : []),
        ],
        actors: [
          {
            id: 1,
            position: guest,
            templateId: camp?.creature ?? profile.creature,
            ...(camp && { activity: "sleep" as const }),
          },
        ],
      },
    },
  };
}
