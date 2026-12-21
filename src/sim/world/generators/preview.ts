import { numberPdas } from "../pda";
import { assignWorldTraces } from "../traces";
import { prepareFacilityPlan } from "../generate-location";
import { sizeLocations } from "../size-locations";
import { cellIndex } from "../../core/grid";
import { createRngState, deriveSeed, Rng } from "../../core/rng";
import type { ContentRegistry } from "../../templates";
import { facilityLayout, facilityLift, facilityTemplate } from "../facility";
import type { LocationDefinition } from "../world";
import { ageFurniture, yearsAbandoned } from "../aging";
import { fitRooms } from "./fit-rooms";
import { generateDungeon, isDungeonDefinition } from "./dungeon";

export const dungeonPreviews = ["sewer", "lab", "ship"] as const;
export type DungeonPreview = (typeof dungeonPreviews)[number];

export function prepareDungeonPreviews(
  content: ContentRegistry,
  definitions: readonly LocationDefinition[],
  kind: DungeonPreview,
  seed: string,
  recordContainment = false,
) {
  const sized = sizeLocations(content, definitions, seed);
  const floors = sized
    .filter(isDungeonDefinition)
    .filter(({ source }) =>
      kind === "sewer"
        ? source.kind === "maze"
        : source.kind === "facility" && source.layout === (kind === "lab" ? "laboratory" : "ship"),
    );
  const first = floors[0];
  const base = first && facilityTemplate(content, first.id);
  const template = base && facilityLayout(content, base, floors);
  const plan =
    template &&
    prepareFacilityPlan(content, template, seed, sized, assignWorldTraces(content, seed, sized));
  return {
    depths: floors.map(({ source }) => source.depth).sort((a, b) => a - b),
    floor(depth: number) {
      const definition = floors.find(({ source }) => source.depth === depth);
      const theme = definition && content.generationThemes?.[definition.source.theme];
      if (!definition || !theme) {
        return;
      }
      const rng = new Rng(createRngState(deriveSeed(seed, "location", definition.id, "0")));
      const lift = template && plan && facilityLift(template, plan, definition, content);
      const effective = lift ? { ...definition, exits: [...definition.exits, lift] } : definition;
      const generated = generateDungeon(
        effective,
        theme,
        rng,
        template && plan ? { template, plan, content } : undefined,
        recordContainment,
      );
      numberPdas(content, seed, { id: definition.id, entities: generated.entities }, sized);
      const { width, height, floor } = definition.source;
      const level = plan?.levels[definition.id];
      if (level) {
        const exits = Object.fromEntries(
          effective.exits.map(({ position }) => [cellIndex(position, width), true]),
        );
        fitRooms(content, { ...generated, width, height, exits }, floor, level.seed);
      }
      const years = yearsAbandoned(content, plan?.traces);
      if (years !== undefined) {
        const { tiles, facility } = generated;
        ageFurniture(content, seed, { id: definition.id, tiles, facility }, years);
      }
      return {
        ...generated,
        definition: effective,
        theme,
        plan,
        zones: template?.levels.find(({ id }) => id === definition.id)?.zones ?? [],
      };
    },
  };
}

export type DungeonPreviewFloor = NonNullable<
  ReturnType<ReturnType<typeof prepareDungeonPreviews>["floor"]>
>;

export function previewDungeon(
  content: ContentRegistry,
  definitions: readonly LocationDefinition[],
  kind: DungeonPreview,
  seed: string,
  depth: number,
  overlay = false,
) {
  const result = prepareDungeonPreviews(content, definitions, kind, seed).floor(depth);
  if (!result) {
    return;
  }
  const { definition, theme, tiles, doors, entities, graph, facility, power, plan, zones } = result;
  const { source, entry, exits } = definition;
  const { width, height } = source;
  const labels = Object.fromEntries(
    zones.map(({ id }, index) => [id, String.fromCharCode(65 + index)]),
  );
  const cells = Array.from(tiles, (tile): string => {
    if (tile === theme.cache?.wall) {
      return "%";
    }
    if (tile === source.lamp) {
      return "*";
    }
    if (tile === source.floor) {
      return ".";
    }
    if (tile === theme.laboratoryTerrain?.caveIn) {
      return "~";
    }
    if (tile === theme.laboratoryTerrain?.boundary) {
      return "█";
    }
    return tile === source.bedrock || source.kind === "maze" ? "#" : "X";
  });
  if (overlay && facility) {
    for (const room of facility.rooms) {
      for (const cell of room.cells) {
        if (cells[cell] === ".") {
          cells[cell] = labels[room.zone] ?? ".";
        }
      }
    }
  }
  for (const [cell, door] of Object.entries(doors)) {
    cells[Number(cell)] =
      overlay && door.powered
        ? door.powered.circuit === "main"
          ? "M"
          : "H"
        : overlay && door.gate
          ? "G"
          : door.locked
            ? door.codeLock
              ? "K"
              : "L"
            : "+";
  }
  for (const entity of Object.values(entities)) {
    cells[cellIndex(entity.position!, width)] = entity.actor
      ? "e"
      : overlay && entity.controls
        ? "/"
        : overlay && entity.schematic
          ? "?"
          : entity.item
            ? "!"
            : entity.terminal
              ? "T"
              : entity.object === theme.lever?.id
                ? "/"
                : "O";
  }
  for (const exit of exits) {
    cells[cellIndex(exit.position, width)] =
      exit.kind === "lift" ? "=" : exit.kind === "down" ? ">" : "<";
  }
  cells[cellIndex(entry, width)] = "@";
  const lines = Array.from({ length: height }, (_, row) =>
    cells.slice(row * width, (row + 1) * width).join(""),
  );
  const zonesInfo = overlay
    ? zones.map(({ id }) => ({ id, label: labels[id]!, power: power?.[id] }))
    : [];
  return {
    id: definition.id,
    width,
    height,
    sections: graph.sections.length,
    lines,
    zones: zonesInfo,
    rooms: overlay ? (facility?.rooms ?? []) : [],
    traces: facility?.traces,
    people: plan?.traces?.staff,
    plan: plan?.traces,
  };
}
