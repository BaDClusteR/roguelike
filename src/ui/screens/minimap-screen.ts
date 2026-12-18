import type { Translator } from "../../i18n";
import type { Game } from "../../sim/game";
import type { ContentRegistry } from "../../sim/templates";
import { buildMinimap } from "../minimap";
import { powerDescription } from "../facility-power";
import type { PointerCell } from "../terminal";
import { centered, contains, titledFrame } from "../widgets/box";
import { print, printRight } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";

export function createMinimapScreen(
  stack: ScreenStack,
  game: Game,
  content: ContentRegistry,
  text: Translator,
): Screen {
  let pointer: PointerCell | undefined;
  let projection:
    | {
        readonly key: string;
        readonly map: ReturnType<typeof buildMinimap>;
      }
    | undefined;

  return {
    onAction(action) {
      if (action.type === "cancel" || action.type === "openMinimap") {
        stack.pop();
      } else if (action.type === "pointer") {
        pointer = action.kind === "leave" ? undefined : action.cell;
      }
    },
    render(term) {
      if (term.cols < 4 || term.rows < 5) {
        return;
      }
      const density = term.supportsHalfBlocks ? 2 : 1;
      const cols = term.cols - 2;
      const rows = term.rows - 3;
      const { core, location } = game.state;
      const key = `${location.id}/${game.locations.version(location.id)}/${cols}/${rows}/${density}`;
      if (projection?.key !== key) {
        projection = { key, map: buildMinimap(game.state, content, cols, rows * density) };
      }
      const { width, height, scale, pixels } = projection.map;
      const name = core.world?.locations[location.id]?.nameKey ?? `${location.id}.name`;
      const area = { x: 0, y: 0, width: term.cols, height: term.rows };
      titledFrame(term, area, text.t("ui.minimap.title", { name }), `1:${scale}`);

      const mapRows = Math.ceil(height / density);
      const map = centered(term, width, mapRows);
      for (let row = 0; row < map.height; row += 1) {
        for (let x = 0; x < map.width; x += 1) {
          const top = pixels[row * density * width + x];
          const bottom = density === 2 ? pixels[(row * density + 1) * width + x] : undefined;
          if (top || bottom) {
            term.put(
              map.x + x,
              map.y + row,
              density === 2 ? "▀" : "█",
              top?.color ?? "background",
              bottom?.color,
            );
          }
        }
      }

      const close = text.t("ui.minimap.close");
      const footer = term.rows - 2;
      printRight(term, term.cols - 3, footer, close, "dim");
      if (pointer && contains(map, pointer)) {
        const x = pointer.x - map.x;
        const y = (pointer.y - map.y) * density + Number(density === 2 && !!pointer.lowerHalf);
        const pixel = pixels[y * width + x];
        if (pixel?.labelKey) {
          const label = text.t(pixel.labelKey);
          const circuit = pixel.circuit && powerDescription(text, pixel.circuit, pixel.powerChange);
          const hint = !circuit
            ? label
            : pixel.powerChange === undefined
              ? `${label} · ${circuit}`
              : `${circuit} · ${label}`;
          print(
            term,
            2,
            footer,
            pixel.alsoHere ? hint + " · " + text.t(pixel.alsoHere) : hint,
            "text",
            undefined,
            term.cols - 5 - close.length,
          );
        }
      }
    },
  };
}
