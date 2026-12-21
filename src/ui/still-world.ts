import type { CellPosition, Terminal } from "./terminal";
import type { Rect } from "./widgets/box";

// Around the hero the colors stay, this many cells far.
const WARM_REACH = 13;

/**
 * A map behind a menu stands still and loses its color, starting from the far cells. Part goes from
 * 0 to 1 while it happens.
 */
export function stopColors(
  term: Terminal,
  area: Rect,
  hero: CellPosition | undefined,
  part = 1,
): void {
  const center = hero ?? {
    x: area.x + Math.floor(area.width / 2),
    y: area.y + Math.floor(area.height / 2),
  };
  const far = Math.sqrt(area.width ** 2 + (2 * area.height) ** 2);
  for (let y = area.y; y < area.y + area.height; y += 1) {
    for (let x = area.x; x < area.x + area.width; x += 1) {
      if (hero && x === hero.x && y === hero.y) {
        continue;
      }
      const away = Math.sqrt((x - center.x) ** 2 + (2 * (y - center.y)) ** 2);
      const wave = Math.max(0, Math.min(1, (part * (far + 12) - away) / 12));
      const warmth = Math.max(0, 1 - Math.max(0, away - 2) / WARM_REACH);
      term.fade(x, y, wave * (1 - 0.75 * warmth));
    }
  }
}
