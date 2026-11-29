import type { Point } from "../core/geometry";
import { cellIndex, isInBounds } from "../core/grid";
import type { GridSize } from "../core/grid";
import type { EntityId } from "../core/ids";
import type { LocationState } from "./state";

export class SpatialIndex {
  private readonly actors = new Map<number, EntityId>();
  private readonly grid: GridSize;

  constructor(location: LocationState) {
    this.grid = location;
    for (const { id, actor, position } of Object.values(location.entities)) {
      if (!actor || !position) {
        continue;
      }
      const index = cellIndex(position, this.grid.width);
      if (this.actors.has(index)) {
        throw new Error("Starting actors occupy the same cell.");
      }
      this.actors.set(index, id);
    }
  }

  actorAt(point: Point): EntityId | undefined {
    if (isInBounds(this.grid, point)) {
      return this.actors.get(cellIndex(point, this.grid.width));
    }
  }

  move(actor: EntityId, from: Point, to: Point): void {
    this.remove(from);
    this.add(actor, to);
  }

  add(actor: EntityId, point: Point): void {
    this.actors.set(cellIndex(point, this.grid.width), actor);
  }

  remove(point: Point): void {
    this.actors.delete(cellIndex(point, this.grid.width));
  }
}
