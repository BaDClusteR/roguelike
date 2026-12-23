import type { Point } from "../sim/core/geometry";
import type { Game } from "../sim/game";
import type { ColorId, Terminal } from "./terminal";

/** How much of the backdrop of a line lies over a thing it crosses. */
const VEIL = 0.6;

/** Whether the Courier sees something on the cell: a creature, an item, a device. */
export function somethingAt(game: Game, point: Point): boolean {
  const { core, location } = game.state;
  if (!game.isVisible(point)) {
    return false;
  }
  return Object.values(location.entities).some(
    ({ id, position }) => id !== core.playerId && position?.x === point.x && position.y === point.y,
  );
}

/**
 * A mark of a line over the map: a path, a flight, a shot. A thing on the cell is not lost from
 * sight under it: it stays there, faded under a thin backdrop, and the mark lies over it.
 */
export function markPath(
  term: Terminal,
  x: number,
  y: number,
  ch: string,
  fg: ColorId,
  beneath: boolean,
): void {
  if (!beneath) {
    term.put(x, y, ch, fg, "selection");
    return;
  }
  term.tint({ x, y, width: 1, height: 1 }, [{ color: "selection", opacity: VEIL }]);
  // A dot of the line would only blur the thing; the ends and the reticle are drawn over it.
  if (ch !== "·") {
    term.overlayGlyph(x, y, ch, fg, 1);
  }
}
