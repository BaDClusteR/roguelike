import type { Point } from "../core/geometry";
import { bresenhamLine } from "../core/geometry";
import type { Rng } from "../core/rng";
import { placeItem } from "../rules/items";
import { tileAt } from "../rules/terrain";
import type { GameView } from "../state/state";
import type { TemplateId } from "../core/ids";
import { creatureTemplate } from "../templates";
import type { ContentRegistry } from "../templates";

export function shedDebris(
  state: GameView,
  content: ContentRegistry,
  template: TemplateId | undefined,
  position: Point,
  source: Point,
  damage: number,
  rng: Rng,
  blastCells?: readonly Point[],
): void {
  const profile = creatureTemplate(content, template)?.debris;
  const templateId = profile?.[blastCells ? "blast" : "hit"];
  if (!templateId || !content.items?.[templateId] || damage <= 0) {
    return;
  }
  const before = bresenhamLine(source, position).at(-2) ?? position;
  const behind = { x: position.x + position.x - before.x, y: position.y + position.y - before.y };
  const points = blastCells
    ? rng
        .shuffle(blastCells.filter((point) => tileAt(content, state.location, point)?.passable))
        .slice(0, Math.min(4, Math.ceil(damage / 8)))
    : [tileAt(content, state.location, behind)?.passable ? behind : position];
  for (const point of points.length ? points : [position]) {
    if (Number.isSafeInteger(state.core.nextId + 1)) {
      placeItem(content, state.location, point, { id: state.core.nextId++, templateId, count: 1 });
    }
  }
}
