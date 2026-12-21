import type { Point } from "../sim/core/geometry";
import { cellIndex, cellPoint, isInBounds } from "../sim/core/grid";
import { facilityRoomAt } from "../sim/world/facility";
import { leverDoorChanges } from "../sim/rules/levers";
import { rememberedPowerChange } from "../sim/world/power-memory";
import type { LocationId } from "../sim/core/ids";
import { companionsOf } from "../sim/rules/party";
import type { DeepReadonly } from "../sim/state/readonly";
import type { GameView } from "../sim/state/state";
import type { ContentRegistry, TileTemplate } from "../sim/templates";
import type { ColorId } from "./theme";
import { isColorId } from "./theme";
import { leverChangeKey, powerChangeColor, powerDeviceName } from "./facility-power";

interface MinimapPixel {
  readonly color: ColorId;
  readonly labelKey?: string;
  readonly circuit?: string;
  readonly powerChange?: boolean;
  readonly priority: number;
  readonly alsoHere?: string;
}

interface Minimap {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly pixels: readonly (MinimapPixel | undefined)[];
}

function terrainPixel(tile: TileTemplate, overworld: boolean): MinimapPixel {
  const foreground = tile.glyph?.fg;
  const door = foreground === "door";
  return {
    color:
      door || foreground === "regionWater" || (overworld && isColorId(foreground))
        ? foreground
        : tile.passable
          ? "floor"
          : "faint",
    labelKey: tile.nameKey ?? `${tile.id}.name`,
    priority: door ? 3 : tile.passable ? 2 : 1,
  };
}

export function buildMinimap(
  state: DeepReadonly<GameView>,
  content: ContentRegistry,
  maxWidth: number,
  maxHeight: number,
): Minimap {
  const { location, core } = state;
  const scale = Math.max(
    1,
    Math.ceil(location.width / maxWidth),
    Math.ceil(location.height / maxHeight),
  );
  const width = Math.ceil(location.width / scale);
  const height = Math.ceil(location.height / scale);
  const pixels = new Array<MinimapPixel | undefined>(width * height).fill(undefined);
  const overworld = core.world?.overworld === location.id;
  const locationName = (id: LocationId) => core.world?.locations[id]?.nameKey ?? `${id}.name`;

  const pixelIndex = (point: Point) =>
    Math.floor(point.y / scale) * width + Math.floor(point.x / scale);
  function plot(point: Point, pixel: MinimapPixel): void {
    const index = pixelIndex(point);
    const existing = pixels[index];
    if (!existing || existing.priority < pixel.priority) {
      pixels[index] = pixel;
    }
  }

  const levered = leverDoorChanges(content, location);
  for (let index = 0; index < location.tiles.length; index += 1) {
    const room = facilityRoomAt(location, index, true);
    const revealed = room && location.facility?.revealed[room.zone];
    if (!location.explored[index] && !revealed) {
      continue;
    }
    const position = cellPoint(index, location.width);
    const exit = location.exits?.[index];
    const memory = location.rememberedPower?.[index];
    if (memory) {
      const change = rememberedPowerChange(location, core.world, memory);
      const tile = content.tiles[(location.rememberedTiles ?? location.tiles)[index]!];
      const unpowered =
        !memory.on &&
        (memory.kind === "door" || memory.kind === "terminal" || memory.kind === "exit");
      const base = unpowered
        ? "powerOff"
        : exit
          ? "warn"
          : memory.kind === "door"
            ? "door"
            : "metal";
      plot(position, {
        color: change === undefined ? base : powerChangeColor(change),
        labelKey:
          powerDeviceName(content, memory) ?? (exit ? `ui.exit.${exit.kind}` : tile?.nameKey),
        circuit: memory.circuit,
        powerChange: change,
        priority: change !== undefined ? 5 : exit ? 4 : 3,
      });
      continue;
    }
    const moved = levered.get(index);
    if (moved !== undefined) {
      plot(position, {
        color: powerChangeColor(moved),
        labelKey: leverChangeKey(moved),
        priority: 5,
      });
    } else if (exit && exit.kind !== "site") {
      plot(position, { color: "warn", labelKey: locationName(exit.destination), priority: 4 });
    } else if (revealed) {
      plot(position, {
        color: location.facility?.signs[index] !== undefined ? "door" : "techDim",
        labelKey: content.roomRoles?.[room.role]?.nameKey,
        priority: 3,
      });
    } else {
      const tile = content.tiles[(location.rememberedTiles ?? location.tiles)[index]!];
      if (tile) {
        plot(position, terrainPixel(tile, overworld));
      }
    }
  }

  if (overworld) {
    for (const site of Object.values(core.world?.sites ?? {})) {
      if (site.known && isInBounds(location, site.position)) {
        plot(site.position, { color: "warn", labelKey: locationName(site.location), priority: 4 });
      }
    }
  }

  for (const companion of companionsOf(location, core.playerId)) {
    if (companion.position && location.explored[cellIndex(companion.position, location.width)]) {
      plot(companion.position, { color: "ok", labelKey: "ui.minimap.companion", priority: 6 });
    }
  }
  const hero = location.entities[core.playerId]?.position;
  if (hero) {
    plot(hero, { color: "hero", labelKey: "ui.minimap.hero", priority: 7 });
  }

  const box = content.traces?.materials.badgeBox;
  if (box && location.facility) {
    for (const entity of Object.values(location.entities)) {
      if (
        entity.object !== box ||
        !entity.position ||
        !location.explored[cellIndex(entity.position, location.width)]
      ) {
        continue;
      }
      const full = !!entity.inventory?.items.length;
      const index = pixelIndex(entity.position);
      const existing = pixels[index];
      const labelKey = full ? "ui.box.full" : "ui.box.name";
      // At low resolution the stairs and wall box can share a pixel.
      pixels[index] =
        existing && existing.priority > 4
          ? { ...existing, alsoHere: labelKey }
          : {
              color: full ? "item" : "badgeLock",
              labelKey,
              priority: 4,
              ...(existing?.priority === 4 && { alsoHere: existing.labelKey }),
            };
    }
  }

  return { width, height, scale, pixels };
}
