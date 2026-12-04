import { assignWorldTraces } from "../traces";
import { prepareFacilityPlan } from "../generate-location";
import { cellIndex } from "../../core/grid";
import { createRngState, deriveSeed, Rng } from "../../core/rng";
import type { ContentRegistry } from "../../templates";
import { facilityLift, facilityTemplate } from "../facility";
import type { LocationDefinition } from "../world";
import { generateDungeon, isDungeonDefinition } from "./dungeon";

export const dungeonPreviews = ["sewer", "lab", "ship"] as const;
export type DungeonPreview = (typeof dungeonPreviews)[number];

export function previewDungeon(
  content: ContentRegistry,
  definitions: readonly LocationDefinition[],
  kind: DungeonPreview,
  seed: string,
  depth: number,
  overlay = false,
) {
  const definition = definitions
    .filter(isDungeonDefinition)
    .find(
      ({ source }) =>
        source.depth === depth &&
        (kind === "sewer"
          ? source.kind === "maze"
          : source.kind === "facility" &&
            source.layout === (kind === "lab" ? "laboratory" : "ship")),
    );
  const theme = definition && content.generationThemes?.[definition.source.theme];
  if (!definition || !theme) {
    return;
  }
  const rng = new Rng(createRngState(deriveSeed(seed, "location", definition.id, "0")));
  const template = facilityTemplate(content, definition.id);
  const plan =
    template &&
    prepareFacilityPlan(
      content,
      template,
      seed,
      definitions,
      assignWorldTraces(content, seed, definitions),
    );
  const lift = template && plan && facilityLift(template, plan, definition.id);
  const effective = lift ? { ...definition, exits: [...definition.exits, lift] } : definition;
  const { source, entry, exits } = effective;
  const { width, height } = source;
  const { tiles, doors, entities, graph, facility, power } = generateDungeon(
    effective,
    theme,
    rng,
    template && plan ? { template, plan, content } : undefined,
  );
  const zones = template?.levels.find(({ id }) => id === definition.id)?.zones ?? [];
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
